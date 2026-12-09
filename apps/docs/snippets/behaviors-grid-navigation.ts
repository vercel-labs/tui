import { createGridNavigation, runApp, text } from "tui"

let at = { row: 0, column: 0 }
let redraw = () => {}
const rows = 3
const columns = 4
const grid = createGridNavigation({ rows: () => rows, columns: () => columns, wrapRow: () => true })

runApp({
  view: (frame) => {
    redraw = () => frame.redraw()
    for (let row = 0; row < rows; row++) {
      for (let column = 0; column < columns; column++) {
        const current = at.row === row && at.column === column
        text(
          frame,
          column * 4,
          row,
          current ? "[##]" : "[  ]",
          current ? frame.theme.primary : undefined,
        )
      }
    }
  },
  keys: (key) => {
    const next = grid.move(at, key)
    if (!next || (next.row === at.row && next.column === at.column)) {
      return false
    }
    at = next
    redraw()
    return true
  },
})
