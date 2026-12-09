import assert from "node:assert/strict"
import { test } from "node:test"
import {
  CheckboxGroup,
  createTestApp,
  Listbox,
  RadioGroup,
  Select,
  Slider,
  Table,
  Tabs,
  text,
  Tree,
} from "../src/index.ts"

const items = [
  { value: "a", label: "A" },
  { value: "b", label: "B" },
  { value: "c", label: "C" },
]

test("a text-only Slider body still takes a drag", () => {
  let value = 10
  const app = createTestApp({
    mouse: true,
    columns: 40,
    rows: 1,
    view: (frame) =>
      Slider.Root(frame, { value, onValueChange: (next) => (value = next) }, (root) =>
        Slider.Content(root, frame.rect, (content) => text(content.frame, 0, 0, `Volume ${value}`)),
      ),
  })
  app.click(30, 0)
  assert.notEqual(value, 10)
})

test("a text-only Select body still chooses a row by position", () => {
  let value = "a"
  let open = true
  const app = createTestApp({
    mouse: true,
    columns: 20,
    rows: 4,
    view: (frame) =>
      Select.Root(
        frame,
        {
          items,
          value,
          open,
          onValueChange: (next) => (value = next),
          onOpenChange: (next) => (open = next),
        },
        (root) =>
          Select.Content(root, frame.rect, (content) => {
            text(content.frame, 0, 0, `Value: ${value}`)
            items.forEach((item, index) => text(content.frame, 0, 1 + index, item.label))
          }),
      ),
  })
  app.click(1, 3)
  assert.equal(value, "c")
  assert.equal(open, false)
})

test("a text-only Listbox body still picks a row by position", () => {
  let value = ""
  const app = createTestApp({
    mouse: true,
    columns: 10,
    rows: 3,
    view: (frame) =>
      Listbox.Root(frame, { items, onValueChange: (next) => (value = next) }, (root) =>
        Listbox.Content(root, frame.rect, (content) =>
          items.forEach((item, index) => text(content.frame, 0, index, item.label)),
        ),
      ),
  })
  app.click(1, 1)
  assert.equal(value, "b")
})

test("a text-only CheckboxGroup body still toggles a row by position", () => {
  let checked: readonly string[] = []
  const app = createTestApp({
    mouse: true,
    columns: 10,
    rows: 3,
    view: (frame) =>
      CheckboxGroup.Root(frame, { items, onValueChange: (values) => (checked = values) }, (root) =>
        CheckboxGroup.Content(root, frame.rect, (content) =>
          items.forEach((item, index) => text(content.frame, 0, index, item.label)),
        ),
      ),
  })
  app.click(1, 1)
  assert.deepEqual(checked, ["b"])
})

test("a text-only RadioGroup body still chooses a row by position", () => {
  let value = ""
  const app = createTestApp({
    mouse: true,
    columns: 10,
    rows: 3,
    view: (frame) =>
      RadioGroup.Root(frame, { items, onValueChange: (next) => (value = next) }, (root) =>
        RadioGroup.Content(root, frame.rect, (content) =>
          items.forEach((item, index) => text(content.frame, 0, index, item.label)),
        ),
      ),
  })
  app.click(1, 2)
  assert.equal(value, "c")
})

test("a text-only Tabs body still opens a tab by its column", () => {
  let value = "a"
  const app = createTestApp({
    mouse: true,
    columns: 20,
    rows: 1,
    view: (frame) =>
      Tabs.Root(frame, { items, value, onValueChange: (next) => (value = next) }, (root) =>
        Tabs.List(root, frame.rect, (list) => text(list.frame, 0, 0, "A  B  C")),
      ),
  })
  app.click(5, 0)
  assert.equal(value, "b")
})

