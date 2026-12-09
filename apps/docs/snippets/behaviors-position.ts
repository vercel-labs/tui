import { drawBox, positionRect, runApp, text } from "tui"

runApp({
  view: (frame) => {
    const anchor = { x: frame.rect.x + 2, y: frame.rect.rows - 2, columns: 8, rows: 1 }
    text(frame, anchor.x, anchor.y, "Options", frame.theme.primary)
    const placed = positionRect(anchor, { columns: 12, rows: 3 }, frame.rect, {
      padding: 1,
    })
    drawBox(frame.cells, placed.rect, { title: placed.side })
    text(frame, placed.rect.x + 1, placed.rect.y + 1, "Popup", undefined, placed.rect)
  },
})
