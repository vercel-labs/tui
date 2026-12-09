import assert from "node:assert/strict"
import { createTestApp, type Frame, Listbox } from "tui"

const mailboxes = [
  { value: "inbox", label: "Inbox" },
  { value: "drafts", label: "Drafts" },
  { value: "sent", label: "Sent" },
]
const state = { picked: "", action: "" }

const app = createTestApp({
  columns: 16,
  rows: 3,
  view: (frame: Frame) => {
    Listbox.Root(
      frame,
      {
        id: "mailboxes",
        items: mailboxes,
        typeahead: false,
        spaceSelects: false,
        onValueChange: (value) => (state.picked = value),
      },
      (root) => Listbox.Content(root, frame.rect),
    )
  },
  keys: (key) => {
    if (key.name === "char" && key.text === "s") {
      state.action = "star"
      return true
    }
    if (key.name === "char" && key.text === " ") {
      state.action = "preview"
      return true
    }
    return false
  },
})

app.press("s")
app.press("space")
assert.equal(state.action, "preview")
assert.equal(state.picked, "")
app.press("down")
app.press("enter")
assert.equal(state.picked, "drafts")
console.log(app.screen().join("\n"))
