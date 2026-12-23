import { Regex } from '@companion-module/base'

const SIZES = {
	'16x16': { inputs: 16, outputs: 16 },
	'8x8': { inputs: 8, outputs: 8 },
	'4x4': { inputs: 4, outputs: 4 },
}

/** The settings page of the connection. */
export function configFields() {
	return [
		{
			type: 'textinput',
			id: 'host',
			label: 'IP address of the switcher',
			width: 8,
			default: '',
			required: true,
			regex: Regex.HOSTNAME,
		},
		{
			type: 'number',
			id: 'port',
			label: 'Port',
			tooltip: '8000 is the normal control port. 23 (telnet) works too',
			width: 4,
			default: 8000,
			min: 1,
			max: 65535,
		},
		{
			type: 'textinput',
			id: 'inputNames',
			label: 'Input names, one per line',
			tooltip: 'The first line is input 1. Leave a line empty to skip one. You can also put ; between the names',
			width: 6,
			default: '',
			// Companion 4.1 and later show a box with several lines. 4.0 ignores this and shows one line
			multiline: true,
		},
		{
			type: 'textinput',
			id: 'outputNames',
			label: 'Output names, one per line',
			tooltip: 'The first line is output 1. Leave a line empty to skip one. You can also put ; between the names',
			width: 6,
			default: '',
			multiline: true,
		},
		{
			type: 'dropdown',
			id: 'size',
			label: 'Size',
			tooltip: 'Automatic asks the switcher for its size',
			width: 4,
			default: 'auto',
			choices: [{ id: 'auto', label: 'Automatic' }, ...Object.keys(SIZES).map((id) => ({ id, label: id }))],
		},
		{
			type: 'number',
			id: 'pollSeconds',
			label: 'Read the routes every (seconds)',
			tooltip: 'This is how quickly a change on the front panel shows up on the buttons',
			width: 4,
			default: 2,
			min: 0.5,
			max: 60,
			step: 0.5,
		},
		{
			type: 'checkbox',
			id: 'takeMode',
			label: 'Take mode',
			tooltip: 'A source button waits until you press the Take button',
			width: 4,
			default: false,
		},
		{
			type: 'checkbox',
			id: 'webNames',
			label: 'Also try to read the names from the web page of the switcher (experimental)',
			width: 12,
			default: false,
		},
	]
}

/** Clean up what came from the settings page, so the rest of the module can trust it. */
export function readConfig(config) {
	const number = (value, fallback, min, max) => {
		const parsed = Number(value)
		return Number.isFinite(parsed) && value !== '' && value !== null ? Math.min(max, Math.max(min, parsed)) : fallback
	}
	return {
		host: String(config.host ?? '').trim(),
		port: Math.round(number(config.port, 8000, 1, 65535)),
		pollTime: number(config.pollSeconds, 2, 0.5, 60) * 1000,
		size: SIZES[config.size],
		takeMode: Boolean(config.takeMode),
		webNames: Boolean(config.webNames),
		inputNames: config.inputNames,
		outputNames: config.outputNames,
		selectedOutput: Number.isInteger(config.selectedOutput) ? config.selectedOutput : null,
	}
}
