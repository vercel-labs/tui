# Component and frame reference

Every component takes the root props `id` (tells two instances apart and keeps their state), `label` (what it is called for agents), and `agent` (`"secret"` shows its values as `"[redacted]"` to agents; `"hidden"` leaves it out).

A part is drawn as `Part(parent, rect, body?, item?)`. A part's body draws inside it instead of its own content.

## Listbox

Picks one item from a list.

| Prop                                | Description                                                                                       |
| ----------------------------------- | ------------------------------------------------------------------------------------------------- |
| `items`                             | `{ value, label }[]`, drawn by `Content` when it is given no body.                                |
| `value`, `defaultValue`             | The chosen item's value.                                                                          |
| `onValueChange(value, details)`     | Reasons: `item-press` or `imperative`.                                                            |
| `highlighted`, `defaultHighlighted` | The item the keys are on.                                                                         |
| `onHighlight(value, details)`       | Reasons: `list-navigation`, `item-press`, or `imperative`.                                        |
| `loop`                              | Whether moving past either end goes around. True unless set.                                      |
| `activation`                        | `"automatic"` picks as the keys move; `"manual"` waits for Enter or Space. `"manual"` unless set. |

Parts: `Root`, `Content`, `Item`. `Content` takes the focus. Up and Down, Home and End, the page keys, Ctrl+P and Ctrl+N, and typeahead move the highlight. Enter or Space picks.

## CheckboxGroup

Checks any number of items.

| Prop                                | Description                                                                                                |
| ----------------------------------- | ---------------------------------------------------------------------------------------------------------- |
| `items`                             | `{ value, label }[]`.                                                                                      |
| `value`, `defaultValue`             | The checked values, in the items' order.                                                                   |
| `onValueChange(value, details)`     | Reasons: `item-press` or `imperative`.                                                                     |
| `highlighted`, `defaultHighlighted` | The item the keys are on.                                                                                  |
| `onHighlight(value, details)`       | Reasons: `list-navigation` or `imperative`.                                                                |
| `loop`                              | Whether moving past either end goes around. True unless set.                                               |
| `onSubmit(values, key)`             | Enter, typed on its own; `key` is null when the program or an agent submits. Without it, Enter checks too. |

Parts: `Root`, `Content`. Space checks or unchecks the highlighted item.

## Tabs

A row of tabs, one open at a time.

| Prop                            | Description                                                          |
| ------------------------------- | -------------------------------------------------------------------- |
| `items`                         | `{ value, label }[]`, drawn by `List` in a row.                      |
| `value`, `defaultValue`         | The open tab. The first tab's when it is empty.                      |
| `onValueChange(value, details)` | Reasons: `list-navigation`, `item-press` (a click), or `imperative`. |
| `loop`                          | Whether Left and Right wrap. True unless set.                        |

Parts: `Root`, `List`. Left and Right open the tab beside it, Home and End the first and last. The view draws what `root.api.value()` says is open.

## Table

Rows and columns, with the highlighted row picked.

| Prop                                | Description                                                            |
| ----------------------------------- | ---------------------------------------------------------------------- |
| `columns`                           | `{ label, width?, align? }[]`, where `align` is `"left"` or `"right"`. |
| `rows`                              | `{ value, cells }[]`, a cell for each column.                          |
| `value`, `defaultValue`             | The chosen row's value.                                                |
| `onValueChange(value, details)`     | Reasons: `item-press` or `imperative`.                                 |
| `highlighted`, `defaultHighlighted` | The row the keys are on.                                               |
| `onHighlight(value, details)`       | Reasons: `list-navigation` or `imperative`.                            |
| `loop`                              | Whether moving past either end goes around. True unless set.           |

Parts: `Root`, `Content`. `Content` draws the header row, then the rows and columns.

## Input

One line of text, edited the way a shell edits.

| Prop                            | Description                                                                  |
| ------------------------------- | ---------------------------------------------------------------------------- |
| `value`, `defaultValue`         | The text.                                                                    |
| `onValueChange(value, details)` | Reasons: `input-change`, `clear-press`, or `imperative`.                     |
| `placeholder`                   | Drawn dimmed while the input is empty.                                       |
| `onSubmit(value, key)`          | Enter, typed on its own; `key` is null when the program or an agent submits. |

Parts: `Root`, `Field`. `Field` takes the focus and sets `frame.cursor` while focused. `root.api.setValue(value)` replaces the text and `root.api.clear()` empties it.

## Textarea

Text with a cursor, wrapped to its width.

