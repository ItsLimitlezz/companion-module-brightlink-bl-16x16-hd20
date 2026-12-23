# Brightlink HDMI matrix module for Bitfocus Companion

Control a Brightlink BL-16X16-HD20 HDMI matrix switcher from a Stream Deck, with [Bitfocus Companion](https://bitfocus.io/companion).

![A page of ready-made buttons in Companion](docs/buttons.png)

- **Send any input to any output.** Use one press per route, or work like a router panel: press an output, then a source.
- **Buttons show the live route.** They follow what the switcher reports, also after a change on the front panel, a lost connection or a restart.
- **Ready-made buttons** for all of this, plus undo, one input to all outputs, the presets stored in the switcher, outputs on and off, power and front panel lock.
- **Your own names** for inputs and outputs, on the buttons and as variables.

> **Tested with a simulator, not with a real switcher.** The simulator follows Brightlink's own command sheet (V1.00.01). If your switcher answers differently, please send us the log. The [setup guide](companion/HELP.md) explains how.

## Install

Works with Companion 4.0 up to and including 5.1. Tested in 4.0.0, 4.3.4 and 5.1.5.

1. Download `brightlink-bl-16x16-hd20-1.0.0.tgz` from the [releases page](../../releases/latest). Don't unpack it.
2. On the computer that runs Companion, open Companion, go to **Modules** and click **Import module package**. Pick the file.
3. Go to **Connections**, search for "brightlink" and add **Brightlink: BL-16X16-HD20; BL-8X8-HD20**. The list also has a BL-8X8-HDBT-HD20 module, which is for another switcher.
4. Type the IP address of the switcher and press **Save**. The connection gets a green tick.

The [setup guide](companion/HELP.md) shows which buttons to use, a 5-minute test, and what to do when something is wrong. You can also open it in Companion: click the three dots next to the connection, then **Help**.

## For developers

You need Node.js 22 or later.

```sh
corepack yarn install
corepack yarn test        # all tests, some of them against the simulator
corepack yarn package     # builds the .tgz
corepack yarn simulator   # a pretend switcher on port 8001. Type "3 1" for input 3 to output 1
```

| Folder or file                       | What it does                                                                |
| ------------------------------------ | --------------------------------------------------------------------------- |
| `src/protocol.js`                    | The switcher's commands and replies                                         |
| `src/queue.js`, `src/link.js`        | One command at a time, over a connection that comes back by itself          |
| `src/switcher.js`                    | Reads the state of the switcher and carries out commands                    |
| `src/main.js` and the rest of `src/` | Settings, actions, feedbacks, variables and ready-made buttons in Companion |
| `simulator/`                         | The pretend switcher                                                        |

## About

Built by [CineTech Digital](mailto:info@cinetech.digital) with [Claude Code](https://claude.com/claude-code). This is not an official Brightlink product. [MIT license](LICENSE).
