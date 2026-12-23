/** Split the text from the settings into names. Older Companion versions have no multi-line box, so ";" works too. */
export function splitNames(text) {
	return String(text ?? '')
		.split(/\r?\n|;/)
		.map((name) => name.trim())
}

/** Names of the ports: typed in the settings, else read from the switcher's web page, else "Input 1". */
export class Names {
	#typed
	#web = { inputs: [], outputs: [], presets: [] }

	constructor(inputText, outputText) {
		this.#typed = { inputs: splitNames(inputText), outputs: splitNames(outputText) }
	}

	input(number) {
		return this.#typed.inputs[number - 1] || this.#web.inputs[number - 1] || `Input ${number}`
	}

	output(number) {
		return this.#typed.outputs[number - 1] || this.#web.outputs[number - 1] || `Output ${number}`
	}

	preset(number) {
		return this.#web.presets[number - 1] || `Preset ${number}`
	}

	/** Use names from the web page. Returns true if that changed anything. */
	useWebNames(names) {
		if (JSON.stringify(names) === JSON.stringify(this.#web)) return false
		this.#web = names
		return true
	}
}

/**
 * Read the names that were typed into the switcher's own web page.
 *
 * This uses the separate web interface of the switcher. Brightlink's sheet gives the request but not the
 * address, so /cgi-bin/instr is what similar switchers use. Returns null when it does not work.
 */
export async function readWebNames(host, { fetch = globalThis.fetch, timeout = 3000 } = {}) {
	try {
		const response = await fetch(`http://${host}/cgi-bin/instr`, {
			method: 'POST',
			body: JSON.stringify({ comhead: 'get video status' }),
			signal: AbortSignal.timeout(timeout),
		})
		if (!response.ok) return null

		// The examples in the sheet are not valid JSON, so pick out the three lists by hand
		const text = await response.text()
		const list = (key) => {
			const match = new RegExp(`${key}\\s*"\\s*:\\s*\\[([^\\]]*)\\]`, 'i').exec(text)
			return match ? [...match[1].matchAll(/"([^"]*)"/g)].map(([, name]) => name.trim()) : []
		}
		const names = { inputs: list('allinputname'), outputs: list('alloutputname'), presets: list('allname') }
		return names.inputs.length > 0 || names.outputs.length > 0 ? names : null
	} catch {
		return null
	}
}
