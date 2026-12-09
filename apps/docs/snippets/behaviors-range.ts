import { createRange, runApp, text } from "tui"

let value = 40
let redraw = () => {}
const range = createRange({
  min: () => 0,
  max: () => 100,
  step: () => 5,
  values: () => [value],
  set: (values) => {
    value = values[0] ?? 0
    redraw()
    return true
  },
})

runApp({
  view: (frame) => {
    redraw = () => frame.redraw()
    const width = Math.max(1, frame.rect.columns)
    const knob = range.cellOf(value, width)
    const track = "━".repeat(knob) + "●" + "─".repeat(Math.max(0, width - knob - 1))
    text(frame, 0, 0, track, frame.theme.primary)
    text(frame, 0, 1, `${value}`, frame.theme.muted)
  },
  keys: (key) => range.keys(key),
})
