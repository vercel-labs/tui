import { createMultilineEditing, runApp, text, wrapTextRows } from "tui"

let value = "hello world"
let cursor = value.length
let goal = -1
let redraw = () => {}
const editing = createMultilineEditing()

runApp({
  view: (frame) => {
    redraw = () => frame.redraw()
    const rows = wrapTextRows(value, frame.rect.columns)
    for (let row = 0; row < rows.length && row < frame.rect.rows; row++) {
      const { start, end } = rows[row]
      text(frame, 0, row, value.slice(start, end), frame.theme.primary)
    }
  },
  keys: (key, frame) => {
    const next = editing.edit({ value, cursor, goal }, frame.rect.columns, key)
    if (next === null) {
      return false
    }
    value = next.value
    cursor = next.cursor
    goal = next.goal
    redraw()
    return true
  },
})
