/**
 * What the switcher has told us. Nothing in here is a guess: a value is only filled in by a reply,
 * and everything live is forgotten when the connection drops.
 */
export class SwitcherState {
	/** @param {{inputs: number, outputs: number}} size */
	constructor(size) {
		this.size = size
		this.model = ''
		this.firmware = ''
		this.forget()
	}

	/** Forget everything that can change while we are not looking. */
	forget() {
		/** @type {Map<number, number>} output -> input */
		this.routes = new Map()
		/** @type {Map<number, boolean>} */
		this.inputLinks = new Map()
		/** @type {Map<number, boolean>} */
		this.outputLinks = new Map()
		/** @type {Map<number, boolean>} output -> is its picture switched on */
		this.streams = new Map()
		/** @type {boolean | undefined} */
		this.power = undefined
		/** @type {boolean | undefined} */
		this.locked = undefined
	}

	/**
	 * Take over one reply.
	 * @returns {string | null} what changed: routes, links, streams, power, lock or info
	 */
	apply(event) {
		const { inputs, outputs } = this.size
		switch (event.kind) {
			case 'route':
				if (event.input < 1 || event.input > inputs) return null
				return fill(this.routes, event.output, outputs, event.input) ? 'routes' : null
			case 'inputLink':
				return fill(this.inputLinks, event.input, inputs, event.connected) ? 'links' : null
			case 'outputLink':
				return fill(this.outputLinks, event.output, outputs, event.connected) ? 'links' : null
			case 'stream':
				return fill(this.streams, event.output, outputs, event.on) ? 'streams' : null
			case 'power':
				if (this.power === event.on) return null
				this.power = event.on
				// Nothing is shown on any output in standby. The routes are read again after power on
				if (!event.on) this.routes.clear()
				return 'power'
			case 'lock':
				if (this.locked === event.locked) return null
				this.locked = event.locked
				return 'lock'
			case 'firmware':
				if (event.part !== 'mcu app' && event.part !== 'fw version') return null
				if (this.firmware === event.version) return null
				this.firmware = event.version
				return 'info'
			default:
				return null
		}
	}
}

/** Set one port, or all of them for port 0. Returns true if anything changed. */
function fill(map, port, count, value) {
	if (port > count) return false
	const ports = port === 0 ? Array.from({ length: count }, (_, index) => index + 1) : [port]
	const changed = ports.filter((number) => map.get(number) !== value)
	for (const number of changed) map.set(number, value)
	return changed.length > 0
}
