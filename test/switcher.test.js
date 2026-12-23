import assert from 'node:assert/strict'
import { afterEach, describe, test } from 'node:test'
import { SimulatedSwitcher } from '../simulator/switcher.js'
import { Switcher } from '../src/switcher.js'

const TIMING = { retryDelays: [50], queue: { gap: 5, timeout: 800, quiet: 150 } }
const running = []

afterEach(async () => {
	for (const stop of running.splice(0).reverse()) await stop()
})

/** Wait until something is true, or fail with a clear message. */
async function until(check, what, limit = 20000) {
	const end = Date.now() + limit
	while (!check()) {
		if (Date.now() > end) assert.fail(`Waited too long for: ${what}`)
		await new Promise((resolve) => setTimeout(resolve, 5))
	}
}

/** Start a pretend switcher and connect the module's driver to it. */
async function setUp({ simulator: simulatorOptions, ...options } = {}) {
	const simulator = new SimulatedSwitcher({ delay: [1, 8], startUpTime: 200, ...simulatorOptions })
	const port = await simulator.start()
	running.push(() => simulator.stop())

	const log = []
	const driver = new Switcher({
		host: '127.0.0.1',
		port,
		pollTime: 100,
		timing: TIMING,
		log: (level, message) => log.push({ level, message }),
		...options,
	})
	const statuses = []
	driver.on('status', (status) => statuses.push(status))
	running.push(() => driver.stop())
	driver.start()

	const live = (output) => driver.state.routes.get(output)
	const warnings = () => log.filter(({ level }) => level === 'warn').map(({ message }) => message)
	const online = () => until(() => statuses.at(-1) === 'ok', 'the connection')
	return { simulator, driver, log, statuses, live, warnings, online, port }
}

describe('reading the switcher', () => {
	test('reads all routes, the model and the firmware', async () => {
		const { driver, simulator, online } = await setUp()
		simulator.pressRoute(7, 3)
		await online()
		assert.equal(driver.state.model, 'HDP-MXB1616')
		assert.equal(driver.state.firmware, 'V1.00.01')
		assert.deepEqual(driver.state.routes, simulator.routes)
		assert.deepEqual(driver.state.inputLinks, simulator.inputLinks)
		assert.deepEqual(driver.state.outputLinks, simulator.outputLinks)
		assert.deepEqual(driver.state.streams, simulator.streams)
		assert.equal(driver.state.power, true)
		assert.equal(driver.state.locked, false)
	})

	test('follows a change on the front panel', async () => {
		const { simulator, live, online } = await setUp()
		await online()
		simulator.pressRoute(12, 5)
		await until(() => live(5) === 12, 'the new route')
	})

	test('never sends a command before the last one is answered', async () => {
		// With the timing that is used in real life
		const { simulator, driver, online } = await setUp({ simulator: { delay: [5, 30] }, timing: {} })
		await online()
		await Promise.all([driver.route(1, [1, 2, 3, 4]), driver.route(2, [5]), driver.setLock(true)])
		assert.equal(simulator.overruns, 0)
	})

	for (const [name, options, size] of [
		['8x8 model', { model: 'HDP-MXB88DA', inputs: 8, outputs: 8 }, 8],
		['unknown model name with 8 outputs', { model: 'MATRIX 1', inputs: 8, outputs: 8 }, 8],
		['no answer to the model question', { unknown: ['r type'] }, 16],
	]) {
		test(`size: ${name}`, async () => {
			const { driver, online, simulator } = await setUp({ simulator: options })
			await online()
			assert.deepEqual(driver.state.size, { inputs: size, outputs: size })
			assert.deepEqual(driver.state.routes, simulator.routes)
		})
	}

	test('a size from the settings goes before the model name', async () => {
		const { driver, online } = await setUp({ size: { inputs: 8, outputs: 8 } })
		await online()
		assert.equal(driver.state.size.outputs, 8)
		assert.equal(driver.state.routes.size, 8)
	})

	for (const [name, options] of [
		['no line breaks at all', { lineBreak: '' }],
		['only LF', { lineBreak: '\n' }],
		['echo of every command', { echo: true }],
		['echo and no line breaks', { echo: true, lineBreak: '' }],
		['telnet control bytes', { telnet: true, echo: true }],
		['capitals', { upperCase: true }],
		['commands need a line break', { needsLineBreak: true }],
		['routes to all are confirmed one by one', { allReply: 'list' }],
	]) {
		test(`works with: ${name}`, async () => {
			const { simulator, driver, live, online } = await setUp({ simulator: options })
			await online()
			assert.equal(await driver.route(9, [16]), true)
			assert.equal(await driver.route(9, [1]), true)
			assert.equal(live(16), 9)
			assert.equal(live(1), 9)
			assert.equal(await driver.routeAll(4), true)
			assert.ok([...simulator.routes.values()].every((input) => input === 4))
			assert.deepEqual(driver.state.routes, simulator.routes)
		})
	}

	test('questions this model does not know are left out', async () => {
		const { simulator, online } = await setUp({ simulator: { unknown: ['r link', 'r hdmi'] } })
		await online()
		await until(() => simulator.received.filter((command) => command === 'r av out 0').length > 14, 'some polls')
		const asked = simulator.received.filter((command) => command.startsWith('r link in')).length
		await until(() => simulator.received.filter((command) => command === 'r av out 0').length > 24, 'more polls')
		assert.equal(simulator.received.filter((command) => command.startsWith('r link in')).length, asked)
	})

	test('what is stored in a preset is not taken for the live routes', async () => {
		const { driver, live, online } = await setUp()
		await online()
		await driver.preset('save', 1)
		await driver.route(5, [2])
		await driver.custom('r preset 1')
		assert.equal(live(2), 5)
	})
})

