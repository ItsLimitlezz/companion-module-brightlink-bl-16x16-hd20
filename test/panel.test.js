import assert from 'node:assert/strict'
import { describe, test } from 'node:test'
import { Panel } from '../src/panel.js'

describe('two-press panel', () => {
	test('a source does nothing until an output is selected', () => {
		const panel = new Panel()
		assert.equal(panel.press(3), null)
		panel.select(5)
		assert.deepEqual(panel.press(3), { input: 3, output: 5 })
	})

	test('take mode: the source waits for take', () => {
		const panel = new Panel()
		panel.setTakeMode(true)
		panel.select(5)
		assert.equal(panel.press(3), null)
		assert.equal(panel.armed, 3)
		assert.deepEqual(panel.take(), { input: 3, output: 5 })
		assert.equal(panel.take(), null, 'only once')
	})

	test('take mode: pressing the same source again cancels it', () => {
		const panel = new Panel()
		panel.setTakeMode(true)
		panel.select(5)
		panel.press(3)
		panel.press(3)
		assert.equal(panel.armed, null)
	})

	test('take mode: another output or switching take mode off cancels a waiting source', () => {
		const panel = new Panel()
		panel.setTakeMode(true)
		panel.select(5)
		panel.press(3)
		panel.select(6)
		assert.equal(panel.take(), null)
		panel.press(3)
		panel.setTakeMode(false)
		assert.equal(panel.armed, null)
	})
})
