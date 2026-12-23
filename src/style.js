import { combineRgb } from '@companion-module/base'

const white = combineRgb(255, 255, 255)
const black = combineRgb(0, 0, 0)

/**
 * Button colours. A Stream Deck key is small and often seen from an angle, so a lit button is
 * bright with black text and an unlit one is dark with white text.
 */
export const STYLE = {
	output: { bgcolor: combineRgb(0, 38, 77), color: white },
	source: { bgcolor: combineRgb(38, 38, 38), color: white },
	control: { bgcolor: black, color: white },
	stored: { bgcolor: combineRgb(64, 0, 96), color: white },
	save: { bgcolor: combineRgb(96, 40, 0), color: white },

	selected: { bgcolor: combineRgb(255, 176, 0), color: black },
	live: { bgcolor: combineRgb(0, 210, 60), color: black },
	armed: { bgcolor: combineRgb(255, 240, 0), color: black },
	on: { bgcolor: combineRgb(0, 210, 60), color: black },
	off: { bgcolor: combineRgb(200, 0, 0), color: white },
}