describe('changing routes', () => {
	test('one output, several outputs, all outputs', async () => {
		const { simulator, driver, live, online } = await setUp()
		await online()
		assert.equal(await driver.route(3, [2]), true)
		assert.equal(live(2), 3)
		assert.equal(await driver.route(6, [4, 5, 16]), true)
		assert.deepEqual([4, 5, 16].map(live), [6, 6, 6])
		assert.equal(await driver.routeAll(11), true)
		assert.deepEqual(driver.state.routes, simulator.routes)
		assert.equal(live(9), 11)
	})

	test('the command did not arrive: asks, sends it again and warns', async () => {
		const { simulator, driver, live, warnings, online } = await setUp({ pollTime: 60000 })
		await online()
		simulator.ignoreNext = 1
		assert.equal(await driver.route(8, [2]), true)
		assert.equal(simulator.routes.get(2), 8)
		assert.equal(live(2), 8)
		assert.match(warnings()[0], /No answer to "s in 8 av out 2!"/)
		assert.equal(simulator.received.filter((command) => command === 's in 8 av out 2').length, 2)
	})

	test('only the answer got lost: asks for the route and does not send it twice', async () => {
		const { simulator, driver, live, online } = await setUp({ pollTime: 60000 })
		await online()
		simulator.muteNext = 1
		assert.equal(await driver.route(8, [2]), true)
		assert.equal(live(2), 8)
		assert.equal(simulator.received.filter((command) => command === 's in 8 av out 2').length, 1)
	})

	test('the switcher does not take the route: the old one stays lit', async () => {
		const { simulator, driver, live, warnings, online } = await setUp({ pollTime: 60000 })
		await online()
		simulator.ignoreNext = 4
		assert.equal(await driver.route(8, [2]), false)
		assert.equal(live(2), 2)
		assert.match(warnings().at(-1), /did not confirm/)
	})

	test('ports that do not exist are not sent', async () => {
		const { simulator, driver, warnings, online } = await setUp()
		await online()
		assert.equal(await driver.route(17, [1]), false)
		assert.equal(await driver.route(NaN, [1]), false)
		assert.equal(await driver.route(1, [0, 17]), false)
		assert.equal(await driver.routeAll(0), false)
		assert.equal(warnings().length, 4)
		assert.ok(!simulator.received.some((command) => command.startsWith('s in')))
	})

	test('undo goes back step by step', async () => {
		const { driver, live, online } = await setUp()
		await online()
		await driver.route(3, [1])
		await driver.route(4, [1, 2])
		await driver.routeAll(5)
		assert.equal(await driver.undo(), true)
		assert.deepEqual([1, 2, 3].map(live), [4, 4, 3])
		assert.equal(await driver.undo(), true)
		assert.deepEqual([1, 2].map(live), [3, 2])
		assert.equal(await driver.undo(), true)
		assert.equal(live(1), 1)
		assert.equal(await driver.undo(), false)
	})

	test('stored presets, and undo after a recall', async () => {
		const { simulator, driver, live, online } = await setUp()
		await online()
		await driver.route(9, [1])
		assert.equal(await driver.preset('save', 3), true)
		await driver.routeAll(2)
		assert.equal(await driver.preset('recall', 3), true)
		assert.deepEqual([1, 2, 16].map(live), [9, 2, 16])
		assert.equal(await driver.undo(), true)
		assert.ok([...simulator.routes.values()].every((input) => input === 2))
		assert.equal(await driver.preset('clear', 3), true)
	})
})

