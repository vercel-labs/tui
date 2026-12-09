import { Button, createFocusTrap, definePrimitive, runApp, text } from "tui"

let open = true
const trap = createFocusTrap({
  initialFocus: () => "confirm",
  finalFocus: () => "outside",
})

const Panel = definePrimitive({
  name: "panel",
  state: () => ({}),
  api: () => ({}),
  slots: (slot, Root) => {
    const Content = slot("content", {
      present: () => open,
      trap: trap.config(),
      draw: (part) => {
        text(part.frame, part.rect.x, part.rect.y, "Focused panel", part.style, part.rect)
        Button.Root(
          part.frame,
          {
            id: "confirm",
            label: "Confirm",
            onPress: () => {
              open = false
            },
          },
          (root) =>
            Button.Content(root, {
              x: part.rect.x,
              y: part.rect.y + 1,
              columns: 10,
              rows: 1,
            }),
        )
      },
    })
    return { Root, Content }
  },
})

runApp({
  view: (frame) => {
    Button.Root(frame, { id: "outside", label: "Outside", onPress: () => {} }, (root) =>
      Button.Content(root, { x: 0, y: 0, columns: 10, rows: 1 }),
    )
    Panel.Root(frame, { id: "panel" }, (root) =>
      Panel.Content(root, { x: 0, y: 2, columns: 16, rows: 2 }),
    )
  },
})
