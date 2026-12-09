import { createInputHistory, createTextEditing, runApp, text } from "tui"

const entries = ["git status", "pnpm test"]
let value = ""
let cursor = 0
const editing = createTextEditing()
const history = createInputHistory({
  entries: () => entries,
  read: () => value,
  write: (next) => {
    value = next
    cursor = next.length
    return true
  },
})

runApp({
  view: (frame) => {
    text(frame, 0, 0, `> ${value}`, frame.theme.primary)
    text(frame, 0, 1, `${entries.length} entries, Up for history`, frame.theme.muted)
  },
  keys: (key) => {
    if (history.keys(key)) {
      return true
    }
    if (key.name === "enter" && key.alone) {
      entries.push(value)
      value = ""
      cursor = 0
      history.reset()
      return true
    }
    const next = editing.edit({ value, cursor }, key)
    if (next === null) {
      return false
    }
    value = next.value
    cursor = next.cursor
    return true
  },
})
