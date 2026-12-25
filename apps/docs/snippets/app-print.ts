import { createTestApp, text } from "tui"

const app = createTestApp({
  columns: 40,
  rows: 2,
  view: (frame) => text(frame, 0, 0, "> "),
})

app.print(1, (frame) => text(frame, 0, 0, "you: hello"))
console.log(app.scrollback()) // ["you: hello"]
