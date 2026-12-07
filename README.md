# Underline

Word-level vocal throws in LUNA. Select words from LUNA's transcribed lyrics and throw them to
your delay and reverb returns. Each throw is ordinary send automation on your own returns,
so you can see it on the Timeline, edit it, and undo it.

![Underline: selecting words and a phrase, throwing them to 1/4, PLATE and HALL, stacking two throws on one word, then removing them with its ✕](docs/underline-demo.gif)

- **The lyrics, word by word.** Underline shows the transcribed lyrics of a vocal track in the
  editor panel under the Timeline, with each line's bar number. Clicking a word moves the
  playhead to it. Clicking a bar number moves the playhead to that bar.
- **Eight return slots.** Load any of your aux returns into a slot, and Underline shows it in
  that return's LUNA colour. The layout is saved with the session. A new session starts from
  your last layout, matched by return name.
- **Select, then throw.** Click a word, drag across several, shift-click to extend, or
  ⌘-click to add or remove one. Then click a slot or press its number (1–8). The send opens
  for exactly those words, at the **Level** you set. Neighbouring words become one phrase, so
  the send stays open between them. **First words** and **Last words** select the first or
  last word of every line. The search field highlights words as you type.
- **Underlined in the return's colour.** A word thrown to more than one return gets a stacked
  line for each, up to three, then `+N`. Hovering a slot dims every word that isn't thrown to it.
- **Remove with ✕.** Hover an underlined word and click its ✕ to take it off every return it
  goes to. **Delete** removes the throws from the selected words.
- **Hold.** The send stays open for this long after each phrase (120 ms by default), so the
  word's decay reaches the effect. It never stays open into the next word unless you
  selected that word too.
- **Early.** Writes throws ahead of the words to make up for plug-in latency. See below.
- **One undo step per throw.** A throw is a single entry in LUNA's undo history. If the track
  has no send to the return yet, Underline routes a free send there (at -inf, so nothing else
  changes). If the track's automation is Off, it switches it to Read. Both happen in the
  same undo step. Undo and redo update the underlines.
- **Follows the session.** Trims, moves and warp marker edits re-place the words. Edits from
  other clients and LUNA's undo update the panel.

## Early: when throws miss the first word

LUNA plays a track ahead of time to make up for plug-in latency on its path, including
downstream buses, but it seems to apply send automation on time. On a vocal with look-ahead
plug-ins, that means the send opens after the first word has already passed it. In testing,
a full vocal chain lost about 500 ms.

Set **Early** to the latency, in ms, and Underline writes every throw that much ahead of its
words. To find the value, solo a return, throw a phrase that starts with a short word, and
raise Early in steps of 50 until the echo includes that word. Early is saved with the
session, because latency depends on that session's plug-ins.

Throws keep the timing they were written with. After changing Early, throw the words again.
LUNA doesn't tell Add Ons a track's latency, so Underline can't set Early for you. This has
been reported to UA.

## Install

**[Download the latest release](https://github.com/midfield23/Underline/releases/latest)**,
then double-click `Underline.lunaaddon`. LUNA installs it.

Requires LUNA 3.1.2 or later, and a vocal clip whose lyrics LUNA has transcribed (in LUNA,
**Transcribe Lyrics** on the clip). In a session choose **Add Ons > Editors > Underline**.

## Develop

Built with Universal Audio's LUNA Builder SDK, expected at `~/luna-builder-sdk` (built,
with `dist/`). From this folder:

```sh
npm install
npm run vendor            # copy the SDK's script-tag bundle into vendor/
npm test                  # against the SDK's mock engine; LUNA is not needed
npx ua-builder serve      # http://localhost:8790/ ; with LUNA running it shows live data
npx ua-builder install    # link this folder into LUNA's Add Ons folder
npx ua-builder pack       # build Underline.lunaaddon
```

| File | Purpose |
|---|---|
| `manifest.json` | What LUNA reads: id, editor-panel target, entry page, icon. |
| `index.html` | The page and its styles (ua-ui-kit's LUNA list style). |
| `logic.js` | Words on the timeline, phrases, throws, removal, underlines, slots and Early. No DOM; the tests cover it. |
| `main.js` | DOM wiring: connect, follow the session, render, select, throw. |
| `tests/` | Vitest against `Luna.MockEngine`. `tests/demo/` remakes the listing screenshot and the demo GIF. |

### How a throw is written

Words come from `session.lyrics`: each word's offset in the source file, mapped to the
timeline through each clip that plays it, following its warp markers. A throw writes the
send's level over each phrase with `session.context.writeControlValues`, inside one
`session.transaction`. Underlines are read back from the send automation: a word is
underlined when the send is at least 3 dB above the lane's floor at the word's midpoint,
moved earlier by Early.

### Storage

Session storage, never undoable:

| Context | Record | Field |
|---|---|---|
| `com.tobaccoroadstudios.underline` | `slots` | `buses`: eight bus ids or `null` |
| `com.tobaccoroadstudios.underline` | `settings` | `early_ms` |

The last layout, by return name, is kept in the page's web storage under
`com.tobaccoroadstudios.underline.last-slots`, to seed new sessions.

### Checked in LUNA

- Click, drag and shift-click selection; throws, the ✕, undo and redo. LUNA's web view
  sometimes sends a click to a different element than the one under the mouse. Underline
  therefore picks words on mouse-up and finds the ✕ by position.
- On a warped clip, words land on their warp markers and follow a marker when it moves.
- Early brought back a phrase's first word that plug-in latency had cut.

## Licence

Underline is free software under the [GNU General Public License v3.0 or later](LICENSE). See
[NOTICE](NOTICE) for trademarks and credits. The package also includes UA's LUNA Builder SDK
bundle (`vendor/luna.global.js`), which is under the Apache License 2.0. Its `LICENSE` and
`NOTICE` ship beside it in `vendor/`.

## Credits

Built with [UA's LUNA Builder SDK](https://github.com/uaudio-labs/luna-builder-sdk). The
listing screenshot and demo GIF use a demo session with lyrics written for it. Made by John Mulholland at
[Tobacco Road Studios](https://tobaccoroadstudios.com).
