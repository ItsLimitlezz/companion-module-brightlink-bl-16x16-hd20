const UNKNOWN = '-'

/** Every variable with its description and its current value. `self` is the module instance from main.js. */
function allVariables({ switcher, names, panel, lastReply }) {
	const { state } = switcher
	const { size, routes } = state
	const onOff = (value) => (value === undefined ? UNKNOWN : value ? 'on' : 'off')
	const inputName = (number) => (number ? names.input(number) : UNKNOWN)
	const list = []
	const add = (variableId, name, value) => list.push({ variableId, name, value })

	add('selected_output', 'Selected output: number', panel.selected ?? UNKNOWN)
	add('selected_output_name', 'Selected output: name', panel.selected ? names.output(panel.selected) : UNKNOWN)
	add('selected_input', 'Input on the selected output: number', routes.get(panel.selected) ?? UNKNOWN)
	add('selected_input_name', 'Input on the selected output: name', inputName(routes.get(panel.selected)))
	add('armed_input', 'Take mode: number of the waiting input', panel.armed ?? UNKNOWN)
	add('armed_input_name', 'Take mode: name of the waiting input', inputName(panel.armed))

	for (let output = 1; output <= size.outputs; output++) {
		add(`output_${output}_name`, `Output ${output}: name`, names.output(output))
		add(`output_${output}_input`, `Output ${output}: number of the input on it`, routes.get(output) ?? UNKNOWN)
		add(`output_${output}_input_name`, `Output ${output}: name of the input on it`, inputName(routes.get(output)))
	}
	for (let input = 1; input <= size.inputs; input++) {
		add(`input_${input}_name`, `Input ${input}: name`, names.input(input))
	}
	for (let preset = 1; preset <= 8; preset++) {
		add(`preset_${preset}_name`, `Preset ${preset}: name`, names.preset(preset))
	}

	add('model', 'Model of the switcher', state.model || UNKNOWN)
	add('firmware', 'Firmware of the switcher', state.firmware || UNKNOWN)
	add('power', 'Switcher power (on or off)', onOff(state.power))
	add('panel_lock', 'Front panel lock (on or off)', onOff(state.locked))
	add('last_reply', 'Answer to the last custom command', lastReply)
	return list
}

export function variableDefinitions(self) {
	return allVariables(self).map(({ variableId, name }) => ({ variableId, name }))
}

export function variableValues(self) {
	return Object.fromEntries(allVariables(self).map(({ variableId, value }) => [variableId, value]))
}
