/**
 * Run the pretend switcher in a terminal:  yarn simulator [port]
 * Then type what a person at the switcher would do, for example "3 1" for input 3 to output 1.
 */
import { createInterface } from 'node:readline'
import { SimulatedSwitcher } from './switcher.js'

const switcher = new SimulatedSwitcher({ log: (line) => console.log(line) })
const port = await switcher.start(Number(process.argv[2] ?? 8001), '0.0.0.0')
console.log(`Pretend Brightlink 16x16 on port ${port}.`)
console.log('Type "3 1" (input 3 to output 1), "power on", "power off", "drop", "show" or "quit".')

createInterface({ input: process.stdin }).on('line', (line) => {
	const [first, second] = line.trim().split(/\s+/)
	if (first === 'power') switcher.pressPower(second === 'on')
	else if (first === 'drop') switcher.dropConnection()
	else if (first === 'show') console.log([...switcher.routes].map(([output, input]) => `${input}->${output}`).join(' '))
	else if (first === 'quit') process.exit()
	else if (Number(first) && Number(second)) switcher.pressRoute(Number(first), Number(second))
	else console.log('Did not understand that')
})
