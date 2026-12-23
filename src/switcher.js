import { EventEmitter } from 'node:events'
import { Link } from './link.js'
import { commands, explainError, looksLikeModel, ReplyReader, sizeFromModel } from './protocol.js'
import { CommandQueue } from './queue.js'
import { SwitcherState } from './state.js'

const DEFAULT_SIZE = { inputs: 16, outputs: 16 }
const START_UP_TIME = 15000
const UNDO_STEPS = 20
// Hang up after this many questions in a row without a single byte back
const MAX_SILENT = 4

/**
 * One Brightlink switcher: keeps the connection, reads its state and carries out commands.
 *
 * Events:
 * - `status` (status, message): `connecting`, `ok`, `failed` or `silent`
 * - `change` (topic): routes, links, streams, power, lock, info or size
 */
export class Switcher extends EventEmitter {
	#log
	#link
	#reader
	#queue
	#pollTime
	#autoSize
	#lineEnd = ''
	#session = 0
	#pollTimer = null
	#turn = 0
	#silentInRow = 0
	#lastRaw = new Map()
	#skipped = new Map()
	#routesAnswered = false
	#refreshing = null
	#undo = []

	/**
	 * @param {string} options.host
	 * @param {number} options.port
	 * @param {number} options.pollTime how often to read the routes, in ms
	 * @param {{inputs: number, outputs: number}} [options.size] fixed size, or leave out to ask the switcher
	 * @param {(level: string, message: string) => void} options.log
	 * @param {object} [options.timing] shorter times for the tests
	 */
	constructor({ host, port, pollTime = 2000, size, log = () => {}, timing = {} }) {
		super()
		this.#log = log
		this.#pollTime = pollTime
		this.#autoSize = !size
		this.state = new SwitcherState(size ?? DEFAULT_SIZE)

		this.#link = new Link({ host, port, retryDelays: timing.retryDelays })
		this.#link.on('connecting', () => this.emit('status', 'connecting', `Connecting to ${host}:${port}`))
		this.#link.on('open', () => void this.#onOpen())
		this.#link.on('data', (bytes) => this.#onData(bytes))
		this.#link.on('lost', (reason) => this.#onLost(reason))

		this.#newQueue(timing)
	}

