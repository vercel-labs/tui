import { createPress, runApp, text } from "tui"

let presses = 0
let redraw = () => {}
const press = createPress({
  onPress: () => {
    presses++
    redraw()
  },
})

runApp({
  mouse: true,
  view: (frame) => {
    redraw = () => frame.redraw()
    text(frame, 1, 1, `Pressed ${presses} times`, frame.theme.primary)
    text(frame, 1, 2, "Enter, Space, or a click")
  },
  keys: (key) => press.keys(key) || press.mouse(key),
})
