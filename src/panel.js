/**
 * The two-press way of working of a router panel: first pick an output, then a source.
 * With take mode on, the source is only prepared and "take" sends it.
 */
export class Panel {
	/** @type {number | null} the output that the source buttons work on */
	selected = null
	/** @type {number | null} the input that waits for "take" */
	armed = null
	takeMode = false

	select(output) {
		// A prepared source belongs to the output it was picked for
		if (output !== this.selected) this.armed = null
		this.selected = output
	}

	/** A source button was pressed. Returns the route to make now, or null. */
	press(input) {
		if (this.selected === null) return null
		if (this.takeMode) {
			this.armed = this.armed === input ? null : input
			return null
		}
		return { input, output: this.selected }
	}

	/** Returns the prepared route, or null if there is none. */
	take() {
		if (this.selected === null || this.armed === null) return null
		const route = { input: this.armed, output: this.selected }
		this.armed = null
		return route
	}

	setTakeMode(on) {
		this.takeMode = on
		if (!on) this.armed = null
	}
}
