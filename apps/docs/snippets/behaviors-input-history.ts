import { createInputHistory, Input, runApp, text } from "tui"

const entries = ["git status", "pnpm test"]
let value = ""
let redraw = () => {}
const history = createInputHistory({
  entries: () => entries,
  read: () => value,
  write: (next) => {
    value = next
    redraw()
    return true
  },
})

runApp({
  view: (frame) => {
    redraw = () => frame.redraw()
    Input.Root(
      frame,
      {
        id: "prompt",
        value,
        placeholder: "Up for history",
        onValueChange: (next) => {
          value = next
        },
        onSubmit: (next) => {
          entries.push(next)
          value = ""
          history.reset()
        },
      },
      (root) => Input.Field(root, { x: 0, y: 0, columns: frame.rect.columns, rows: 1 }),
    )
    text(frame, 0, 1, `${entries.length} entries`, frame.theme.muted)
  },
  keys: (key) => history.keys(key),
})
