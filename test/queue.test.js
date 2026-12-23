import assert from 'node:assert/strict'
import { afterEach, beforeEach, describe, test } from 'node:test'
import { ReplyReader } from '../src/protocol.js'
import { CommandQueue } from '../src/queue.js'

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
const isRoute = (event) => event.kind === 'route'

describe('command queue', () => {
	let sent, late, reader, queue

	beforeEach(() => {
		sent = []
		late = []
		reader = new ReplyReader()
		queue = new CommandQueue({
			send: (command) => sent.push({ command, at: Date.now() }),
			reader,
			onEvents: (events) => late.push(...events),
			gap: 30,
			timeout: 400,
			quiet: 80,
		})
		queue.open()
	})
	afterEach(() => queue.close())

	const commands = () => sent.map(({ command }) => command)
	const reply = (text) => {
		const { events, text: raw } = reader.push(Buffer.from(text))
		queue.receive(events, raw)
	}

	test('sends one command at a time, with a gap', async () => {
		const first = queue.add('r power!')
		const second = queue.add('r lock!')
		assert.deepEqual(commands(), ['r power!'])

		reply('power on\r\n')
		assert.equal((await first).status, 'answered')
		assert.deepEqual(commands(), ['r power!'], 'the next one waits for the gap')
		const answeredAt = Date.now()

		await sleep(60)
		assert.deepEqual(commands(), ['r power!', 'r lock!'])
		assert.ok(sent[1].at - answeredAt >= 28)
		reply('panel button lock off\r\n')
		assert.equal((await second).status, 'answered')
	})

	test('a button press goes before routine reading', async () => {
		void queue.add('r power!')
		void queue.add('r lock!')
		void queue.add('r av out 0!')
		const press = queue.add('s in 1 av out 2!', { user: true })
		reply('power on\r\n')
		await sleep(60)
		assert.deepEqual(commands(), ['r power!', 's in 1 av out 2!'])
		reply('input 1 -> output 2\r\n')
		assert.equal((await press).status, 'answered')
	})

	test('the same routine question is not queued twice', () => {
		void queue.add('r power!')
		assert.equal(queue.add('r lock!'), queue.add('r lock!'))
		assert.notEqual(queue.add('s lock 1!', { user: true }), queue.add('s lock 1!', { user: true }))
	})

	test('waits for the whole list', async () => {
		const list = queue.add('r av out 0!', { isAnswer: isRoute, isComplete: (answers) => answers.length === 3 })
		reply('input 1 -> output 1\r\ninput 2 -> out')
		await sleep(20)
		reply('put 2\r\ninput 3 -> output 3\r\n')
		assert.equal((await list).answers.length, 3)
	})

	test('a shorter list ends after a silence', async () => {
		const list = queue.add('r av out 0!', { isAnswer: isRoute, isComplete: (answers) => answers.length === 16 })
		reply('input 1 -> output 1\r\ninput 2 -> output 2\r\n')
		const { status, answers, ms } = await list
		assert.equal(status, 'answered')
		assert.equal(answers.length, 2)
		assert.ok(ms < 300)
	})

	test('no answer: gives up after the timeout and goes on', async () => {
		const first = queue.add('r power!')
		const second = queue.add('r lock!')
		assert.equal((await first).status, 'silent')
		await sleep(60)
		reply('panel button lock on\r\n')
		assert.equal((await second).status, 'answered')
	})

	test('an error code ends the wait', async () => {
		const result = queue.add('s in 99 av out 1!', { user: true, isAnswer: isRoute })
		reply('E01\r\n')
		assert.deepEqual((({ status, code }) => ({ status, code }))(await result), { status: 'refused', code: 'E01' })
	})

	test('an answer without a line break is accepted when it is exactly the expected one', async () => {
		const wanted = (event) => isRoute(event) && event.input === 3 && event.output === 1
		const result = queue.add('s in 3 av out 1!', { user: true, isAnswer: wanted })
		reply('input 3 -> output 1')
		assert.equal((await result).status, 'answered')
		assert.deepEqual(late, [{ kind: 'route', input: 3, output: 1 }])
	})

	test('half of a longer number is never taken for the answer', async () => {
		const wanted = (event) => isRoute(event) && event.output === 16
		const result = queue.add('s in 3 av out 16!', { user: true, isAnswer: wanted })
		reply('input 3 -> output 1')
		await sleep(150)
		assert.deepEqual(late, [])
		reply('6\r\n')
		assert.equal((await result).status, 'answered')
	})

	test('a reply that never got its end is not glued to the next one', async () => {
		void queue.add('r av out 0!', { isAnswer: isRoute, isComplete: () => false })
		reply('input 3 -> output 1')
		await sleep(450)
		reply('5 something else\r\n')
		assert.deepEqual(late, [])
		assert.equal(reader.unfinished, '')
	})

	test('closing drops everything, so an old press cannot fire later', async () => {
		const first = queue.add('s in 1 av out 1!', { user: true })
		const second = queue.add('s in 2 av out 1!', { user: true })
		queue.close()
		assert.equal((await first).status, 'dropped')
		assert.equal((await second).status, 'dropped')
		assert.equal((await queue.add('r power!')).status, 'dropped')

		queue.open()
		await sleep(50)
		assert.deepEqual(commands(), ['s in 1 av out 1!'])
	})

	test('hold and release', async () => {
		queue.hold(1000)
		void queue.add('r power!')
		await sleep(60)
		assert.deepEqual(commands(), [])
		queue.release()
		assert.deepEqual(commands(), ['r power!'])
	})
})
