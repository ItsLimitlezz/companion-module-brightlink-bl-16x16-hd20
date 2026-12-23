import assert from 'node:assert/strict'
import { describe, test } from 'node:test'
import { commands, looksLikeModel, readLine, ReplyReader, sizeFromModel } from '../src/protocol.js'

/** Feed text in the given pieces and collect all events. */
function read(...pieces) {
	const reader = new ReplyReader()
	return pieces.flatMap((piece) => reader.push(Buffer.from(piece, 'latin1')).events)
}

describe('commands match the sheet', () => {
	test('examples from the sheet', () => {
		assert.equal(commands.route(1, 2), 's in 1 av out 2!')
		assert.equal(commands.readRoutes(), 'r av out 0!')
		assert.equal(commands.readType(), 'r type!')
		assert.equal(commands.readFirmware(), 'r fw version!')
		assert.equal(commands.power(true), 's power 1!')
		assert.equal(commands.lock(true), 's lock 1!')
		assert.equal(commands.preset('recall', 1), 's recall preset 1!')
		assert.equal(commands.stream(1, true), 's hdmi 1 stream 1!')
		assert.equal(commands.display(1, false), 's cec hdmi out 1 off!')
		assert.equal(commands.readInputLinks(), 'r link in 0!')
	})
})

describe('single replies', () => {
	const cases = {
		'input 1 -> output 2': { kind: 'route', input: 1, output: 2 },
		'INPUT 16 -> OUTPUT 16': { kind: 'route', input: 16, output: 16 },
		'  Input  3->Output   4  ': { kind: 'route', input: 3, output: 4 },
		'hdmi input 5 --> hdmi output 6': { kind: 'route', input: 5, output: 6 },
		'input 7 -> all outputs': { kind: 'route', input: 7, output: 0 },
		'input 7 -> output all': { kind: 'route', input: 7, output: 0 },
		'input 7 -> output 0': { kind: 'route', input: 7, output: 0 },
		'hdmi input 1: connect': { kind: 'inputLink', input: 1, connected: true },
		'hdmi input 12: disconnect': { kind: 'inputLink', input: 12, connected: false },
		'hdmi output 1: Connected': { kind: 'outputLink', output: 1, connected: true },
		'hdmi output 9 : not connected': { kind: 'outputLink', output: 9, connected: false },
		'Enable hdmi output 1 stream': { kind: 'stream', output: 1, on: true },
		'Disable hdmi  all outputs stream': { kind: 'stream', output: 0, on: false },
		'hdmi output 4 stream: off': { kind: 'stream', output: 4, on: false },
		'power on': { kind: 'power', on: true },
		'Power: OFF': { kind: 'power', on: false },
		'POWER 0': { kind: 'power', on: false },
		'panel button lock on': { kind: 'lock', locked: true },
		'panel button lock off': { kind: 'lock', locked: false },
		'save to preset 1': { kind: 'preset', action: 'save', preset: 1 },
		'recall from preset 8': { kind: 'preset', action: 'recall', preset: 8 },
		'clear preset 3': { kind: 'preset', action: 'clear', preset: 3 },
		'MCU APP :V1.00.01': { kind: 'firmware', part: 'mcu app', version: 'V1.00.01' },
		'FW version 1.02.03': { kind: 'firmware', part: 'fw version', version: '1.02.03' },
		'System Initializing...': { kind: 'starting' },
		'Initialization Finished!': { kind: 'ready' },
		E00: { kind: 'error', code: 'E00' },
		e01: { kind: 'error', code: 'E01' },
		'HDP-MXB1616': { kind: 'text', text: 'HDP-MXB1616' },
	}
	for (const [line, expected] of Object.entries(cases)) {
		test(line, () => assert.deepEqual(readLine(line), [expected]))
	}

	test('a display that switches on is not the switcher itself', () => {
		assert.deepEqual(readLine('hdmi output 1 power on'), [{ kind: 'display', output: 1, on: true }])
		assert.deepEqual(readLine('hdmi all outputs power off'), [{ kind: 'display', output: 0, on: false }])
		assert.equal(readLine('input 1 power off')[0].kind, 'text')
	})

	test('EDID data is not an error code', () => {
		assert.equal(readLine('EDID : 00 FF FF FF FF FF FF 00 E0 0E 60')[0].kind, 'text')
	})
})

