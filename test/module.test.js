import assert from 'node:assert/strict'
import { describe, test } from 'node:test'
import { actionDefinitions } from '../src/actions.js'
import { configFields, readConfig } from '../src/config.js'
import { FEEDBACKS_FOR, feedbackDefinitions } from '../src/feedbacks.js'
import { Names } from '../src/names.js'
import { portChoices } from '../src/options.js'
import { Panel } from '../src/panel.js'
import { presetDefinitions } from '../src/presets.js'
import { SwitcherState } from '../src/state.js'
import { variableDefinitions, variableValues } from '../src/variables.js'

/** Just enough of the module instance to build all lists, without Companion. */
function fakeModule(size = { inputs: 16, outputs: 16 }) {
	const names = new Names('Camera 1', 'LED wall')
	const self = {
		label: 'brightlink',
		panel: new Panel(),
		names,
		lastReply: '',
		choices: portChoices(size, names),
		switcher: { state: new SwitcherState(size), calls: [] },
	}
	for (const name of [
		'route',
		'routeAll',
		'undo',
		'preset',
		'setStream',
		'setPower',
		'setLock',
		'setDisplay',
		'readStreams',
	]) {
		self.switcher[name] = async (...values) => self.switcher.calls.push([name, ...values])
	}
	return self
}
const context = { parseVariablesInString: async (text) => text.replace('$(custom:number)', '7') }

describe('what Companion gets to see', () => {
	for (const count of [16, 8]) {
		test(`${count}x${count}: every ready-made button uses things that exist`, () => {
			const self = fakeModule({ inputs: count, outputs: count })
			const actions = actionDefinitions(self)
			const feedbacks = feedbackDefinitions(self)
			const variables = new Set(variableDefinitions(self).map(({ variableId }) => variableId))
			const presets = Object.values(presetDefinitions(self))

			const checkOptions = (given, definition) => {
				assert.deepEqual(Object.keys(given).sort(), definition.options.map(({ id }) => id).sort())
				for (const option of definition.options) {
					if (!option.choices) continue
					for (const value of [given[option.id]].flat()) assert.ok(option.choices.some(({ id }) => id === value))
				}
			}
			for (const preset of presets.filter(({ type }) => type === 'button')) {
				const sets = preset.steps.flatMap((step) => Object.values(step)).map((set) => set.actions ?? set)
				for (const { actionId, options } of sets.flat()) checkOptions(options, actions[actionId])
				for (const { feedbackId, options } of preset.feedbacks) checkOptions(options, feedbacks[feedbackId])
				for (const [, id] of preset.style.text.matchAll(/\$\(brightlink:(\w+)\)/g)) assert.ok(variables.has(id), id)
			}
			assert.equal(presets.filter(({ name }) => /^Select output/.test(name)).length, count)
			assert.equal(presets.filter(({ name }) => /^Input \d+ to output/.test(name)).length, count * count)
		})
	}

	test('every feedback is looked at again when its topic changes', () => {
		const covered = new Set(Object.values(FEEDBACKS_FOR).flat())
		assert.deepEqual([...covered].sort(), Object.keys(feedbackDefinitions(fakeModule())).sort())
	})

	test('names show up in lists and variables', () => {
		const self = fakeModule()
		self.panel.select(1)
		self.switcher.state.apply({ kind: 'route', input: 1, output: 1 })
		const values = variableValues(self)
		assert.equal(self.choices.inputs[0].label, '1: Camera 1')
		assert.equal(self.choices.inputs[1].label, 'Input 2')
		assert.equal(values.output_1_name, 'LED wall')
		assert.equal(values.output_1_input, 1)
		assert.equal(values.output_1_input_name, 'Camera 1')
		assert.equal(values.selected_input_name, 'Camera 1')
		assert.equal(values.output_2_input, '-', 'not reported yet')
	})
})

describe('feedbacks only follow what the switcher reported', () => {
	const check = (self, id, options) => feedbackDefinitions(self)[id].callback({ options }, context)

	test('routes', async () => {
		const self = fakeModule()
		assert.equal(await check(self, 'route_active', { input: 3, output: 1 }), false)
		self.switcher.state.apply({ kind: 'route', input: 3, output: 1 })
		assert.equal(await check(self, 'route_active', { input: 3, output: 1 }), true)
		assert.equal(await check(self, 'route_active', { input: '3', output: '1' }), true)
		assert.equal(await check(self, 'source_live', { input: 3 }), false, 'no output selected yet')
		self.panel.select(1)
		assert.equal(await check(self, 'source_live', { input: 3 }), true)
		assert.equal(await check(self, 'source_on_all', { input: 3 }), false)
		self.switcher.state.apply({ kind: 'route', input: 3, output: 0 })
		assert.equal(await check(self, 'source_on_all', { input: 3 }), true)
		self.switcher.state.apply({ kind: 'power', on: false })
		assert.equal(await check(self, 'route_active', { input: 3, output: 1 }), false)
		assert.equal(await check(self, 'power_off', {}), true)
	})

	test('nothing lights up before the first answer', async () => {
		const self = fakeModule()
		for (const id of Object.keys(feedbackDefinitions(self))) {
			assert.equal(await check(self, id, { input: 1, output: 1 }), false, id)
		}
	})
})

describe('actions', () => {
	const run = async (self, id, options) => actionDefinitions(self)[id].callback({ options }, context)

	test('a variable can be used as the input number', async () => {
		const self = fakeModule()
		await run(self, 'route', { input: '$(custom:number)', outputs: [1, 2] })
		assert.deepEqual(self.switcher.calls, [['route', 7, [1, 2]]])
	})

	test('toggles follow the reported state', async () => {
		const self = fakeModule()
		self.switcher.state.apply({ kind: 'power', on: true })
		self.switcher.state.apply({ kind: 'lock', locked: true })
		self.switcher.state.apply({ kind: 'stream', output: 0, on: true })
		self.switcher.state.apply({ kind: 'stream', output: 2, on: false })
		await run(self, 'power', { mode: 'toggle' })
		await run(self, 'panel_lock', { mode: 'toggle' })
		await run(self, 'output_picture', { output: 1, mode: 'toggle' })
		await run(self, 'output_picture', { output: 0, mode: 'toggle' })
		assert.deepEqual(self.switcher.calls, [
			['setPower', false],
			['setLock', false],
			['setStream', 1, false],
			['setStream', 0, true],
		])
	})
})

describe('settings', () => {
	test('defaults', () => {
		const defaults = Object.fromEntries(configFields().map((field) => [field.id, field.default]))
		const config = readConfig(defaults)
		assert.equal(config.port, 8000)
		assert.equal(config.pollTime, 2000)
		assert.equal(config.size, undefined)
		assert.equal(config.takeMode, false)
		assert.equal(config.webNames, false)
		assert.equal(config.selectedOutput, null)
	})
	test('strange values become safe ones', () => {
		const config = readConfig({ host: ' 10.0.0.5 ', port: '23', pollSeconds: 0, size: '8x8', selectedOutput: 'x' })
		assert.equal(config.host, '10.0.0.5')
		assert.equal(config.port, 23)
		assert.equal(config.pollTime, 500)
		assert.deepEqual(config.size, { inputs: 8, outputs: 8 })
		assert.equal(config.selectedOutput, null)
		assert.equal(readConfig({ port: '' }).port, 8000)
	})
})
