import { createDismiss, drawBox, runApp, text } from "tui"

let open = true
let redraw = () => {}
const dismiss = createDismiss({
  open: () => open,
  close: (_reason) => {
    open = false
    redraw()
    return true
  },
  closeOnOutsidePress: () => true,
})

runApp({
  mouse: true,
  view: (frame) => {
    redraw = () => frame.redraw()
    text(frame, 1, frame.rect.rows - 1, open ? "Escape or click outside" : "Closed")
    if (!open) {
      return
    }
    const rect = { x: 2, y: 1, columns: 16, rows: 3 }
    drawBox(frame.cells, rect, { title: "Tip" })
    text(frame, rect.x + 1, rect.y + 1, "A dismissible layer", undefined, rect)
    dismiss.register(frame, {
      id: "tip/content",
      owner: "tip",
      rect,
      modal: false,
    })
  },
})
