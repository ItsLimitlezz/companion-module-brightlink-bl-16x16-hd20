import { InstanceBase, InstanceStatus, runEntrypoint } from '@companion-module/base'
import { actionDefinitions } from './actions.js'
import { configFields, readConfig } from './config.js'
import { FEEDBACKS_FOR, feedbackDefinitions } from './feedbacks.js'
import { Names, readWebNames } from './names.js'
import { portChoices } from './options.js'
import { Panel } from './panel.js'
import { presetDefinitions } from './presets.js'
import { Switcher } from './switcher.js'
import { UpgradeScripts } from './upgrades.js'
import { variableDefinitions, variableValues } from './variables.js'

const STATUS = {
	connecting: InstanceStatus.Connecting,
	ok: InstanceStatus.Ok,
	failed: InstanceStatus.ConnectionFailure,
	silent: InstanceStatus.UnknownWarning,
}

/** Connects the switcher to Companion: settings in, buttons, colours and variables out. */
class BrightlinkInstance extends InstanceBase {
	panel = new Panel()
	names = new Names('', '')
	lastReply = ''
	/** @type {Switcher} */
	switcher
	choices
	#rawConfig = {}
	#config = null
	#online = false
	#warned = new Set()
	#sentValues = {}

	async init(config) {
		this.panel.selected = readConfig(config).selectedOutput
		await this.configUpdated(config)
	}

	getConfigFields() {
		return configFields()
	}

	async configUpdated(rawConfig) {
		const before = this.#config
		const config = readConfig(rawConfig)
		this.#rawConfig = rawConfig
		this.#config = config

		this.names = new Names(config.inputNames, config.outputNames)
		if (config.takeMode !== before?.takeMode) this.panel.setTakeMode(config.takeMode)
		// The settings page may have been open while another output was selected
		if (config.selectedOutput !== this.panel.selected) this.#rememberSelection()

		const connection = ({ host, port, pollTime, size }) => JSON.stringify([host, port, pollTime, size])
		if (before && connection(before) === connection(config)) {
			this.#updateDefinitions()
			void this.#readWebNames()
		} else {
			this.#startSwitcher()
		}
	}

	async destroy() {
		this.switcher?.stop()
	}

	#startSwitcher() {
		this.switcher?.stop()
		this.switcher?.removeAllListeners()
		this.#online = false

		const { host, port, pollTime, size } = this.#config
		const log = (level, message) => this.log(level, message)
		const switcher = new Switcher({ host, port, pollTime, size, log })
		switcher.on('status', (status, message) => this.#onStatus(status, message))
		switcher.on('change', (topic) => this.#onChange(topic))
		this.switcher = switcher
		this.#updateDefinitions()

		if (host) switcher.start()
		else this.updateStatus(InstanceStatus.BadConfig, 'Enter the IP address of the switcher')
	}

	#onStatus(status, message) {
		this.#online = status === 'ok'
		this.updateStatus(STATUS[status], message || null)
		if (status === 'failed' || status === 'silent') this.#warnOnce(message)
		if (!this.#online) return
		this.#warned.clear()
		void this.#readWebNames()
	}

	/** It tries again every few seconds, so each warning is written only once until the connection works again. */
	#warnOnce(message) {
		if (this.#warned.has(message)) return
		this.#warned.add(message)
		this.log('warn', message)
	}

	#onChange(topic) {
		if (topic === 'size') {
			if (this.panel.selected > this.switcher.state.size.outputs) this.panel.select(null)
			this.#updateDefinitions()
			return
		}
		if (topic === 'power' && this.#online) {
			this.updateStatus(InstanceStatus.Ok, this.switcher.state.power === false ? 'The switcher is in standby' : null)
		}
		this.#updateVariables()
		if (FEEDBACKS_FOR[topic]) this.checkFeedbacks(...FEEDBACKS_FOR[topic])
	}

	/** Names and sizes are part of the lists, so these are built again when one of them changes. */
	#updateDefinitions() {
		this.choices = portChoices(this.switcher.state.size, this.names)
		this.setActionDefinitions(actionDefinitions(this))
		this.setFeedbackDefinitions(feedbackDefinitions(this))
		this.setPresetDefinitions(presetDefinitions(this))
		this.setVariableDefinitions(variableDefinitions(this))
		this.#sentValues = {}
		this.#updateVariables()
		this.checkFeedbacks()
	}

	#updateVariables() {
		const values = variableValues(this)
		const changed = Object.entries(values).filter(([id, value]) => this.#sentValues[id] !== value)
		if (changed.length === 0) return
		this.#sentValues = values
		this.setVariableValues(Object.fromEntries(changed))
	}

	async #readWebNames() {
		if (!this.#config.webNames || !this.#online) return
		const { host } = this.#config
		const names = await readWebNames(host)
		if (host !== this.#config.host) return
		if (!names) this.log('debug', 'The web page of the switcher gave no names')
		else if (this.names.useWebNames(names)) this.#updateDefinitions()
	}

	/** Kept in the settings, so the source buttons light up again after Companion restarts. */
	#rememberSelection() {
		this.#rawConfig = { ...this.#rawConfig, selectedOutput: this.panel.selected }
		this.saveConfig(this.#rawConfig)
	}

	// ---- Called by the actions ----

	/** Change something on the panel and show it on the buttons. */
	updatePanel(change) {
		change()
		this.#updateVariables()
		this.checkFeedbacks(...FEEDBACKS_FOR.panel)
	}

	selectOutput(output) {
		if (!(output >= 1 && output <= this.switcher.state.size.outputs)) {
			this.log('warn', 'This switcher has no such output to select')
			return
		}
		if (output === this.panel.selected) return
		this.updatePanel(() => this.panel.select(output))
		this.#rememberSelection()
	}

	async pressSource(input) {
		if (this.panel.selected === null) {
			this.log('warn', 'Select an output first, then press a source')
			return
		}
		let route
		this.updatePanel(() => (route = this.panel.press(input)))
		if (route) await this.switcher.route(route.input, [route.output])
	}

	async take() {
		let route
		this.updatePanel(() => (route = this.panel.take()))
		if (route) await this.switcher.route(route.input, [route.output])
	}

	setLastReply(text) {
		this.lastReply = text
		this.#updateVariables()
	}

	async writeReport() {
		this.log('info', 'Test report starts here. Please copy everything down to "Test report ends"')
		for (const line of await this.switcher.report()) this.log('info', line)
		this.log('info', 'Test report ends')
	}
}

runEntrypoint(BrightlinkInstance, UpgradeScripts)