describe('other commands', () => {
	test('outputs, lock, displays and custom commands', async () => {
		const { driver, online } = await setUp()
		await online()
		assert.equal(await driver.setStream(3, false), true)
		assert.equal(driver.state.streams.get(3), false)
		assert.equal(await driver.setStream(0, true), true)
		assert.equal(driver.state.streams.get(3), true)
		assert.equal(await driver.setLock(true), true)
		assert.equal(driver.state.locked, true)
		assert.equal(await driver.setDisplay(2, true), true)
		assert.equal(driver.state.power, true)
		assert.match(await driver.custom('r fw version'), /MCU BOOT[\s\S]*WEB GUI :V1\.00/)
		assert.equal(await driver.custom('s nonsense!'), 'E00')
	})

	test('displays: tries the second spelling when the first is unknown', async () => {
		const { simulator, driver, online } = await setUp({ simulator: { unknown: ['s cec hdmi'] } })
		await online()
		await driver.setDisplay(2, true)
		assert.ok(simulator.received.includes('s cec out 2 on'))
	})

	test('the test report holds the exact words of the switcher', async () => {
		const { driver, online } = await setUp()
		await online()
		const report = await driver.report()
		assert.equal(report.length, 9)
		assert.match(report[0], /^r type! => "HDP-MXB1616\\r\\n" \(answered, \d+ ms\)$/)
	})
})

describe('connection', () => {
	test('after a lost connection everything is read again', async () => {
		const { simulator, driver, live, statuses, online } = await setUp()
		await online()
		await driver.route(3, [1])

		simulator.dropConnection()
		await until(() => statuses.at(-1) === 'failed', 'the loss to be noticed')
		assert.equal(driver.state.routes.size, 0, 'nothing is shown as live while we cannot see it')
		simulator.pressRoute(10, 1)

		await until(() => statuses.at(-1) === 'ok', 'the new connection')
		assert.equal(live(1), 10)
	})

	test('a switcher that is not there yet', async () => {
		const { simulator, driver, statuses, port, online } = await setUp()
		await online()
		await simulator.stop()
		await until(() => statuses.at(-1) === 'failed', 'the loss to be noticed')
		assert.equal(await driver.route(1, [1]), false)

		const second = new SimulatedSwitcher({ delay: [1, 8] })
		await second.start(port)
		running.push(() => second.stop())
		second.pressRoute(6, 6)
		await until(() => statuses.at(-1) === 'ok', 'the new connection')
		assert.deepEqual(driver.state.routes, second.routes)
	})

	test('waits for its turn when another program is connected', async () => {
		const { simulator, statuses, port, online } = await setUp()
		await online()
		const second = new Switcher({ host: '127.0.0.1', port, pollTime: 100, timing: TIMING })
		const secondStatuses = []
		second.on('status', (status) => secondStatuses.push(status))
		running.push(() => second.stop())
		second.start()
		await until(() => secondStatuses.includes('failed'), 'the refusal')
		assert.equal(statuses.at(-1), 'ok', 'the first one is not disturbed')

		running[1]() // stop the first one
		await until(() => secondStatuses.at(-1) === 'ok', 'the second one to get in')
		assert.ok(simulator.connected)
	})

	test('a switcher that stops talking is noticed, and picked up again', async () => {
		const { simulator, statuses, online } = await setUp()
		await online()
		simulator.ignoreNext = Infinity
		await until(() => statuses.at(-1) !== 'ok', 'the silence to be noticed')
		simulator.ignoreNext = 0
		await until(() => statuses.at(-1) === 'ok', 'the new connection')
	})

	test('something that never answers gives a clear status', async () => {
		const { statuses } = await setUp({ simulator: { power: false, unknown: [] } }).then((setup) => {
			setup.simulator.ignoreNext = Infinity
			return setup
		})
		await until(() => statuses.includes('silent') || statuses.includes('failed'), 'the warning')
	})
})

describe('standby', () => {
	test('nothing is live in standby, and power on brings the routes back', async () => {
		const { simulator, driver, live, online } = await setUp()
		await online()
		await driver.route(3, [1])
		assert.equal(await driver.setPower(false), true)
		assert.equal(driver.state.power, false)
		assert.equal(live(1), undefined)

		assert.equal(await driver.setPower(true), true)
		await until(() => driver.state.routes.size === 16, 'the routes')
		assert.equal(live(1), 3)
		assert.deepEqual(driver.state.routes, simulator.routes)
	})

	test('a button press during start up waits for the switcher', async () => {
		const { driver, live, online } = await setUp()
		await online()
		await driver.setPower(false)
		const on = driver.setPower(true)
		const route = driver.route(14, [2])
		assert.equal(await on, true)
		assert.equal(await route, true)
		await until(() => live(2) === 14, 'the route')
	})

	test('power switched at the front panel', async () => {
		const { simulator, driver, live, statuses, online } = await setUp()
		await online()
		simulator.pressPower(false)
		await until(() => driver.state.power === false, 'standby')
		assert.equal(live(1), undefined)
		simulator.pressPower(true)
		await until(() => driver.state.power === true && live(1) === 1, 'the routes')
		assert.equal(statuses.at(-1), 'ok')
	})
})
