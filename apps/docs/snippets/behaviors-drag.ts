import { createDrag, definePrimitive, runApp, text } from "tui"

const Box = definePrimitive({
  name: "drag-box",
  state: () => ({ x: 1 }),
  api: (context, state) => ({
    get x() {
      return state.x
    },
    drag: createDrag({
      onMove: (sample) => {
        state.x = Math.max(0, state.x + sample.stepX)
        context.redraw()
      },
    }),
  }),
  slots: (slot, Root) => {
    const Content = slot("content", {
      focusable: true,
      mouse: (key, part) => part.api.drag.mouse(key, part.frame),
      draw: (part) => {
        const label = "[ box ]"
        text(part.frame, part.rect.x + part.api.x, part.rect.y, label, part.style)
      },
    })
    return { Root, Content }
  },
})

runApp({
  mouse: true,
  view: (frame) => {
    Box.Root(frame, { id: "box" }, (root) =>
      Box.Content(root, { x: 0, y: 0, columns: frame.rect.columns, rows: 1 }),
    )
  },
})