describe('awkward connections', () => {
	const list = [1, 2, 3].map((n) => ({ kind: 'route', input: n, output: n + 9 }))
	const text = 'input 1 -> output 10\r\ninput 2 -> output 11\r\ninput 3 -> output 12\r\n'

	test('several replies in one packet', () => assert.deepEqual(read(text), list))
	test('only CR, or only LF', () => {
		assert.deepEqual(read(text.replaceAll('\r\n', '\r')), list)
		assert.deepEqual(read(text.replaceAll('\r\n', '\n')), list)
	})
	test('cut at every possible point', () => {
		for (let cut = 1; cut < text.length; cut++) assert.deepEqual(read(text.slice(0, cut), text.slice(cut)), list)
		assert.deepEqual(read(...text), list)
	})
	test('no line breaks at all', () => {
		assert.deepEqual(readLine(text.replaceAll('\r\n', '')), list)
	})

	test('a half number is not reported', () => {
		const reader = new ReplyReader()
		assert.deepEqual(reader.push(Buffer.from('input 3 -> output 1')).events, [])
		assert.deepEqual(reader.push(Buffer.from('6\r\n')).events, [{ kind: 'route', input: 3, output: 16 }])
	})

	test('echoed commands are ignored', () => {
		assert.deepEqual(read('s in 3 av out 4!\r\ninput 3 -> output 4\r\n'), [{ kind: 'route', input: 3, output: 4 }])
		assert.deepEqual(read('s power 1!power on\r\n'), [{ kind: 'power', on: true }])
		assert.deepEqual(read('> s save preset 1!\r\n'), [])
		assert.deepEqual(read('r preset 1!\r\n'), [])
	})

	test('telnet control bytes are taken out and politely refused', () => {
		const reader = new ReplyReader()
		// IAC WILL ECHO, IAC DO TERMINAL-TYPE, in the middle of a reply and cut in two
		const first = reader.push(Buffer.from([...Buffer.from('power'), 255, 251, 1, 255]))
		const second = reader.push(Buffer.from([253, 24, ...Buffer.from(' on\r\0\n')]))
		assert.deepEqual([...first.events, ...second.events], [{ kind: 'power', on: true }])
		assert.deepEqual(first.reply, Buffer.from([255, 254, 1]))
		assert.deepEqual(second.reply, Buffer.from([255, 252, 24]))
	})
	test('a telnet block is skipped', () => {
		const block = [255, 250, 24, 1, 2, 3, 255, 240]
		assert.deepEqual(read(Buffer.from([...block, ...Buffer.from('power on\r\n')]).toString('latin1')), [
			{ kind: 'power', on: true },
		])
	})
	test('noise does not build up', () => {
		const reader = new ReplyReader()
		for (let i = 0; i < 1000; i++) reader.push(Buffer.from('x'.repeat(100)))
		assert.ok(reader.unfinished.length <= 8192)
	})
})

describe('size from the model name', () => {
	const cases = {
		'HDP-MXB1616': [16, 16],
		'HDP-MXB88DA': [8, 8],
		'HDP-MXB44P': [4, 4],
		'BL-16X16-HD20-CEC': [16, 16],
		'BL-8X8-HD20': [8, 8],
		'16 x 16 matrix': [16, 16],
	}
	for (const [model, [inputs, outputs]] of Object.entries(cases)) {
		test(model, () => {
			assert.ok(looksLikeModel(model))
			assert.deepEqual(sizeFromModel(model), { inputs, outputs })
		})
	}
	test('unknown names give no size', () => {
		assert.equal(sizeFromModel('MATRIX'), null)
		assert.equal(sizeFromModel(''), null)
	})
})
