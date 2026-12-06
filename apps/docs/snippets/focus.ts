import assert from "node:assert/strict"
import { createTestApp, type FocusDetails, Input, split } from "tui"

const heard: string[] = []
const onFocus = (details: FocusDetails) => heard.push(`focus ${details.id}`)
const onBlur = (details: FocusDetails) => heard.push(`blur ${details.id}`)

const app = createTestApp({
  columns: 24,
  rows: 2,
  view: (frame) => {
    const [search, body] = split(frame.rect, "rows", [1, -1])
    Input.Root(frame, { id: "search", autoFocus: true, onFocus, onBlur }, (root) =>
      Input.Field(root, search),
    )
    Input.Root(frame, { id: "body", tabIndex: 1, onFocus, onBlur }, (root) =>
      Input.Field(root, body),
    )
  },
})

app.press("tab")
assert.equal(app.focused(), "body/field")
app.focus("search")
assert.equal(app.focused(), "search/field")
assert.deepEqual(heard, ["focus search", "blur search", "focus body", "blur body", "focus search"])
console.log(app.focused())
