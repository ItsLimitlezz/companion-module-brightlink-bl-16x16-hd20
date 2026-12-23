/**
 * Sends commands to the switcher one at a time.
 *
 * These switchers have slow controllers, so the next command only leaves after the last one was
 * answered (or a short timeout passed), plus a small gap. Commands from the user always go before
 * the regular reading of the switcher's state.
 *
 * `add()` never throws. It returns a promise for `{ status, answers, raw, code, ms }`, where status is
 * - `answered`: the expected reply came
 * - `refused`: the switcher answered with an error code
 * - `silent`: no useful reply before the timeout
 * - `dropped`: the connection closed before the command could be sent or answered
 */
export class CommandQueue {
	#send
	#reader
	#onEvents
	#gap
	#timeout
	#quiet
	#user = []
	#routine = []
	#current = null
	#open = false
	#readyAt = 0
	#timer = null

	/**
	 * @param {(command: string) => void} options.send writes a command to the switcher
	 * @param {import('./protocol.js').ReplyReader} options.reader holds the reply that is still coming in
	 * @param {(events: object[]) => void} [options.onEvents] gets a last line that came without a line break
	 * @param {number} options.gap pause between two commands, in ms
	 * @param {number} options.timeout how long to wait for a reply, in ms
	 * @param {number} options.quiet a reply counts as finished after this much silence, in ms
	 */
	constructor({ send, reader, onEvents = () => {}, gap = 60, timeout = 1000, quiet = 250 }) {
		this.#send = send
		this.#reader = reader
		this.#onEvents = onEvents
		this.#gap = gap
		this.#timeout = timeout
		this.#quiet = quiet
	}

	/** The command that is waiting for its reply, if any */
	get currentCommand() {
		return this.#current?.command
	}

	/**
	 * @param {string} command
	 * @param {boolean} [options.user] true for a button press, false for routine reading
	 * @param {(event: object) => boolean} [options.isAnswer] is this event part of the reply?
	 * @param {(answers: object[]) => boolean} [options.isComplete] have we got the whole reply?
	 */
	add(command, { user = false, isAnswer = () => true, isComplete = (answers) => answers.length > 0, timeout } = {}) {
		if (!this.#open) return Promise.resolve({ status: 'dropped', answers: [], raw: '', ms: 0 })

		// No point in asking the same routine question twice
		const waiting = !user && this.#routine.find((job) => job.command === command)
		if (waiting) return waiting.promise

		const job = { command, isAnswer, isComplete, timeout: timeout ?? this.#timeout, answers: [], raw: '' }
		job.promise = new Promise((resolve) => (job.resolve = resolve))
		if (user) this.#user.push(job)
		else this.#routine.push(job)
		this.#next()
		return job.promise
	}

	/** Start sending. Called when the connection opens. */
	open() {
		this.#open = true
		this.#readyAt = 0
		this.#next()
	}

	/** Stop and drop everything. An old button press must not fire after a reconnect. */
	close() {
		this.#open = false
		clearTimeout(this.#timer)
		if (this.#current) this.#finish('dropped')
		for (const job of [...this.#user.splice(0), ...this.#routine.splice(0)]) {
			job.resolve({ status: 'dropped', answers: [], raw: '', ms: 0 })
		}
	}

	/** Wait before the next command, for example while the switcher starts up. */
	hold(ms) {
		this.#readyAt = Date.now() + ms
	}

	/** End a `hold()` early. */
	release() {
		this.#readyAt = 0
		this.#next()
	}

	/** Tell the queue what came in from the switcher. */
	receive(events, text) {
		const job = this.#current
		if (!job) return
		job.raw += text

		for (const event of events) {
			if (event.kind === 'error') {
				job.code = event.code
				this.#finish('refused')
				return
			}
			if (!job.isAnswer(event)) continue
			job.answers.push(event)
			// A slow list is still an answer, so give the rest of it time
			this.#startTimeout(job)
		}
		if (job.isComplete(job.answers)) {
			this.#finish('answered')
			return
		}

		// More may follow. A silence ends the reply when no line break does.
		clearTimeout(job.quietTimer)
		job.quietTimer = setTimeout(() => this.#afterSilence(job), this.#quiet)
	}

	#afterSilence(job) {
		if (job !== this.#current) return

		// The last line may have come without a line break. Only trust it if it is exactly what we asked for:
		// "input 3 -> output 1" could also be the first half of "input 3 -> output 16".
		const events = this.#reader.peek()
		const error = events.find((event) => event.kind === 'error')
		const answers = [...job.answers, ...events.filter(job.isAnswer)]
		if (error || job.isComplete(answers)) {
			this.#reader.clear()
			this.#onEvents(events)
			job.answers = answers
			job.code = error?.code
			this.#finish(error ? 'refused' : 'answered')
		} else if (job.answers.length > 0 && !this.#reader.unfinished) {
			// A shorter list than expected, for example from a smaller model
			this.#finish('answered')
		}
	}

	#next() {
		if (this.#current || !this.#open) return
		if (this.#user.length === 0 && this.#routine.length === 0) return

		clearTimeout(this.#timer)
		const wait = this.#readyAt - Date.now()
		if (wait > 0) {
			this.#timer = setTimeout(() => this.#next(), wait)
			return
		}

		const job = this.#user.shift() ?? this.#routine.shift()
		this.#current = job
		job.sentAt = Date.now()
		this.#startTimeout(job)
		this.#send(job.command)
	}

	#startTimeout(job) {
		clearTimeout(job.timer)
		job.timer = setTimeout(() => {
			// A line that never got its end must not be glued to the next reply
			this.#reader.clear()
			this.#finish(job.answers.length > 0 ? 'answered' : 'silent')
		}, job.timeout)
	}

	#finish(status) {
		const job = this.#current
		this.#current = null
		clearTimeout(job.timer)
		clearTimeout(job.quietTimer)
		this.#readyAt = Math.max(this.#readyAt, Date.now() + this.#gap)
		job.resolve({ status, answers: job.answers, raw: job.raw, code: job.code, ms: Date.now() - job.sentAt })
		this.#next()
	}
}