| Prop                            | Description                                                                                                       |
| ------------------------------- | ----------------------------------------------------------------------------------------------------------------- |
| `value`, `defaultValue`         | The text, with lines separated by `\n`.                                                                           |
| `onValueChange(value, details)` | Reasons: `input-change`, `clear-press`, or `imperative`.                                                          |
| `placeholder`                   | Drawn dimmed while the textarea is empty.                                                                         |
| `onSubmit(value, key)`          | Enter, typed on its own; `key` is null when the program or an agent submits. Without it, Enter starts a new line. |
| `submitShortcut`                | `"enter"`, with Shift+Enter for a new line, or `"mod+enter"`, with Enter for a new line. `"enter"` unless set.    |

Parts: `Root`, `Field`. A paste keeps its lines, and `root.api.rows(columns)` says how many rows the text needs. `root.api.clear()` empties the text.

## Dialog

A box over everything else.

| Prop                          | Description                                |
| ----------------------------- | ------------------------------------------ |
| `open`, `defaultOpen`         | Whether it is open.                        |
| `onOpenChange(open, details)` | Reasons: `escape-key` or `imperative`.     |
| `title`                       | Drawn in its border.                       |
| `dismissible`                 | Whether Escape closes it. True unless set. |

Parts: `Root`, `Content`. While it is open, Tab moves only between its own parts, keys reach nothing behind it, and Escape closes it. `root.api.open()` and `root.api.close()` change it imperatively.

## ScrollArea

Content taller than its view.

| Prop                              | Description                                                                      |
| --------------------------------- | -------------------------------------------------------------------------------- |
| `lines`                           | Lines drawn by `Viewport` when it is given no body.                              |
| `total`                           | How many rows the content has when a body draws it. The lines' count by default. |
| `offset`, `defaultOffset`         | The first row in view.                                                           |
| `onOffsetChange(offset, details)` | Reasons: `keyboard` or `imperative`.                                             |
| `stickToEnd`                      | Keeps the end in view as more arrives, while it is scrolled to the end.          |

Parts: `Root`, `Viewport`. `Viewport` takes the focus. The arrows scroll by a row, the page keys and Space by a page, and Home and End go to either end. A bar on the right shows where the view is. `root.api.scrollToEnd()`, `root.api.scrollToStart()`, `root.api.isAtEnd()`, and `root.api.isAtStart()` read and move it.

## ChangeDetails

Every change callback receives `details` after the new value.

| Field      | Description                                                                       |
| ---------- | --------------------------------------------------------------------------------- |
| `reason`   | Why it changed, such as `"list-navigation"`, `"input-change"`, or `"escape-key"`. |
| `source`   | `"keyboard"`, `"mouse"`, `"paste"`, `"programmatic"`, or `"agent"`.               |
| `key`      | The key behind it, or null.                                                       |
| `cancel()` | Stops the change.                                                                 |
| `canceled` | Whether it was canceled.                                                          |

## runApp

`runApp(options)` starts an app in the terminal and returns immediately. The app runs until it calls `stop` or `exit`, or until Ctrl+C when nothing else takes the key. Redraws are coalesced: any number of changes in one turn of the event loop draw one frame.

| Option     | Type                                  | Description                                                                             |
| ---------- | ------------------------------------- | --------------------------------------------------------------------------------------- |
| `view`     | `(frame: Frame) => void`              | Draws the whole screen. Called again for every frame that changed.                      |
| `keys`     | `(key: Key, frame: Frame) => boolean` | Keys no focused part took. Return `true` when handled.                                  |
| `output`   | `TerminalOutput`                      | Where frames and control sequences go. `process.stdout` by default.                     |
| `input`    | `TerminalInput`                       | Where keys come from. `process.stdin` by default.                                       |
| `colors`   | `ColorDepth`                          | Colors to draw in. Read from the environment by default.                                |
| `theme`    | `Theme`                               | The styles components draw with. `defaultTheme` when it is not given.                   |
| `rows`     | `number`                              | Draws inline in this many rows below the cursor, instead of on the alternate screen.    |
| `fps`      | `number`                              | Draws this many frames a second. Without it, the app draws only when something changes. |
| `heldKeys` | `boolean`                             | Tracks which keys are down for `frame.held`.                                            |
| `mouse`    | `boolean`                             | Takes the mouse on the alternate screen.                                                |
| `agent`    | `AppAgent`                            | Lets agents use the app. `agentServer` from `tui/agent` makes one.                      |

The returned app has `frame`, `stop()`, `exit(code?)`, `done()`, `redraw()`, `settle()`, `press(shortcut)`, `type(text)`, and `screen()`. `done()` returns a promise that settles with the code the app stopped with.

## createTestApp

`createTestApp(options)` runs the same app on a screen of its own, with nothing written to the terminal. It takes every `runApp` option plus `columns` (default 80), `rows` (default 24), and `graphics` (draw images as a terminal with the kitty graphics protocol would get them).

