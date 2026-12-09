import assert from "node:assert/strict"
import { test } from "node:test"
import {
  CheckboxGroup,
  createTestApp,
  type Frame,
  Listbox,
  RadioGroup,
  Select,
  Table,
  Tree,
} from "../src/index.ts"

const items = [
  { value: "alpha", label: "Alpha" },
  { value: "bravo", label: "Bravo" },
  { value: "charlie", label: "Charlie" },
]

/** An app whose own keys record what the focused component left to it. */
function harness(view: (frame: Frame) => void) {
  const keys: string[] = []
  const app = createTestApp({
    columns: 24,
    rows: 4,
    view,
    keys: (key) => {
      keys.push(key.name === "char" ? (key.text === " " ? "space" : key.text) : key.name)
      return true
    },
  })
  return { app, keys }
}

test("a listbox leaves typed letters and Space to the app", () => {
  const heard: string[] = []
  const { app, keys } = harness((frame) =>
    Listbox.Root(
      frame,
      {
        items,
        typeahead: false,
        spaceSelects: false,
        onHighlight: (value) => heard.push(value),
        onValueChange: (value) => heard.push(`picked ${value}`),
      },
      (root) => Listbox.Content(root, frame.rect),
    ),
  )
  app.press("b")
  assert.deepEqual(keys, ["b"])
  assert.deepEqual(heard, [])
  app.press("space")
  assert.deepEqual(keys, ["b", "space"])
  assert.deepEqual(heard, [])
  // The keys the list still owns work as before.
  app.press("down")
  app.press("enter")
  assert.deepEqual(heard, ["bravo", "bravo", "picked bravo"])
})

test("a listbox can leave only Space to the app", () => {
  const { app, keys } = harness((frame) =>
    Listbox.Root(frame, { items, spaceSelects: false }, (root) =>
      Listbox.Content(root, frame.rect),
    ),
  )
  app.press("b")
  assert.deepEqual(keys, [], "typeahead still moves the highlight")
  app.press("space")
  assert.deepEqual(keys, ["space"])
})

test("a table leaves typed letters and Space to the app", () => {
  const rows = [
    { value: "alpha", cells: ["Alpha"] },
    { value: "bravo", cells: ["Bravo"] },
  ]
  const heard: string[] = []
  const { app, keys } = harness((frame) =>
    Table.Root(
      frame,
      {
        columns: [{ label: "Name" }],
        rows,
        typeahead: false,
        spaceSelects: false,
        onHighlight: (value) => heard.push(value),
        onValueChange: (value) => heard.push(`picked ${value}`),
      },
      (root) => Table.Content(root, frame.rect),
    ),
  )
  app.press("b")
  assert.deepEqual(keys, ["b"])
  assert.deepEqual(heard, [])
  app.press("space")
  assert.deepEqual(keys, ["b", "space"])
  assert.deepEqual(heard, [])
  app.press("down")
  app.press("enter")
  assert.deepEqual(heard, ["bravo", "bravo", "picked bravo"])
})

test("a tree leaves typed letters and Space to the app", () => {
  const heard: string[] = []
  const { app, keys } = harness((frame) =>
    Tree.Root(
      frame,
      {
        items,
        typeahead: false,
        spaceSelects: false,
        onHighlight: (value) => heard.push(value),
        onValueChange: (value) => heard.push(`picked ${value}`),
      },
      (root) => Tree.Content(root, frame.rect),
    ),
  )
  app.press("b")
  assert.deepEqual(keys, ["b"])
  assert.deepEqual(heard, [])
  app.press("space")
  assert.deepEqual(keys, ["b", "space"])
  assert.deepEqual(heard, [])
  app.press("down")
  app.press("enter")
  assert.deepEqual(heard, ["bravo", "bravo", "picked bravo"])
})

test("a select leaves typed letters and Space to the app, closed and open", () => {
  const heard: string[] = []
  const { app, keys } = harness((frame) =>
    Select.Root(
      frame,
      {
        items,
        typeahead: false,
        spaceSelects: false,
        onOpenChange: (open) => heard.push(open ? "open" : "closed"),
        onHighlight: (value) => heard.push(value),
      },
      (root) => Select.Content(root, frame.rect),
    ),
  )
  app.press("b")
  assert.deepEqual(keys, ["b"])
  assert.deepEqual(heard, [])
  app.press("space")
  assert.deepEqual(keys, ["b", "space"])
  assert.deepEqual(heard, [], "Space does not open it")
  app.press("enter")
  assert.deepEqual(heard, ["open"])
  app.press("b")
  assert.deepEqual(keys, ["b", "space", "b"])
  assert.deepEqual(heard, ["open"], "the letter does not move the highlight")
  app.press("space")
  assert.deepEqual(keys, ["b", "space", "b", "space"])
  assert.deepEqual(heard, ["open"], "Space does not choose")
  app.press("escape")
  assert.deepEqual(heard, ["open", "closed"])
})

test("a checkbox group leaves typed letters and Space to the app", () => {
  const checked: (readonly string[])[] = []
  const { app, keys } = harness((frame) =>
    CheckboxGroup.Root(
      frame,
      {
        items,
        typeahead: false,
        spaceSelects: false,
        onValueChange: (values) => checked.push(values),
      },
      (root) => CheckboxGroup.Content(root, frame.rect),
    ),
  )
  app.press("b")
  assert.deepEqual(keys, ["b"])
  app.press("space")
  assert.deepEqual(keys, ["b", "space"])
  assert.deepEqual(checked, [])
  app.press("enter")
  assert.deepEqual(checked, [["alpha"]])
})

test("a radio group leaves typed letters and Space to the app", () => {
  const chosen: string[] = []
  const { app, keys } = harness((frame) =>
    RadioGroup.Root(
      frame,
      {
        items,
        typeahead: false,
        spaceSelects: false,
        onValueChange: (value) => chosen.push(value),
      },
      (root) => RadioGroup.Content(root, frame.rect),
    ),
  )
  app.press("b")
  assert.deepEqual(keys, ["b"])
  app.press("space")
  assert.deepEqual(keys, ["b", "space"])
  assert.deepEqual(chosen, [])
  app.press("right")
  assert.deepEqual(chosen, ["bravo"])
})

test("typeahead and Space are the list's unless set false", () => {
  const { app, keys } = harness((frame) =>
    Listbox.Root(frame, { items }, (root) => Listbox.Content(root, frame.rect)),
  )
  app.press("c")
  app.press("space")
  assert.deepEqual(keys, [], "the list took both keys")
})
