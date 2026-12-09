import assert from "node:assert/strict"
import { createTestApp, Form, type Frame } from "tui"

const submitted: Record<string, string>[] = []

function view(frame: Frame) {
  Form.Root(
    frame,
    {
      id: "profile",
      fields: [
        { name: "name", label: "Name", required: true },
        { name: "slug", label: "Slug", defaultValue: "ada", readOnly: true },
        { name: "bio", label: "Bio", type: "textarea", rows: 2, description: "A short bio." },
      ],
      onSubmit: (values) => submitted.push(values),
    },
    (root) => Form.Content(root, frame.rect),
  )
}

const app = createTestApp({ columns: 30, rows: 10, view })
app.press("enter")
assert.equal(submitted.length, 0)
assert.equal(app.focused(), "profile:name/field")
app.type("Ada")
app.press("enter")
assert.equal(submitted.length, 1)
const values = submitted[0] ?? {}
assert.equal(values.name, "Ada")
assert.equal(values.slug, "ada")
assert.equal(values.bio, "")
console.log(app.screen().join("\n"))