| Method                   | Description                                                                         |
| ------------------------ | ----------------------------------------------------------------------------------- |
| `input(data)`            | Sends raw terminal input, such as `"\r"` or a bracketed paste.                      |
| `press(shortcut)`        | Presses one key by its shortcut: `"down"`, `"enter"`, `"space"`, `"ctrl+k"`, `"x"`. |
| `type(text)`             | Types text one keystroke at a time.                                                 |
| `screen()`               | The screen as lines of text, without trailing spaces.                               |
| `find(text)`             | The cell where some text starts, or `null`.                                         |
| `cell(x, y)`             | One cell's text, colors, attributes, and link.                                      |
| `click(x, y)`            | Clicks the left button on a cell, counted from 0 at the top left.                   |
| `wheel(x, y, direction)` | Turns the wheel once over a cell, `"up"` or `"down"`.                               |
| `advance(ms)`            | Moves the app's clock and draws the frame a timer would.                            |
| `resize(columns, rows)`  | Changes the screen's size.                                                          |
| `focused()`              | The id of the part with the focus.                                                  |
| `copied()`               | What the app put on the clipboard, oldest first.                                    |
| `graphics()`             | What images sent the terminal, and empties it.                                      |
| `settle()`               | Draws now what changed.                                                             |

Each key is drawn before the next one is sent, as a terminal would show it.

## Frame

| Field     | Type                       | Description                                                              |
| --------- | -------------------------- | ------------------------------------------------------------------------ |
| `cells`   | `Cells`                    | The screen as typed arrays.                                              |
| `styles`  | `Styles`                   | The app's style table.                                                   |
| `theme`   | `Theme`                    | The app's theme.                                                         |
| `rect`    | `Rect`                     | The whole screen.                                                        |
| `cursor`  | `{ x, y } \| null`         | Where the cursor shows, or `null` to hide it. A focused `Input` sets it. |
| `time`    | `number`                   | Milliseconds from the app's start to this frame.                         |
| `delta`   | `number`                   | Milliseconds since the frame before.                                     |
| `fps`     | `number`                   | Frames the terminal got in the last second. Always 0 in a test app.      |
| `held`    | `(key: string) => boolean` | Whether a key is down, in an app with `heldKeys`.                        |
| `copy`    | `(text: string) => void`   | Puts text on the system clipboard through the terminal.                  |
| `animate` | `() => void`               | Asks for another frame a sixtieth of a second later.                     |
| `pointer` | `{ x, y }`                 | The cell the mouse was last at, or -1 for both until it moves.           |

## Theme

A `Theme` maps roles to styles: `primary`, `success`, `destructive`, `muted`, `highlight`, `selected`, `code`, `link`, `heading`, `border`, and `match`. `defaultTheme` uses the terminal's palette and follows its light or dark theme. `mergeStyles(under, over)` puts one style over another, each of `over`'s settings replacing `under`'s.

## Custom components

`definePrimitive(definition)` builds a component with the same state, focus, and change contract as the built-in ones. The definition has `name`, `state`, `api`, optional `keys` and `agent`, and `slots`. Each slot is made with `slot(name, options)`, where the options are `focusable`, `keys`, `style`, `present`, `press`, `mouse`, `trap`, `decorate`, and `draw`. `controllable(context, name, read, initial, notify)` implements the `value`, `defaultValue`, and `onValueChange` contract for one value.

```ts
import {
  type ChangeDetails,
  controllable,
  definePrimitive,
  type PrimitiveContext,
  type RootProps,
  text,
} from "tui"

interface CounterProps extends RootProps {
  value?: number
  defaultValue?: number
  onValueChange?: (value: number, details: ChangeDetails) => void
}

const Counter = definePrimitive({
  name: "counter",
  state: (context: PrimitiveContext<CounterProps>) => ({
    value: controllable(
      context,
      "value",
      (props) => props.value,
      context.props().defaultValue ?? 0,
      (props, value, details) => props.onValueChange?.(value, details),
    ),
  }),
  api: () => ({}),
  slots: (slot, Root) => {
    const View = slot("view", {
      focusable: true,
      keys: (key, view) => {
        if (key.name !== "char" || key.text !== " ") {
          return false
        }
        view.state.value.set(view.state.value.get() + 1, "item-press", key)
        return true
      },
      draw: (view) => {
        text(view.frame, view.rect.x, view.rect.y, String(view.state.value.get()))
      },
    })
    return { Root, View }
  },
})
```

`set(value, reason, key)` calls the change callback first and stores the value unless the prop controls it or the callback cancels.
