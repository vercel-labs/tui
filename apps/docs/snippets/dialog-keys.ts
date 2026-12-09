import assert from "node:assert/strict"
import { createTestApp, Dialog, type Frame, text } from "tui"

const state = { open: true, picked: "" }

const app = createTestApp({
  columns: 26,
  rows: 7,
  view: (frame: Frame) => {
    Dialog.Root(
      frame,
      {
        id: "commands",
        open: state.open,
        title: "Choose",
        onOpenChange: (open) => (state.open = open),
        keys: (key) => {
          if (key.name !== "char") {
            return false
          }
          const choice =
            key.text === "1"
              ? "first"
              : key.text === "2"
                ? "second"
                : key.text === "3"
                  ? "third"
                  : ""
          if (!choice) {
            return false
          }
          state.picked = choice
          state.open = false
          return true
        },
      },
      (root) =>
        Dialog.Content(root, frame.rect, (content) => {
          const x = content.rect.x + 2
          text(content.frame, x, content.rect.y + 1, "1 first")
          text(content.frame, x, content.rect.y + 2, "2 second")
          text(content.frame, x, content.rect.y + 3, "3 third")
        }),
    )
  },
})

app.press("2")
assert.equal(state.picked, "second")
assert.equal(state.open, false)
console.log(app.screen().join("\n"))