	#newQueue(timing) {
		this.#reader = new ReplyReader()
		this.#queue = new CommandQueue({
			send: (command) => this.#link.write(command + this.#lineEnd),
			reader: this.#reader,
			onEvents: (events) => this.#apply(events),
			...timing.queue,
		})
	}

	start() {
		this.#link.start()
	}

	stop() {
		this.#session += 1
		clearTimeout(this.#pollTimer)
		this.#link.stop()
		this.#queue.close()
	}

	// ---- What the buttons can do ----

	/** Send one input to one or more outputs. Resolves to true when the switcher confirmed all of them. */
	async route(input, outputs) {
		const valid = outputs.filter((output) => this.#isOutput(output))
		if (!this.#isInput(input) || valid.length === 0) {
			this.#log('warn', `There is no route from input ${input} to output ${outputs.join(', ')} on this switcher`)
			return false
		}
		this.#remember(valid)

		const results = await Promise.all(valid.map((output) => this.#routeOne(input, output)))
		return results.every(Boolean)
	}

	/** Send one input to every output with a single command. */
	async routeAll(input) {
		if (!this.#isInput(input)) {
			this.#log('warn', `There is no input ${input} on this switcher`)
			return false
		}
		this.#remember(this.#allOutputs())
		return this.#routeEverywhere(input)
	}

	/** Put back the routes from before the last change made here. */
	async undo() {
		while (this.#undo.length > 0) {
			const before = this.#undo.pop()
			const changed = [...before].filter(([output, input]) => this.state.routes.get(output) !== input)
			if (changed.length === 0) continue

			const inputs = new Set(before.values())
			if (changed.length > 1 && inputs.size === 1 && before.size === this.state.size.outputs) {
				return this.#routeEverywhere([...inputs][0])
			}
			const results = await Promise.all(changed.map(([output, input]) => this.#routeOne(input, output)))
			return results.every(Boolean)
		}
		this.#log('info', 'Nothing to undo')
		return false
	}

	/** @param {'recall' | 'save' | 'clear'} action */
	async preset(action, number) {
		if (action === 'recall') this.#remember(this.#allOutputs())
		const done = await this.#tell(commands.preset(action, number), (event) => event.kind === 'preset')
		if (action === 'recall') await this.readRoutes({ user: true })
		return done
	}

	/** Switch the picture of an output on or off. Output 0 means all. */
	async setStream(output, on) {
		const done = await this.#tell(commands.stream(output, on), (event) => event.kind === 'stream' && event.on === on)
		if (!done) await this.#read('streams', { user: true })
		return done
	}

	async setPower(on) {
		return this.#tell(commands.power(on), (event) => event.kind === 'power' && event.on === on)
	}

	async setLock(on) {
		return this.#tell(commands.lock(on), (event) => event.kind === 'lock' && event.locked === on)
	}

	/** Ask the display on an output to switch on or off, over the HDMI cable (CEC). Output 0 means all. */
	async setDisplay(output, on) {
		const isAnswer = (event) => event.kind === 'display'
		const result = await this.#ask(commands.display(output, on), { user: true, isAnswer })
		// The sheet lists two spellings of this command. Try the other one if this model does not know the first
		if (result.code === 'E00') return this.#tell(commands.displayShort(output, on), isAnswer)
		return this.#check(commands.display(output, on), result)
	}

	/** Send any command. Resolves to the text the switcher sent back. */
	async custom(text) {
		const command = text.trim().endsWith('!') ? text.trim() : `${text.trim()}!`
		// Any reply will do, and a pause means it is complete
		const result = await this.#ask(command, { user: true, isComplete: () => false })
		this.#check(command, result)
		return result.raw.trim()
	}

	/** Ask the switcher everything we know how to ask, and return its exact words. For support. */
	async report() {
		const questions = [
			commands.readType(),
			commands.readFirmware(),
			commands.readPower(),
			commands.readLock(),
			commands.readRoutes(),
			commands.readStreams(),
			commands.readInputLinks(),
			commands.readOutputLinks(),
			'r status!',
		]
		const lines = []
		for (const question of questions) {
			const { raw, status, ms } = await this.#queue.add(question, { isComplete: () => false })
			lines.push(`${question} => ${JSON.stringify(raw)} (${status}, ${ms} ms)`)
		}
		return lines
	}

	// ---- Reading the switcher ----

	async readRoutes({ user = false } = {}) {
		const result = await this.#read('routes', { user })
		this.#routesAnswered = result.status === 'answered'
		return result
	}

	readStreams() {
		return this.#read('streams', { user: true })
	}

	#read(topic, options) {
		const { inputs, outputs } = this.state.size
		const list = (command, kind, side, count) => ({
			command,
			isAnswer: (event) => event.kind === kind,
			// Done when every port was mentioned, or "all" was
			isComplete: (answers) => {
				const ports = new Set(answers.map((event) => event[side]))
				return ports.has(0) || ports.size >= count
			},
		})
		const questions = {
			routes: () => list(commands.readRoutes(), 'route', 'output', outputs),
			streams: () => list(commands.readStreams(), 'stream', 'output', outputs),
			inputLinks: () => list(commands.readInputLinks(), 'inputLink', 'input', inputs),
			outputLinks: () => list(commands.readOutputLinks(), 'outputLink', 'output', outputs),
			power: () => ({ command: commands.readPower(), isAnswer: (event) => event.kind === 'power' }),
			lock: () => ({ command: commands.readLock(), isAnswer: (event) => event.kind === 'lock' }),
			type: () => ({
				command: commands.readType(),
				isAnswer: (event) => event.kind === 'text' && looksLikeModel(event.text),
			}),
			firmware: () => ({
				command: commands.readFirmware(),
				isAnswer: (event) => event.kind === 'firmware',
				isComplete: (answers) => answers.some((event) => event.part === 'web gui'),
			}),
		}
		const { command, ...expected } = questions[topic]()
		return this.#ask(command, { ...expected, ...options })
	}

	async #readEverything(session) {
		await this.readRoutes()
		await this.#read('power')
		if (session !== this.#session) return
		// In standby the switcher may ignore all other questions. They are asked after power on
		if (this.#inStandby) return

		const type = await this.#read('type')
		if (session !== this.#session) return
		if (this.#learnSize(type.answers[0]?.text)) await this.readRoutes()

		for (const topic of ['firmware', 'lock', 'streams', 'inputLinks', 'outputLinks']) {
			if (session !== this.#session) return
			await this.#read(topic)
		}
	}

	/** Read everything again after the switcher came out of standby. */
	#refresh() {
		this.#refreshing ??= this.#readEverything(this.#session).finally(() => (this.#refreshing = null))
	}

	/** Off, and not answering the route question either. */
	get #inStandby() {
		return this.state.power === false && !this.#routesAnswered
	}

	/** Returns true when the size turned out to be different. */
	#learnSize(model) {
		if (model && model !== this.state.model) {
			this.state.model = model
			this.emit('change', 'info')
		}
		if (!this.#autoSize) return false

		const size = sizeFromModel(this.state.model) ?? this.#sizeFromRoutes() ?? DEFAULT_SIZE
		if (size.inputs === this.state.size.inputs && size.outputs === this.state.size.outputs) return false
		this.state.size = size
		this.state.forget()
		this.#log('info', `This is a ${size.inputs}x${size.outputs} switcher (${this.state.model || 'unknown model'})`)
		this.emit('change', 'size')
		return true
	}

	/** For a model name without a size in it: a complete list of 4 or 8 outputs gives it away. */
	#sizeFromRoutes() {
		const count = this.state.routes.size
		const complete = Math.max(...this.state.routes.keys()) === count
		return complete && (count === 4 || count === 8) ? { inputs: count, outputs: count } : null
	}

	/** Routes every time, plus one of the things that change less often. */
	async #poll(session) {
		const started = Date.now()
		this.#turn += 1

		if (!this.#inStandby || this.#turn % 5 === 0) await this.readRoutes()
		if (session !== this.#session) return

		const topics = ['power', 'lock', 'streams', 'inputLinks', 'outputLinks'].filter((topic) => !this.#isSkipped(topic))
		// No answer to the route question may mean that somebody switched it to standby
		const topic = this.#routesAnswered ? topics[this.#turn % topics.length] : 'power'
		const { status } = await this.#read(topic)
		if (session !== this.#session) return
		if (this.#silentInRow >= MAX_SILENT) {
			this.#link.restart('stopped answering')
			return
		}
		this.#countSkips(topic, status)

		this.#pollLater(session, Math.max(100, this.#pollTime - (Date.now() - started)))
	}

	#pollLater(session, delay) {
		clearTimeout(this.#pollTimer)
		this.#pollTimer = setTimeout(() => void this.#poll(session), delay)
	}

	/** Stop asking questions this model does not know, so they never hold up a button press. */
	#countSkips(topic, status) {
		if (topic === 'power') return
		const misses = status === 'answered' ? 0 : (this.#skipped.get(topic) ?? 0) + (status === 'refused' ? 3 : 1)
		this.#skipped.set(topic, misses)
		if (this.#isSkipped(topic)) this.#log('info', `This switcher does not report "${topic}", leaving it out`)
	}

	#isSkipped(topic) {
		return (this.#skipped.get(topic) ?? 0) >= 3
	}

	// ---- The connection ----

	async #onOpen() {
		const session = ++this.#session
		this.#reader.clear()
		this.#silentInRow = 0
		this.#lastRaw.clear()
		this.#skipped.clear()
		this.#queue.open()
		this.emit('status', 'connecting', 'Connected, reading the switcher')

		if (!(await this.#findVoice(session))) return
		await this.#readEverything(session)
		if (session !== this.#session) return
		const { model, firmware } = this.state
		if (this.#inStandby) this.#log('info', 'Connected, the switcher is in standby')
		else this.#log('info', `Connected to ${model || 'an unknown model'}, firmware ${firmware || 'unknown'}`)
		this.emit('status', 'ok', '')
		this.#pollLater(session, this.#pollTime)
	}

	/**
	 * Get a first answer. The sheet says a command ends with "!", but some network ports only pass a
	 * command on after a line break, so that is tried in turn.
	 */
	async #findVoice(session) {
		for (let attempt = 0; attempt < 6; attempt++) {
			this.#lineEnd = attempt % 2 === 0 ? '' : '\r\n'
			for (const topic of ['routes', 'power']) {
				const { status } = topic === 'routes' ? await this.readRoutes() : await this.#read(topic)
				if (session !== this.#session) return false
				if (status === 'answered' || status === 'refused') return true
			}
			if (attempt === 1) {
				this.emit(
					'status',
					'silent',
					'Connected, but the switcher does not answer. Check the port (8000) and its power',
				)
			}
		}
		this.#link.restart('does not answer')
		return false
	}

	#onData(bytes) {
		const { events, text, reply } = this.#reader.push(bytes)
		if (reply) this.#link.write(reply)
		this.#silentInRow = 0
		if (!this.#queue.currentCommand && text.trim()) this.#log('debug', `Switcher says ${JSON.stringify(text)}`)

		this.#apply(events)
		this.#queue.receive(events, text)
	}

	#apply(events) {
		// "r preset 1!" lists what is stored in a preset, in the same words as the live routes
		const readingPreset = /^r\s*preset/i.test(this.#queue.currentCommand ?? '')
		const wasOff = this.state.power === false

		const changed = new Set()
		for (const event of events) {
			if (event.kind === 'route' && readingPreset) continue
			if (event.kind === 'starting') this.#queue.hold(START_UP_TIME)
			if (event.kind === 'ready') {
				this.#queue.release()
				this.#refresh()
			}
			const topic = this.state.apply(event)
			if (topic) changed.add(topic)
		}
		if (changed.has('power')) changed.add('routes')
		for (const topic of changed) this.emit('change', topic)

		if (wasOff && this.state.power) this.#refresh()
	}

	#onLost(reason) {
		this.#session += 1
		clearTimeout(this.#pollTimer)
		this.#queue.close()
		this.state.forget()
		this.emit('status', 'failed', `The switcher ${reason}. Trying again`)
		for (const topic of ['routes', 'links', 'streams', 'power', 'lock']) this.emit('change', topic)
	}

	// ---- Small helpers ----

	/** Send one command, write it in the debug log, and notice when the switcher has gone quiet. */
	async #ask(command, options = {}) {
		const session = this.#session
		const result = await this.#queue.add(command, options)
		if (session !== this.#session) return result

		// The same routine answer every two seconds would bury everything else in the log
		if (options.user || this.#lastRaw.get(command) !== result.raw) {
			this.#log('debug', `${command} => ${JSON.stringify(result.raw)} (${result.status}, ${result.ms} ms)`)
		}
		this.#lastRaw.set(command, result.raw)

		this.#silentInRow = result.status === 'silent' && !result.raw ? this.#silentInRow + 1 : 0
		return result
	}

	/** Send a command that has one clear answer. Asks a second time if nothing comes back. */
	async #tell(command, isAnswer) {
		let result = await this.#ask(command, { user: true, isAnswer })
		if (result.status === 'silent') {
			this.#log('warn', `No answer to "${command}", asking again`)
			result = await this.#ask(command, { user: true, isAnswer })
		}
		return this.#check(command, result)
	}

	/** Explain in the log why a command did not work. */
	#check(command, { status, code }) {
		if (status === 'refused') this.#log('warn', `The switcher refused "${command}": ${explainError(code)}`)
		if (status === 'silent') this.#log('warn', `The switcher did not confirm "${command}"`)
		if (status === 'dropped') this.#log('warn', `Not connected, "${command}" was not sent`)
		return status === 'answered'
	}

	async #routeOne(input, output) {
		const command = commands.route(input, output)
		const matches = (event) => event.kind === 'route' && event.input === input && [output, 0].includes(event.output)

		let result
		for (let attempt = 0; attempt < 2; attempt++) {
			result = await this.#ask(command, { user: true, isAnswer: matches })
			if (result.status !== 'silent') break

			// The command may have worked all the same, so look before sending it again
			this.#log('warn', `No answer to "${command}", asking the switcher again`)
			const isAnswer = (event) => event.kind === 'route' && event.output === output
			const check = await this.#ask(commands.readRoutes(output), { user: true, isAnswer })
			if (check.answers.some(matches)) return true
		}
		return this.#check(command, result)
	}

	async #routeEverywhere(input) {
		const command = commands.route(input, 0)
		const isAnswer = (event) => event.kind === 'route' && event.input === input
		const isComplete = (answers) => {
			const outputs = new Set(answers.map((event) => event.output))
			return outputs.has(0) || outputs.size >= this.state.size.outputs
		}

		for (let attempt = 0; attempt < 2; attempt++) {
			const result = await this.#ask(command, { user: true, isAnswer, isComplete })
			if (result.status === 'refused' || result.status === 'dropped') return this.#check(command, result)

			// The sheet does not say how the switcher answers this one, so always look at the result
			const check = await this.readRoutes({ user: true })
			const reported = new Map(check.answers.map((event) => [event.output, event.input]))
			if (this.#allOutputs().every((output) => reported.get(output) === input)) return true
			if (attempt === 0) this.#log('warn', `Not every output reports input ${input}, asking again`)
		}
		return this.#check(command, { status: 'silent' })
	}

	/** Keep the current routes of these outputs, for undo. */
	#remember(outputs) {
		const { routes } = this.state
		const known = outputs.filter((output) => routes.has(output))
		if (known.length === 0) return
		this.#undo.push(new Map(known.map((output) => [output, routes.get(output)])))
		if (this.#undo.length > UNDO_STEPS) this.#undo.shift()
	}

	#allOutputs() {
		return Array.from({ length: this.state.size.outputs }, (_, index) => index + 1)
	}

	#isInput(number) {
		return Number.isInteger(number) && number >= 1 && number <= this.state.size.inputs
	}

	#isOutput(number) {
		return Number.isInteger(number) && number >= 1 && number <= this.state.size.outputs
	}
}
