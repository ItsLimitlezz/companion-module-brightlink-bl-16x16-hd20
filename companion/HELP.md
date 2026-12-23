# Brightlink HDMI matrix switcher

Send any HDMI input to any output. The buttons show what the switcher itself reports, so they stay right when somebody uses the front panel or when the connection drops.

- **Switcher:** made for the BL-16X16-HD20 (16x16), over the network. The BL-8X8-HD20 (8x8) uses the same commands, so it should work too
- **Companion:** 4.0 up to and including 5.1

## Set it up in three steps

1. **Connect.** Type the IP address of the switcher and press **Save**. Leave the port at 8000. After a second or two the connection gets a green tick.
2. **Name your ports** (optional). Type your input names and output names, one per line. The first line is number 1. In Companion 4.0 the box has only one line, so put `;` between the names.
3. **Add buttons.** Go to **Buttons**, open the **Presets** tab and click this connection. Drag the buttons you want onto your page.

## Which buttons to use

**One press, one route.** Open _7. Direct routes to output 01_ (or another output). "Camera 1 to LED wall" does exactly that, and is green while that route is live.

**Two presses, for many ports.** Use _1. Destination buttons_ and _2. Source buttons_. Press an output (it turns orange) and the source that is on it lights up green. Press another source to switch.

There are also ready-made buttons for undo, one input to all outputs, the 8 presets stored in the switcher, power, front panel lock, and switching single outputs off and on.

**Take mode** is a setting for people who want to be sure. A source button then turns yellow and waits until you press **TAKE**.

## Check that it works (5 minutes)

1. Open _7. Direct routes to output 01_ and drag two buttons onto your page. Pick two inputs that have a picture.
2. Press one, then the other. The picture on output 1 changes each time, and only the button of the live input is green.
3. Change output 1 on the front panel of the switcher. The green light follows within about 2 seconds.
4. Go to **Connections** and switch this connection off. The buttons show `$NA`, which is how Companion says that a connection is off. Switch it on again: the button of the live input is green again.
5. If you like, pull the network cable of the switcher. The green light goes out and the route shows a dash. Both come back by themselves after you plug the cable in again.

## If something is wrong

| You see                                            | Try this                                                                                  |
| -------------------------------------------------- | ----------------------------------------------------------------------------------------- |
| The switcher cannot be reached, or does not answer | Check the IP address and the network cable                                                |
| The switcher refused the connection                | Check the port. Close other programs that are connected to the switcher                   |
| Connected, but the switcher does not answer        | The port is wrong or the switcher is off. 8000 is the normal port, 23 (telnet) also works |
| A source button does nothing                       | Press an output button first                                                              |
| Wrong number of inputs or outputs                  | Set **Size** in the settings instead of "Automatic"                                       |

**Still wrong? Send us the log.** It shows every command and the exact answer of the switcher:

1. Go to **Connections**, click the three dots next to this connection and choose **View logs**. Keep that page open.
2. On that page press **Stop connection**, then **Start connection**. Wait 10 seconds and press the button that goes wrong.
3. Press **Export log**. Send the file to info@cinetech.digital, or attach it to the issue on GitHub, with one line about what you expected to see.

## For advanced users

- Inputs and outputs in actions and feedbacks can also be a number or a variable.
- Variables hold all names and live routes, such as `$(brightlink:output_1_input_name)`.
- _Send a custom command_ sends any other command from the Brightlink command sheet. The answer is in the variable `last_reply`.
- _Also try to read the names from the web page_ is experimental and off by default. If your switcher does not support it, nothing happens.
