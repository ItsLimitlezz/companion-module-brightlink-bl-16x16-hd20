import { EventEmitter } from 'node:events'
import { connect } from 'node:net'

const RETRY_DELAYS = [1000, 2000, 3000, 5000]

const REASONS = {
	ECONNREFUSED: 'refused the connection. Check the port, and close other programs that are connected to it',
	ECONNRESET: 'closed the connection',
	EPIPE: 'closed the connection',
	EHOSTUNREACH: 'cannot be reached. Check the IP address and the network cable',
	ENETUNREACH: 'cannot be reached. Check the network of this computer',
	EHOSTDOWN: 'cannot be reached. Check the IP address and the network cable',
	ETIMEDOUT: 'does not answer. Check the IP address and the network cable',
	ENOTFOUND: 'was not found under this name. Use its IP address',
}

/**
 * A TCP connection that comes back by itself.
 *
 * Events: `connecting`, `open`, `data` (Buffer) and `lost` (reason). After `lost` it tries again on its own.
 */
export class Link extends EventEmitter {
	#host
	#port
	#connectTimeout
	#retryDelays
	#socket = null
	#timer = null
	#failures = 0

	constructor({ host, port, connectTimeout = 5000, retryDelays = RETRY_DELAYS }) {
		super()
		this.#host = host
		this.#port = port
		this.#connectTimeout = connectTimeout
		this.#retryDelays = retryDelays
	}

	start() {
		this.stop()
		this.#connect()
	}

	stop() {
		clearTimeout(this.#timer)
		const socket = this.#socket
		this.#socket = null
		socket?.destroy()
	}

	/** Hang up and connect again, for example when the switcher stopped answering. */
	restart(reason) {
		if (this.#socket) this.#lost(this.#socket, reason)
	}

	write(data) {
		this.#socket?.write(data)
	}

	#connect() {
		this.emit('connecting')

		const socket = connect({ host: this.#host, port: this.#port, noDelay: true, keepAlive: true })
		this.#socket = socket
		this.#timer = setTimeout(() => this.#lost(socket, REASONS.ETIMEDOUT), this.#connectTimeout)

		socket.on('connect', () => {
			if (socket !== this.#socket) return
			clearTimeout(this.#timer)
			this.emit('open')
		})
		socket.on('data', (bytes) => {
			if (socket !== this.#socket) return
			// Only a switcher that talks counts as a success. Some accept a second program and then hang up
			this.#failures = 0
			this.emit('data', bytes)
		})
		socket.on('error', (error) => this.#lost(socket, REASONS[error.code] ?? `gave a network error (${error.message})`))
		socket.on('close', () => this.#lost(socket, REASONS.ECONNRESET))
	}

	#lost(socket, reason) {
		if (socket !== this.#socket) return // Already handled, or stopped on purpose
		this.stop()

		const delay = this.#retryDelays[Math.min(this.#failures, this.#retryDelays.length - 1)]
		this.#failures += 1
		this.#timer = setTimeout(() => this.#connect(), delay)
		this.emit('lost', reason)
	}
}
