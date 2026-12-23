import assert from 'node:assert/strict'
import { describe, test } from 'node:test'
import { Names, readWebNames } from '../src/names.js'

describe('names', () => {
	test('one per line, empty lines keep the standard name', () => {
		const names = new Names('Camera 1\r\n\n  Laptop ', '')
		assert.equal(names.input(1), 'Camera 1')
		assert.equal(names.input(2), 'Input 2')
		assert.equal(names.input(3), 'Laptop')
		assert.equal(names.output(1), 'Output 1')
	})
	test('semicolons work for the single-line box of Companion 4.0', () => {
		const names = new Names(undefined, 'LED wall; Stream;;Monitor')
		assert.deepEqual(
			[1, 2, 3, 4].map((n) => names.output(n)),
			['LED wall', 'Stream', 'Output 3', 'Monitor'],
		)
	})
	test('typed names go before names from the web page', () => {
		const names = new Names('Camera 1', '')
		assert.equal(names.useWebNames({ inputs: ['PC', 'Mac'], outputs: [], presets: ['Show'] }), true)
		assert.equal(names.input(1), 'Camera 1')
		assert.equal(names.input(2), 'Mac')
		assert.equal(names.preset(1), 'Show')
		assert.equal(names.useWebNames({ inputs: ['PC', 'Mac'], outputs: [], presets: ['Show'] }), false)
	})
})

describe('names from the web page', () => {
	const answer =
		(text, ok = true) =>
		async () => ({ ok, text: async () => text })

	test('reads the sheet example, which is not valid JSON', async () => {
		// Copied from the sheet, with its stray quotes and spaces
		const text = `{"comhead":"get video status",
"power":1,"
"allinputname":["input1","input2"]," alloutputname ":["output1","output2","All outputs"],
allsource":[1,2],
"allname":["setting 1","setting 2"]}`
		assert.deepEqual(await readWebNames('switcher', { fetch: answer(text) }), {
			inputs: ['input1', 'input2'],
			outputs: ['output1', 'output2', 'All outputs'],
			presets: ['setting 1', 'setting 2'],
		})
	})
	test('fails quietly', async () => {
		assert.equal(await readWebNames('switcher', { fetch: answer('<html>Not found</html>', false) }), null)
		assert.equal(await readWebNames('switcher', { fetch: answer('<html>Login</html>') }), null)
		const broken = async () => {
			throw new Error('refused')
		}
		assert.equal(await readWebNames('switcher', { fetch: broken }), null)
	})
})