test("a text-only Table body still picks a row by position", () => {
  let value = ""
  const app = createTestApp({
    mouse: true,
    columns: 10,
    rows: 3,
    view: (frame) =>
      Table.Root(
        frame,
        {
          columns: [{ label: "Name" }],
          rows: items.map((item) => ({ value: item.value, cells: [item.label] })),
          onValueChange: (next) => (value = next),
        },
        (root) =>
          Table.Content(root, frame.rect, (content) => {
            text(content.frame, 0, 0, "Name")
            items.forEach((item, index) => text(content.frame, 0, 1 + index, item.label))
          }),
      ),
  })
  app.click(1, 2)
  assert.equal(value, "b")
})

test("a text-only Tree body still selects a row and toggles a branch", () => {
  let value = ""
  const expanded: (readonly string[])[] = []
  const tree = [{ value: "p", label: "Parent", children: [{ value: "c", label: "Child" }] }]
  const app = createTestApp({
    mouse: true,
    columns: 20,
    rows: 2,
    view: (frame) =>
      Tree.Root(
        frame,
        {
          items: tree,
          defaultExpanded: ["p"],
          onValueChange: (next) => (value = next),
          onExpandedChange: (next) => expanded.push(next),
        },
        (root) =>
          Tree.Content(root, frame.rect, (content) => {
            text(content.frame, 0, 0, "Parent")
            text(content.frame, 2, 1, "Child")
          }),
      ),
  })
  app.click(5, 1)
  assert.equal(value, "c")
  app.click(0, 0)
  assert.deepEqual(expanded, [[]])
})

test("a body that draws its own items keeps the precise hit areas", () => {
  let value = ""
  const app = createTestApp({
    mouse: true,
    columns: 10,
    rows: 2,
    view: (frame) =>
      Listbox.Root(frame, { items, onValueChange: (next) => (value = next) }, (root) =>
        Listbox.Content(root, frame.rect, (content) => {
          Listbox.Item(content, { x: 0, y: 0, columns: 10, rows: 1 }, null, items[0])
        }),
      ),
  })
  app.click(1, 1)
  assert.equal(value, "", "the second row was not drawn, so its click does nothing")
  app.click(1, 0)
  assert.equal(value, "a")
})

test("a text-only Table body ignores clicks on its header, even when scrolled", () => {
  const rows = Array.from({ length: 10 }, (_, index) => ({
    value: `row-${index}`,
    cells: [`Row ${index}`],
  }))
  let value = ""
  const app = createTestApp({
    mouse: true,
    columns: 10,
    rows: 4,
    view: (frame) =>
      Table.Root(
        frame,
        {
          columns: [{ label: "Name" }],
          rows,
          onValueChange: (next) => (value = next),
        },
        (root) =>
          Table.Content(root, frame.rect, (content) => {
            text(content.frame, 0, 0, "Name")
            text(content.frame, 0, 1, "Row 0")
            text(content.frame, 0, 2, "Row 1")
            text(content.frame, 0, 3, "Row 2")
          }),
      ),
  })
  app.wheel(1, 2, "down")
  app.click(1, 0)
  assert.equal(value, "", "a header click never picks the row above the viewport")
})

test("an Item-drawing Table body also ignores clicks on its header", () => {
  const rows = Array.from({ length: 10 }, (_, index) => ({
    value: `row-${index}`,
    cells: [`Row ${index}`],
  }))
  let value = ""
  const app = createTestApp({
    mouse: true,
    columns: 10,
    rows: 4,
    view: (frame) =>
      Table.Root(
        frame,
        {
          columns: [{ label: "Name" }],
          rows,
          onValueChange: (next) => (value = next),
        },
        (root) =>
          Table.Content(root, frame.rect, (content) => {
            text(content.frame, 0, 0, "Name")
            rows.slice(0, 3).forEach((row, index) =>
              Table.Item(content, { x: 0, y: 1 + index, columns: 10, rows: 1 }, null, {
                value: row.value,
                label: row.cells[0] ?? "",
              }),
            )
          }),
      ),
  })
  app.click(1, 0)
  assert.equal(value, "")
})
