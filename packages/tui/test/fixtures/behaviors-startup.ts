import { createDrag, createResize, type Key } from "../../src/index.ts"

// Building this app natively must not throw: a drag and a resize are created before
// the first key or mouse report, which is what a native build rejected.
const drag = createDrag({
  onMove: () => {},
})

let rect = { x: 0, y: 0, columns: 2, rows: 2 }
const resize = createResize({
  rect: () => rect,
  edge: "e",
  onChange: (next) => {
    rect = next
  },
})

const right: Key = {
  name: "right",
  text: "",
  base: "right",
  event: "press",
  ctrl: false,
  alt: false,
  shift: false,
  alone: true,
}

resize.keys(right)
const state = drag.isDragging() ? "dragging" : "idle"
process.stdout.write(`drag ${state}, resize ${rect.columns} wide\n`)
