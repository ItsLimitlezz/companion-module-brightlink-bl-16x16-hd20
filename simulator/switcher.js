import { createServer } from 'node:net'

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
const range = (count) => Array.from({ length: count }, (_, index) => index + 1)

/**
 * A pretend Brightlink switcher. It follows the "16x16 HDMI matrix ASCII Commands" sheet (V1.00.01),
 * and can also misbehave in the ways a real one might.
 *
 * It only knows what the sheet says. Where the sheet is silent, an option picks the behaviour.
 */
export class SimulatedSwitcher {
	/** Every command that arrived, in order */
	received = []
	/** Commands that arrived while the last one was still being worked on. A slow controller could lose these */
	overruns = 0
	/** Leave this many of the next commands unanswered and undone */
	ignoreNext = 0
	/** Carry out this many of the next commands, but do not answer them */
	muteNext = 0
	power = true
	locked = false

	#options
	#server
	#client = null
	#pending = ''
	#waiting = 0
	#work = Promise.resolve()
	#startingUp = false
	#stored = new Map()

	/**
	 * @param {number} [options.inputs]
	 * @param {number} [options.outputs]
	 * @param {string} [options.model] the answer to "r type!"
	 * @param {[number, number]} [options.delay] shortest and longest thinking time, in ms
	 * @param {boolean} [options.split] cut replies in pieces at random points
	 * @param {string} [options.lineBreak] what ends a line. Can be empty
	 * @param {boolean} [options.echo] repeat every command before the answer
	 * @param {boolean} [options.telnet] send telnet control bytes when a client connects
	 * @param {boolean} [options.needsLineBreak] only act on a command after a line break
	 * @param {boolean} [options.upperCase] answer in capitals
	 * @param {boolean} [options.standbySilent] in standby, only answer power questions
	 * @param {'all' | 'list'} [options.allReply] how to confirm a route to all outputs
	 * @param {number} [options.startUpTime] how long power on takes, in ms
	 * @param {string[]} [options.unknown] beginnings of commands to answer with E00
	 * @param {(line: string) => void} [options.log]
	 */
	constructor(options = {}) {
		this.#options = {
			inputs: 16,
			outputs: 16,
			model: 'HDP-MXB1616',
			delay: [15, 60],
			split: true,
			lineBreak: '\r\n',
			echo: false,
			telnet: false,
			needsLineBreak: false,
			upperCase: false,
			standbySilent: true,
			allReply: 'all',
			startUpTime: 1500,
			unknown: [],
			log: () => {},
			...options,
		}
		const { inputs, outputs } = this.#options
		this.routes = new Map(range(outputs).map((output) => [output, output]))
		this.streams = new Map(range(outputs).map((output) => [output, true]))
		this.inputLinks = new Map(range(inputs).map((input) => [input, input <= 6]))
		this.outputLinks = new Map(range(outputs).map((output) => [output, output <= 4]))
		this.#server = createServer((socket) => this.#welcome(socket))
	}

	/** Start listening. Port 0 picks a free one. Resolves to the port. */
	async start(port = 0, host = '127.0.0.1') {
		await new Promise((resolve, reject) => {
			this.#server.once('error', reject)
			this.#server.listen(port, host, resolve)
		})
		return this.#server.address().port
	}

	async stop() {
		this.dropConnection()
		await new Promise((resolve) => this.#server.close(resolve))
	}

	get connected() {
		return this.#client !== null
	}

	// ---- What a person can do at the switcher itself ----

	/** Change a route with the buttons on the front. The switcher does not announce this. */
	pressRoute(input, output) {
		this.routes.set(output, input)
		this.#options.log(`front panel: input ${input} to output ${output}`)
	}

	pressPower(on) {
		this.power = on
		this.#options.log(`front panel: power ${on ? 'on' : 'off'}`)
	}

	/** Pull the network cable for a moment. */
	dropConnection() {
		this.#client?.destroy()
		this.#client = null
	}

	/** Say something without being asked. */
	announce(text) {
		this.#client?.write(text)
	}

	// ---- The network side ----

	#welcome(socket) {
		socket.on('error', () => {})
		if (this.#client) {
			this.#options.log('second client refused')
			socket.destroy()
			return
		}
		this.#client = socket
		this.#pending = ''
		this.#options.log('client connected')

		socket.on('data', (bytes) => this.#receive(socket, bytes))
		socket.on('close', () => {
			if (this.#client === socket) this.#client = null
			this.#options.log('client gone')
		})
		// IAC WILL ECHO, IAC WILL SUPPRESS-GO-AHEAD, IAC DO TERMINAL-TYPE
		if (this.#options.telnet) socket.write(Buffer.from([255, 251, 1, 255, 251, 3, 255, 253, 24]))
	}

	#receive(socket, bytes) {
		// Telnet answers from the client are three bytes that start with 255
		const text = Buffer.from(bytes).toString('latin1')
		this.#pending += text.replace(/\xff[\xfb-\xfe][\s\S]/g, '')

		const end = this.#options.needsLineBreak ? /!\r?\n/ : /!/
		for (let match = end.exec(this.#pending); match; match = end.exec(this.#pending)) {
			const command = this.#pending.slice(0, match.index).trim()
			this.#pending = this.#pending.slice(match.index + match[0].length)
			this.received.push(command)
			if (this.#waiting > 0) this.overruns += 1

			// One simple controller: it works through the commands in order
			this.#waiting += 1
			this.#work = this.#work.then(() => this.#carryOut(socket, command)).finally(() => (this.#waiting -= 1))
		}
	}

	async #carryOut(socket, command) {
		if (this.ignoreNext > 0 || this.#startingUp) {
			if (!this.#startingUp) this.ignoreNext -= 1
			this.#options.log(`${command}! ignored`)
			return
		}

		const [shortest, longest] = this.#options.delay
		await sleep(shortest + Math.random() * (longest - shortest))
		const lines = this.#answer(command)
		const startsUp = lines.includes('System Initializing...')
		if (startsUp) this.#startingUp = true
		this.#options.log(`${command}! => ${lines.join(' | ')}`)

		if (this.muteNext > 0) this.muteNext -= 1
		else await this.#say(socket, this.#options.echo ? [`${command}!`, ...lines] : lines)

		if (startsUp) {
			setTimeout(() => {
				this.#startingUp = false
				void this.#say(socket, ['Initialization Finished!', 'FW version 1.00.01'])
			}, this.#options.startUpTime)
		}
	}

	async #say(socket, lines) {
		if (lines.length === 0) return
		const { lineBreak, split, upperCase } = this.#options
		let text = lines.map((line) => line + lineBreak).join('')
		if (upperCase) text = text.toUpperCase()

		while (split && text.length > 1 && Math.random() < 0.7) {
			const cut = 1 + Math.floor(Math.random() * (text.length - 1))
			if (socket.destroyed) return
			socket.write(text.slice(0, cut))
			text = text.slice(cut)
			await sleep(Math.random() * 20)
		}
		if (!socket.destroyed) socket.write(text)
	}

	// ---- The command sheet ----

	#answer(command) {
		const { inputs, outputs, model, standbySilent, allReply, unknown } = this.#options
		const text = command.toLowerCase().replace(/\s+/g, ' ')
		if (unknown.some((start) => text.startsWith(start))) return ['E00']

		let match
		if ((match = /^s power ([01])$/.exec(text))) {
			const wasOn = this.power
			this.power = match[1] === '1'
			if (!this.power) return ['power off', 'POWER 0']
			return wasOn ? ['power on'] : ['power on', '', 'System Initializing...']
		}
		if (text === 'r power') return [this.power ? 'power on' : 'power off']
		if (!this.power && standbySilent) return []

		const onOff = (value) => (value ? 'on' : 'off')
		const listOf = (number, count, line) =>
			number > count ? ['E01'] : (number === 0 ? range(count) : [number]).map(line)

		if (text === 'r type') return [model]
		if (text === 'r fw version') return ['MCU BOOT:V1.00.01', 'MCU APP :V1.00.01', 'WEB GUI :V1.00']
		if (text === 'r lock') return [`panel button lock ${onOff(this.locked)}`]
		if ((match = /^s lock ([01])$/.exec(text))) {
			this.locked = match[1] === '1'
			return [`panel button lock ${onOff(this.locked)}`]
		}
		if ((match = /^r link in (\d+)$/.exec(text))) {
			return listOf(+match[1], inputs, (n) => `hdmi input ${n}: ${this.inputLinks.get(n) ? 'connect' : 'disconnect'}`)
		}
		if ((match = /^r link out (\d+)$/.exec(text))) {
			return listOf(
				+match[1],
				outputs,
				(n) => `hdmi output ${n}: ${this.outputLinks.get(n) ? 'connect' : 'disconnect'}`,
			)
		}

		if ((match = /^s in (\d+) av out (\d+)$/.exec(text))) {
			const [input, output] = [+match[1], +match[2]]
			if (input < 1 || input > inputs || output > outputs) return ['E01']
			const changed = output === 0 ? range(outputs) : [output]
			for (const number of changed) this.routes.set(number, input)
			if (output === 0 && allReply === 'all') return [`input ${input} -> all outputs`]
			return changed.map((number) => `input ${input} -> output ${number}`)
		}
		if ((match = /^r av out (\d+)$/.exec(text))) {
			return listOf(+match[1], outputs, (n) => `input ${this.routes.get(n)} -> output ${n}`)
		}

		if ((match = /^s hdmi (\d+) stream ([01])$/.exec(text))) {
			const [output, on] = [+match[1], match[2] === '1']
			if (output > outputs) return ['E01']
			for (const number of output === 0 ? range(outputs) : [output]) this.streams.set(number, on)
			const word = on ? 'Enable' : 'Disable'
			return [output === 0 ? `${word} hdmi all outputs stream` : `${word} hdmi output ${output} stream`]
		}
		if ((match = /^r hdmi (\d+) stream$/.exec(text))) {
			return listOf(+match[1], outputs, (n) => `${this.streams.get(n) ? 'Enable' : 'Disable'} hdmi output ${n} stream`)
		}

		if ((match = /^s (save|recall|clear) preset (\d+)$/.exec(text))) {
			const [action, number] = [match[1], +match[2]]
			if (number < 1 || number > 8) return ['E01']
			if (action === 'save') this.#stored.set(number, new Map(this.routes))
			if (action === 'recall' && this.#stored.has(number)) this.routes = new Map(this.#stored.get(number))
			if (action === 'clear') this.#stored.delete(number)
			return [{ save: 'save to', recall: 'recall from', clear: 'clear' }[action] + ` preset ${number}`]
		}
		if ((match = /^r preset (\d+)$/.exec(text))) {
			const stored = this.#stored.get(+match[1]) ?? this.routes
			return [...stored].map(([output, input]) => `input ${input} -> output ${output}`)
		}

		if ((match = /^s cec hdmi out (\d+) (on|off)$/.exec(text))) {
			if (+match[1] > outputs) return ['E01']
			return [`hdmi ${match[1] === '0' ? 'all outputs' : `output ${match[1]}`} power ${match[2]}`]
		}
		if (text === 'r status') {
			return ['Get the unit all status:', `power ${onOff(this.power)}`, `panel button lock ${onOff(this.locked)}`]
		}
		return ['E00']
	}
}
