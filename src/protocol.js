/**
 * The switcher's own language, from Brightlink's "16x16 HDMI matrix ASCII Commands" sheet (V1.00.01).
 *
 * Commands are plain text and end with an exclamation mark. Replies are lines of plain text.
 * This file only builds commands and reads replies. It does not talk to the network.
 */

/** Everything the module can ask or tell the switcher. Output 0 means "all outputs". */
export const commands = {
	readType: () => 'r type!',
	readFirmware: () => 'r fw version!',
	readPower: () => 'r power!',
	readLock: () => 'r lock!',
	readRoutes: (output = 0) => `r av out ${output}!`,
	readStreams: (output = 0) => `r hdmi ${output} stream!`,
	readInputLinks: () => 'r link in 0!',
	readOutputLinks: () => 'r link out 0!',
	route: (input, output) => `s in ${input} av out ${output}!`,
	stream: (output, on) => `s hdmi ${output} stream ${on ? 1 : 0}!`,
	power: (on) => `s power ${on ? 1 : 0}!`,
	lock: (on) => `s lock ${on ? 1 : 0}!`,
	preset: (action, number) => `s ${action} preset ${number}!`,
	display: (output, on) => `s cec hdmi out ${output} ${on ? 'on' : 'off'}!`,
	// The sheet lists this second spelling too, for outputs 1 to 8 only
	displayShort: (output, on) => `s cec out ${output} ${on ? 'on' : 'off'}!`,
}

// A port is "input 3", "hdmi output 3", "all outputs" or "output all"
const port = (side) => `(?:hdmi\\s*)?(?:(all)\\s*(?:hdmi\\s*)?${side}(?:put)?s?|${side}(?:put)?s?\\s*(\\d{1,2}|all))`
const portNumber = (...groups) => {
	const value = groups.find((group) => group !== undefined)
	return /all/i.test(value) ? 0 : Number(value)
}
const isOn = (word) => /^(on|1|en)/i.test(word)

/**
 * One entry for each kind of reply. `read` turns a match into an event.
 * `(?<![a-z])` keeps a pattern from starting in the middle of a word.
 */
const PATTERNS = [
	{
		// input 1 -> output 2
		regex: new RegExp(`(?<![a-z])(?:hdmi\\s*)?in(?:put)?\\s*(\\d{1,2})\\s*[-=]*>\\s*${port('out')}`, 'gi'),
		read: (m) => ({ kind: 'route', input: Number(m[1]), output: portNumber(m[2], m[3]) }),
	},
	{
		// hdmi input 1: connect
		regex: new RegExp(`(?<![a-z])${port('in')}\\s*[:=]?\\s*(dis-?|un|not?[\\s-]*)?connect(?:ed)?`, 'gi'),
		read: (m) => ({ kind: 'inputLink', input: portNumber(m[1], m[2]), connected: !m[3] }),
	},
	{
		// hdmi output 1: disconnect
		regex: new RegExp(`(?<![a-z])${port('out')}\\s*[:=]?\\s*(dis-?|un|not?[\\s-]*)?connect(?:ed)?`, 'gi'),
		read: (m) => ({ kind: 'outputLink', output: portNumber(m[1], m[2]), connected: !m[3] }),
	},
	{
		// Enable hdmi output 1 stream
		regex: new RegExp(`(?<![a-z])(en|dis)abled?\\s*${port('out')}\\s*stream`, 'gi'),
		read: (m) => ({ kind: 'stream', output: portNumber(m[2], m[3]), on: isOn(m[1]) }),
	},
	{
		// hdmi output 1 stream: enable (not in the sheet, accepted just in case)
		regex: new RegExp(`(?<![a-z])${port('out')}\\s*stream\\s*[:=]?\\s*(enable|disable|on|off)`, 'gi'),
		read: (m) => ({ kind: 'stream', output: portNumber(m[1], m[2]), on: isOn(m[3]) }),
	},
	{
		// hdmi output 1 power on: the answer to a CEC command, not the power of the switcher itself
		regex: new RegExp(`(?<![a-z])${port('out')}\\s*power?\\s*(on|off)`, 'gi'),
		read: (m) => ({ kind: 'display', output: portNumber(m[1], m[2]), on: isOn(m[3]) }),
	},
	{
		// power on, power off, POWER 0. Only at the start of a line, see the CEC answer above
		regex: /^power\s*[:=]?\s*(on|off|0|1)(?![a-z0-9])/gi,
		read: (m) => ({ kind: 'power', on: isOn(m[1]) }),
	},
	{
		// panel button lock on
		regex: /(?<![a-z])(?:panel|button)[a-z\s]*lock\s*[:=]?\s*(on|off)/gi,
		read: (m) => ({ kind: 'lock', locked: isOn(m[1]) }),
	},
	{
		// save to preset 1, recall from preset 1, clear preset 1
		regex: /(?<![a-z])(save|recall|clear)[a-z]*\s*(?:to|from)?\s*preset\s*(\d)/gi,
		read: (m) => ({ kind: 'preset', action: m[1].toLowerCase(), preset: Number(m[2]) }),
	},
	{
		// MCU APP :V1.00.01
		regex: /(?<![a-z])(mcu\s*boot|mcu\s*app|web\s*gui|fw\s*version)\s*:?\s*(v?\d[\d.]*)/gi,
		read: (m) => ({ kind: 'firmware', part: m[1].toLowerCase().replace(/\s+/g, ' '), version: m[2] }),
	},
	{ regex: /system\s*initiali[sz]ing/gi, read: () => ({ kind: 'starting' }) },
	{ regex: /initiali[sz]ation\s*finish/gi, read: () => ({ kind: 'ready' }) },
	{ regex: /^(?:network\s*)?reboot/gi, read: () => ({ kind: 'starting' }) },
	{
		// E00 unknown command, E01 number out of range
		regex: /^(?:error\s*[:=]?\s*)?(E0\d)(?![0-9a-z])/gi,
		read: (m) => ({ kind: 'error', code: m[1].toUpperCase() }),
	},
]

