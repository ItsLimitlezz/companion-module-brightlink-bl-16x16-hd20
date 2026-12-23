import { inputOption, outputOption, readPort } from './options.js'
import { STYLE } from './style.js'

/** Which feedbacks to look at again when something changes. */
export const FEEDBACKS_FOR = {
	routes: ['route_active', 'source_live', 'source_on_all'],
	links: ['input_signal', 'output_connected'],
	streams: ['output_off'],
	power: ['power_off'],
	lock: ['panel_locked'],
	panel: ['output_selected', 'source_live', 'source_armed', 'take_ready', 'take_mode'],
}

/** Everything that can light up a button. All of them only look at what the switcher reported. */
export function feedbackDefinitions(self) {
	const { choices, switcher, panel } = self
	const boolean = (name, description, defaultStyle, options, callback) => ({
		type: 'boolean',
		name,
		description,
		defaultStyle,
		options,
		callback: async ({ options }, context) => {
			const input = 'input' in options ? await readPort(options.input, context) : undefined
			const output = 'output' in options ? await readPort(options.output, context) : undefined
			return callback({ input, output, state: switcher.state })
		},
	})
	const input = inputOption(choices)
	const output = outputOption(choices)

	return {
		route_active: boolean(
			'Input is on this output',
			'The switcher reports this input on this output',
			STYLE.live,
			[input, output],
			({ input, output, state }) => state.routes.get(output) === input,
		),
		output_selected: boolean(
			'Output is selected',
			'The source buttons work on this output now',
			STYLE.selected,
			[output],
			({ output }) => panel.selected === output,
		),
		source_live: boolean(
			'Input is on the selected output',
			'The switcher reports this input on the output you selected',
			STYLE.live,
			[input],
			({ input, state }) => panel.selected !== null && state.routes.get(panel.selected) === input,
		),
		source_on_all: boolean(
			'Input is on all outputs',
			'The switcher reports this input on every output',
			STYLE.live,
			[input],
			({ input, state }) =>
				state.routes.size === state.size.outputs && [...state.routes.values()].every((live) => live === input),
		),
		source_armed: boolean(
			'Input waits for Take',
			'Take mode: this input is ready, but not sent yet',
			STYLE.armed,
			[input],
			({ input }) => panel.armed === input,
		),
		take_ready: boolean(
			'Take has something to send',
			'Take mode: an input is waiting for the Take button',
			STYLE.armed,
			[],
			() => panel.armed !== null,
		),
		take_mode: boolean('Take mode is on', 'Sources wait for the Take button', STYLE.on, [], () => panel.takeMode),
		input_signal: boolean(
			'Input has a signal',
			'The switcher reports a connected source on this input',
			STYLE.on,
			[input],
			({ input, state }) => state.inputLinks.get(input) === true,
		),
		output_connected: boolean(
			'Output is connected',
			'The switcher reports a connected display on this output',
			STYLE.on,
			[output],
			({ output, state }) => state.outputLinks.get(output) === true,
		),
		output_off: boolean(
			'Output is switched off',
			'The picture of this output was switched off',
			STYLE.off,
			[output],
			({ output, state }) => state.streams.get(output) === false,
		),
		panel_locked: boolean(
			'Front panel is locked',
			'The buttons on the switcher itself are locked',
			STYLE.off,
			[],
			({ state }) => state.locked === true,
		),
		power_off: boolean(
			'Switcher is off (standby)',
			'The switcher reports that its power is off',
			STYLE.off,
			[],
			({ state }) => state.power === false,
		),
	}
}
