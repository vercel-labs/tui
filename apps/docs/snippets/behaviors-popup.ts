import { Button, createPopup, definePrimitive, runApp, text } from "tui"

let open = true
const Popup = definePrimitive({
  name: "popup",
  state: () => ({}),
  api: () => ({
    popup: createPopup({
      open: {
        get: () => open,
        set: (value) => {
          open = value
          return true
        },
      },
      initialFocus: () => "inside",
      finalFocus: () => "outside",
    }),
  }),
  slots: (slot, Root) => {
    const Content = slot("content", {
      present: () => open,
      trap: true,
      draw: (part) => {
        const rect = { x: 2, y: 1, columns: 16, rows: 3 }
        text(part.frame, rect.x + 1, rect.y + 1, "A popup", part.style, rect)
        Button.Root(
          part.frame,
          {
            id: "inside",
            label: "Close",
            onPress: () => {
              open = false
            },
          },
          (root) => Button.Content(root, { x: rect.x + 1, y: rect.y + 2, columns: 8, rows: 1 }),
        )
        part.api.popup.register(part.frame, { id: "popup/content", owner: "popup", rect })
      },
    })
    return { Root, Content }
  },
})

runApp({
  view: (frame) => {
    Button.Root(frame, { id: "outside", label: "Outside", onPress: () => {} }, (root) =>
      Button.Content(root, { x: 0, y: frame.rect.rows - 1, columns: 10, rows: 1 }),
    )
    Popup.Root(frame, { id: "popup" }, (root) => Popup.Content(root, frame.rect))
  },
})