/** What the switcher's error codes mean, for the log. */
export function explainError(code) {
	if (code === 'E00') return 'unknown command (E00)'
	if (code === 'E01') return 'number out of range (E01)'
	return `error ${code}`
}

/**
 * Turn one line of text into a list of events.
 * A line can hold several replies when the switcher leaves out the line breaks.
 */
export function readLine(line) {
	// Some connections repeat our own command before the answer: "r power!power on"
	const text = line
		.replace(/^[\s>#]*(?:help|[rs]\s[^!]*)!/i, '')
		.replace(/^[\s>#]+/, '')
		.trim()
	if (!text) return []

	const found = []
	for (const { regex, read } of PATTERNS) {
		for (const match of text.matchAll(regex)) found.push({ at: match.index, event: read(match) })
	}
	if (found.length === 0) return [{ kind: 'text', text }]
	return found.sort((a, b) => a.at - b.at).map(({ event }) => event)
}

/**
 * Work out the size from the model name.
 * HDP-MXB1616 is 16x16, HDP-MXB88DA is 8x8, BL-16X16-HD20 is 16x16.
 * @returns {{inputs: number, outputs: number} | null}
 */
export function sizeFromModel(model) {
	const match =
		/(?<!\d)(\d{1,2})\s*x\s*(\d{1,2})(?!\d)/i.exec(model) ||
		/MX[A-Z]*(\d{2})(\d{2})(?!\d)/i.exec(model) ||
		/MX[A-Z]*(\d)(\d)(?!\d)/i.exec(model)
	if (!match) return null

	const inputs = Number(match[1])
	const outputs = Number(match[2])
	const allowed = (count) => count >= 2 && count <= 32
	return allowed(inputs) && allowed(outputs) ? { inputs, outputs } : null
}

/** Does this line look like the answer to "r type!"? */
export function looksLikeModel(text) {
	return /^[A-Z0-9][A-Z0-9 _./-]{2,39}$/i.test(text) && /\d/.test(text)
}

const TELNET = { SE: 240, SB: 250, WILL: 251, WONT: 252, DO: 253, DONT: 254, IAC: 255 }

/**
 * Collects bytes from the switcher and hands back complete replies.
 * It copes with replies cut in pieces, several replies at once, and telnet control bytes.
 */
export class ReplyReader {
	#text = ''
	#telnet = null
	/** True once the switcher has ended a line with CR or LF */
	usesLineBreaks = false

	/** @returns {{events: object[], text: string, reply: Buffer | null}} `reply` is a telnet answer to send back */
	push(bytes) {
		const { text, reply } = this.#withoutTelnet(bytes)
		this.#text += text

		const lines = this.#text.split(/[\r\n]+/)
		if (lines.length > 1) this.usesLineBreaks = true
		this.#text = lines.pop()
		// A stream that never ends its lines must not fill the memory
		if (this.#text.length > 8192) this.#text = this.#text.slice(-1024)

		return { events: lines.flatMap(readLine), text, reply }
	}

	/** The start of a reply that has no line break yet */
	get unfinished() {
		return this.#text.trim()
	}

	/** What the unfinished text would mean if nothing more came */
	peek() {
		return readLine(this.#text)
	}

	/** Forget the unfinished text */
	clear() {
		this.#text = ''
	}

	#withoutTelnet(bytes) {
		const text = []
		const reply = []
		for (const byte of bytes) {
			if (this.#telnet === null) {
				if (byte === TELNET.IAC) this.#telnet = []
				else if (byte === 9 || byte === 10 || byte === 13 || (byte >= 32 && byte < 127)) text.push(byte)
				continue
			}

			// Inside a telnet sequence: IAC <verb> <option>, or IAC SB ... IAC SE
			this.#telnet.push(byte)
			const [verb, option] = this.#telnet
			if (verb === TELNET.SB) {
				if (byte === TELNET.SE && this.#telnet.at(-2) === TELNET.IAC) this.#telnet = null
			} else if (verb < TELNET.WILL || verb > TELNET.DONT) {
				this.#telnet = null
			} else if (option !== undefined) {
				// Politely refuse every option, as any plain telnet client may do
				if (verb === TELNET.DO) reply.push(TELNET.IAC, TELNET.WONT, option)
				if (verb === TELNET.WILL) reply.push(TELNET.IAC, TELNET.DONT, option)
				this.#telnet = null
			}
		}
		return { text: Buffer.from(text).toString('latin1'), reply: reply.length > 0 ? Buffer.from(reply) : null }
	}
}
