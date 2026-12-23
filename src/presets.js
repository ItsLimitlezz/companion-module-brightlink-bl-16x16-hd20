import { STYLE } from './style.js'

const press = (actionId, options = {}) => [{ down: [{ actionId, options }], up: [] }]
const light = (feedbackId, options, style) => ({ feedbackId, options, style })

/**
 * The ready-made buttons in Companion's "Presets" tab.
 * Companion sorts the groups by name, so they are numbered in the order most people need them.
 */
export function presetDefinitions(self) {
	const { switcher, label } = self
	const { inputs, outputs } = switcher.state.size
	const variable = (name) => `$(${label}:${name})`

	const presets = {}
	const heading = (category, name, text) => {
		presets[`text_${category}_${name}`] = { type: 'text', category, name, text }
	}
	const button = (id, category, name, look, text, steps, feedbacks = [], size = '18') => {
		presets[id] = {
			type: 'button',
			category,
			name,
			style: { ...look, text, size, alignment: 'center:center', show_topbar: false },
			steps,
			feedbacks,
		}
	}

	const DESTINATIONS = '1. Destination buttons (outputs)'
	heading(
		DESTINATIONS,
		'Pick an output first',
		'The button shows the output and the source that is on it now. Press it, then press a source button.',
	)
	for (let output = 1; output <= outputs; output++) {
		button(
			`select_${output}`,
			DESTINATIONS,
			`Select output ${output}`,
			STYLE.output,
			`${variable(`output_${output}_name`)}\\n${variable(`output_${output}_input_name`)}`,
			press('select_output', { output }),
			[light('output_selected', { output }, STYLE.selected)],
			'14',
		)
	}

	const SOURCES = '2. Source buttons (inputs)'
	heading(
		SOURCES,
		'Then pick a source',
		'The source that is live on the selected output lights up green. Press another one to switch.',
	)
	for (let input = 1; input <= inputs; input++) {
		button(
			`source_${input}`,
			SOURCES,
			`Send input ${input} to the selected output`,
			STYLE.source,
			variable(`input_${input}_name`),
			press('route_selected', { input }),
			[light('source_live', { input }, STYLE.live), light('source_armed', { input }, STYLE.armed)],
		)
	}

	const CONTROLS = '3. Undo and take'
	heading(
		CONTROLS,
		'Undo and take',
		'Take and Cancel are only needed with take mode, where a source waits until you press Take.',
	)
	button('undo', CONTROLS, 'Undo the last route change', STYLE.control, 'UNDO', press('undo'))
	button('take', CONTROLS, 'Take', STYLE.control, 'TAKE', press('take'), [light('take_ready', {}, STYLE.armed)], '24')
	button('take_cancel', CONTROLS, 'Cancel take', STYLE.control, 'CANCEL', press('take_cancel'), [], '14')
	button(
		'take_mode',
		CONTROLS,
		'Take mode on or off',
		STYLE.control,
		'TAKE\\nMODE',
		press('take_mode', { mode: 'toggle' }),
		[light('take_mode', {}, STYLE.on)],
	)
	button(
		'selected_info',
		CONTROLS,
		'Show the selected output and its source',
		STYLE.control,
		`Selected:\\n${variable('selected_output_name')}\\n${variable('selected_input_name')}`,
		[{ down: [], up: [] }],
		[],
		'14',
	)

	const EVERYWHERE = '4. Send an input to all outputs'
	heading(EVERYWHERE, 'One source everywhere', 'Lights up green when this input is on every output.')
	for (let input = 1; input <= inputs; input++) {
		button(
			`all_${input}`,
			EVERYWHERE,
			`Send input ${input} to all outputs`,
			STYLE.source,
			`${variable(`input_${input}_name`)}\\nto ALL`,
			press('route_all', { input }),
			[light('source_on_all', { input }, STYLE.live)],
			'14',
		)
	}

	const STORED = '5. Stored presets of the switcher'
	heading(STORED, 'Recall', 'Brings back all the routes stored in the switcher.')
	for (let preset = 1; preset <= 8; preset++) {
		const text = variable(`preset_${preset}_name`)
		button(
			`recall_${preset}`,
			STORED,
			`Recall preset ${preset}`,
			STYLE.stored,
			text,
			press('preset_recall', { preset }),
		)
	}
	heading(
		STORED,
		'Save (hold for 2 seconds)',
		'Stores the routes as they are now. Hold the button, so it cannot happen by accident.',
	)
	for (let preset = 1; preset <= 8; preset++) {
		const actions = [{ actionId: 'preset_save', options: { preset } }]
		button(
			`save_${preset}`,
			STORED,
			`Hold to save preset ${preset}`,
			STYLE.save,
			`HOLD TO\\nSAVE\\n${variable(`preset_${preset}_name`)}`,
			[{ down: [], up: [], 2000: { options: { runWhileHeld: true }, actions } }],
			[],
			'14',
		)
	}

	const SYSTEM = '6. Switcher and outputs on and off'
	heading(SYSTEM, 'Switcher', 'Power, front panel lock and a test report for support.')
	button(
		'power',
		SYSTEM,
		'Switcher power on or standby',
		STYLE.control,
		`POWER\\n${variable('power')}`,
		press('power', { mode: 'toggle' }),
		[light('power_off', {}, STYLE.off)],
		'14',
	)
	button(
		'panel_lock',
		SYSTEM,
		'Lock or unlock the front panel',
		STYLE.control,
		`PANEL\\nLOCK\\n${variable('panel_lock')}`,
		press('panel_lock', { mode: 'toggle' }),
		[light('panel_locked', {}, STYLE.off)],
		'14',
	)
	button('report', SYSTEM, 'Write a test report to the log', STYLE.control, 'TEST\\nREPORT', press('report'), [], '14')
	heading(SYSTEM, 'Outputs on and off', 'Stops or starts the picture on one output. Red means it is off.')
	for (let output = 1; output <= outputs; output++) {
		button(
			`picture_${output}`,
			SYSTEM,
			`Switch output ${output} on or off`,
			STYLE.control,
			`${variable(`output_${output}_name`)}\\nON / OFF`,
			press('output_picture', { output, mode: 'toggle' }),
			[light('output_off', { output }, STYLE.off)],
			'14',
		)
	}

	for (let output = 1; output <= outputs; output++) {
		const category = `7. Direct routes to output ${String(output).padStart(2, '0')}`
		heading(
			category,
			`Direct routes to output ${output}`,
			'One press sends this input to this output. Green means it is live.',
		)
		for (let input = 1; input <= inputs; input++) {
			button(
				`route_${input}_${output}`,
				category,
				`Input ${input} to output ${output}`,
				STYLE.source,
				`${variable(`input_${input}_name`)}\\nto\\n${variable(`output_${output}_name`)}`,
				press('route', { input, outputs: [output] }),
				[light('route_active', { input, output }, STYLE.live)],
				'14',
			)
		}
	}
	return presets
}
