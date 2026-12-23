/** The dropdowns shared by actions and feedbacks. */

const numbers = (count) => Array.from({ length: count }, (_, index) => index + 1)

/** Lists like "3: Camera 3". A port without its own name is just "Input 3". */
export function portChoices(size, names) {
	const choice = (number, name, plain) => ({ id: number, label: name === plain ? plain : `${number}: ${name}` })
	return {
		inputs: numbers(size.inputs).map((n) => choice(n, names.input(n), `Input ${n}`)),
		outputs: numbers(size.outputs).map((n) => choice(n, names.output(n), `Output ${n}`)),
		presets: numbers(8).map((n) => choice(n, names.preset(n), `Preset ${n}`)),
	}
}

export const inputOption = (choices) => ({
	type: 'dropdown',
	id: 'input',
	label: 'Input',
	tooltip: 'You can also type a number or a variable',
	default: 1,
	choices: choices.inputs,
	allowCustom: true,
})

export const outputOption = (choices, { withAll = false } = {}) => ({
	type: 'dropdown',
	id: 'output',
	label: 'Output',
	tooltip: 'You can also type a number or a variable',
	default: 1,
	choices: withAll ? [{ id: 0, label: 'All outputs' }, ...choices.outputs] : choices.outputs,
	allowCustom: true,
})

export const modeOption = {
	type: 'dropdown',
	id: 'mode',
	label: 'Do',
	default: 'toggle',
	choices: [
		{ id: 'on', label: 'On' },
		{ id: 'off', label: 'Off' },
		{ id: 'toggle', label: 'Toggle' },
	],
}

/** Read a port from a dropdown: a number, or typed text that may hold a variable. */
export async function readPort(value, context) {
	const text = typeof value === 'string' ? await context.parseVariablesInString(value) : value
	const number = Number(text)
	return text !== '' && Number.isInteger(number) ? number : NaN
}

/** Turn on/off/toggle into true or false. Unknown stays undefined when toggling. */
export function readMode(mode, current) {
	if (mode !== 'toggle') return mode === 'on'
	return current === undefined ? undefined : !current
}
