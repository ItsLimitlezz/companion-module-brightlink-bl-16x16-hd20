import { inputOption, modeOption, outputOption, readMode, readPort } from './options.js'

/** Everything a button can do. `self` is the module instance from main.js. */
export function actionDefinitions(self) {
	const { choices, switcher, panel } = self
	const preset = {
		type: 'dropdown',
		id: 'preset',
		label: 'Preset',
		default: 1,
		choices: choices.presets,
	}

	return {
		select_output: {
			name: 'Select an output (destination)',
			description: 'The source buttons then work on this output',
			options: [outputOption(choices)],
			callback: async ({ options }, context) => self.selectOutput(await readPort(options.output, context)),
		},
		route_selected: {
			name: 'Send an input (source) to the selected output',
			description: 'With take mode on, the input waits for "Take"',
			options: [inputOption(choices)],
			callback: async ({ options }, context) => self.pressSource(await readPort(options.input, context)),
		},
		route: {
			name: 'Send an input to one or more outputs',
			options: [
				inputOption(choices),
				{
					type: 'multidropdown',
					id: 'outputs',
					label: 'Outputs',
					default: [1],
					choices: choices.outputs,
					minSelection: 1,
				},
			],
			callback: async ({ options }, context) => {
				await switcher.route(await readPort(options.input, context), options.outputs.map(Number))
			},
		},
		route_all: {
			name: 'Send an input to all outputs',
			options: [inputOption(choices)],
			callback: async ({ options }, context) => {
				await switcher.routeAll(await readPort(options.input, context))
			},
		},
		undo: {
			name: 'Undo the last route change',
			description: 'Goes back one change made from Companion. Press again to go back further',
			options: [],
			callback: async () => {
				await switcher.undo()
			},
		},

		take: {
			name: 'Take: send the waiting input',
			options: [],
			callback: async () => self.take(),
		},
		take_cancel: {
			name: 'Take: cancel the waiting input',
			options: [],
			callback: () => self.updatePanel(() => (panel.armed = null)),
		},
		take_mode: {
			name: 'Take mode on or off',
			options: [modeOption],
			callback: ({ options }) => self.updatePanel(() => panel.setTakeMode(readMode(options.mode, panel.takeMode))),
		},

		preset_recall: {
			name: 'Recall a stored preset',
			options: [preset],
			callback: async ({ options }) => {
				await switcher.preset('recall', options.preset)
			},
		},
		preset_save: {
			name: 'Save the current routes as a preset',
			options: [preset],
			callback: async ({ options }) => {
				await switcher.preset('save', options.preset)
			},
		},
		preset_clear: {
			name: 'Clear a stored preset',
			options: [preset],
			callback: async ({ options }) => {
				await switcher.preset('clear', options.preset)
			},
		},

		output_picture: {
			name: 'Switch an output on or off',
			description: 'Stops or starts the picture on this output. The route stays',
			options: [outputOption(choices, { withAll: true }), modeOption],
			callback: async ({ options }, context) => {
				const output = await readPort(options.output, context)
				const { streams, size } = switcher.state
				// "All" counts as on only when every output is on
				const isOn = () => {
					if (output !== 0) return streams.get(output)
					return streams.size === 0
						? undefined
						: streams.size === size.outputs && ![...streams.values()].includes(false)
				}
				if (options.mode === 'toggle' && isOn() === undefined) await switcher.readStreams()
				const on = readMode(options.mode, isOn())
				if (on === undefined) self.log('warn', `The switcher does not report whether output ${output} is on`)
				else await switcher.setStream(output, on)
			},
		},
		display_power: {
			name: 'Switch a display on or off (CEC)',
			description: 'Asks the display on this output over the HDMI cable. The display must support CEC',
			options: [
				outputOption(choices, { withAll: true }),
				{ ...modeOption, default: 'on', choices: modeOption.choices.filter(({ id }) => id !== 'toggle') },
			],
			callback: async ({ options }, context) => {
				await switcher.setDisplay(await readPort(options.output, context), options.mode === 'on')
			},
		},
		power: {
			name: 'Switcher power on or off (standby)',
			options: [modeOption],
			callback: async ({ options }) => {
				// Unknown means it has not answered yet, and then "on" is the safe way to toggle
				await switcher.setPower(readMode(options.mode, switcher.state.power) ?? true)
			},
		},
		panel_lock: {
			name: 'Lock or unlock the front panel',
			options: [modeOption],
			callback: async ({ options }) => {
				await switcher.setLock(readMode(options.mode, switcher.state.locked) ?? true)
			},
		},

		custom: {
			name: 'Send a custom command (experts)',
			description: 'Any command from the Brightlink sheet. The answer is in the variable last_reply',
			options: [
				{
					type: 'textinput',
					id: 'command',
					label: 'Command',
					default: 'r status!',
					useVariables: true,
				},
			],
			callback: async ({ options }, context) => {
				const command = await context.parseVariablesInString(String(options.command))
				if (command.trim()) self.setLastReply(await switcher.custom(command))
			},
		},
		report: {
			name: 'Write a test report to the log',
			description: 'Asks the switcher everything and writes its exact answers to the log, for support',
			options: [],
			callback: async () => self.writeReport(),
		},
	}
}
