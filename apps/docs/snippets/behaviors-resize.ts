import { createResize, drawBox, runApp, text } from "tui"

let rect = { x: 2, y: 1, columns: 14, rows: 5 }
const resize = createResize({
  rect: () => rect,
  edge: "e",
  bounds: () => ({ x: 0, y: 0, columns: 40, rows: 10 }),
  min: () => ({ columns: 6, rows: 3 }),
  onChange: (next) => {
    rect = next
  },
})

runApp({
  mouse: true,
  view: (frame) => {
    drawBox(frame.cells, rect, { title: "resize" })
    text(frame, rect.x + 1, rect.y + 1, `${rect.columns}x${rect.rows}`, undefined, rect)
  },
  keys: (key, frame) => (key.mouse ? resize.mouse(key, frame) : resize.keys(key)),
})
