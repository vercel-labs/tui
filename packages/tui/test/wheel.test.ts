import assert from "node:assert/strict"
import { test } from "node:test"
import { createTestApp, type Frame, Input, Listbox, ScrollArea, Table, Tree } from "../src/index.ts"

const items = Array.from({ length: 10 }, (_, index) => ({
  value: `i${index}`,
  label: `Item ${index}`,
}))

const rows = Array.from({ length: 10 }, (_, index) => ({
  value: `${index}`,
  cells: [`Row ${index}`],
}))

const tree = Array.from({ length: 10 }, (_, index) => ({
  value: `t${index}`,
  label: `Item ${index}`,
}))

/** The screen without the scroll bar a `ScrollArea` draws in its last column. */
function text(lines: readonly string[]) {
  return lines.map((line) => line.replace(/[│┃]$/, "").trimEnd())
}

test("the wheel scrolls a listbox's view and leaves the highlight alone", () => {
  const highlighted: string[] = []
  const app = createTestApp({
    mouse: true,
    columns: 20,
    rows: 3,
    view: (frame) =>
      Listbox.Root(
        frame,
        { id: "list", items, onHighlight: (value) => highlighted.push(value) },
        (root) => Listbox.Content(root, frame.rect),
      ),
  })
  assert.deepEqual(app.screen(), [" Item 0", " Item 1", " Item 2"])
  app.wheel(1, 1, "down")
  app.wheel(1, 1, "down")
  assert.deepEqual(app.screen(), [" Item 6", " Item 7", " Item 8"])
  assert.deepEqual(highlighted, [])
  // The keys still move the highlight, and the view follows it.
  app.press("down")
  assert.deepEqual(highlighted, ["i1"])
  assert.deepEqual(app.screen(), [" Item 1", " Item 2", " Item 3"])
})

test("the wheel scrolls a table and a tree without picking anything", () => {
  const highlighted: string[] = []
  const app = createTestApp({
    mouse: true,
    columns: 20,
    rows: 7,
    view: (frame) => {
      const [top, bottom] = [
        { ...frame.rect, rows: 4 },
        { ...frame.rect, y: 4, rows: 3 },
      ]
      Table.Root(
        frame,
        {
          id: "table",
          columns: [{ label: "Name" }],
          rows,
          onHighlight: (value) => highlighted.push(value),
        },
        (root) => Table.Content(root, top),
      )
      Tree.Root(
        frame,
        { id: "tree", items: tree, onHighlight: (value) => highlighted.push(value) },
        (root) => Tree.Content(root, bottom),
      )
    },
  })
  app.wheel(1, 1, "down")
  app.wheel(1, 1, "down")
  app.wheel(1, 5, "down")
  app.wheel(1, 5, "down")
  assert.deepEqual(app.screen(), [
    "Name",
    "Row 6",
    "Row 7",
    "Row 8",
    "  Item 6",
    "  Item 7",
    "  Item 8",
  ])
  assert.deepEqual(highlighted, [])
})

test("a wheel report scrolls the app's rows, and a scroll area's own count wins", () => {
  const app = createTestApp({
    mouse: true,
    columns: 10,
    rows: 3,
    wheelRows: 2,
    view: (frame) =>
      ScrollArea.Root(
        frame,
        { id: "log", lines: Array.from({ length: 20 }, (_, index) => `line ${index}`) },
        (root) => ScrollArea.Viewport(root, frame.rect),
      ),
  })
  app.wheel(1, 1, "down")
  app.wheel(1, 1, "down")
  assert.deepEqual(text(app.screen()), ["line 4", "line 5", "line 6"])
  const own: string[] = []
  const area = createTestApp({
    mouse: true,
    columns: 10,
    rows: 3,
    wheelRows: 2,
    view: (frame) =>
      ScrollArea.Root(
        frame,
        {
          id: "log",
          lines: Array.from({ length: 20 }, (_, index) => `line ${index}`),
          wheelRows: 5,
          onOffsetChange: (offset, details) =>
            own.push(`${offset} ${details.reason} ${details.source}`),
        },
        (root) => ScrollArea.Viewport(root, frame.rect),
      ),
  })
  area.wheel(1, 1, "down")
  assert.deepEqual(own, ["5 wheel mouse"])
  assert.deepEqual(text(area.screen()), ["line 5", "line 6", "line 7"])
  const list = createTestApp({
    mouse: true,
    columns: 20,
    rows: 3,
    wheelRows: 4,
    view: (frame) =>
      Listbox.Root(frame, { id: "list", items }, (root) => Listbox.Content(root, frame.rect)),
  })
  list.wheel(1, 1, "down")
  assert.deepEqual(list.screen(), [" Item 4", " Item 5", " Item 6"])
  const arrows = createTestApp({
    mouse: true,
    columns: 10,
    rows: 3,
    view: (frame) =>
      ScrollArea.Root(
        frame,
        {
          id: "log",
          lines: Array.from({ length: 20 }, (_, index) => `line ${index}`),
          wheelAsArrows: true,
        },
        (root) => ScrollArea.Viewport(root, frame.rect),
      ),
  })
  arrows.wheel(1, 1, "down")
  assert.deepEqual(text(arrows.screen()), ["line 1", "line 2", "line 3"])
})

test("the wheel bubbles to the scrollable part around it at an end", () => {
  const offsets: string[] = []
  const app = createTestApp({
    mouse: true,
    columns: 10,
    rows: 6,
    view: (frame) =>
      ScrollArea.Root(
        frame,
        {
          id: "outer",
          total: 30,
          onOffsetChange: (offset) => offsets.push(`outer ${offset}`),
        },
        (outer) =>
          ScrollArea.Viewport(outer, frame.rect, () => {
            ScrollArea.Root(
              frame,
              {
                id: "inner",
                lines: ["a", "b", "c", "d", "e"],
                onOffsetChange: (offset) => offsets.push(`inner ${offset}`),
              },
              (inner) => ScrollArea.Viewport(inner, { x: 0, y: 0, columns: 10, rows: 2 }),
            )
          }),
      ),
  })
  assert.deepEqual(text(app.screen()), ["a", "b", "", "", "", ""])
  app.wheel(1, 1, "down")
  assert.deepEqual(offsets, ["inner 3"])
  assert.deepEqual(text(app.screen()), ["d", "e", "", "", "", ""])
  // The inner view is at its end: the next report reaches the view around it.
  app.wheel(1, 1, "down")
  assert.deepEqual(offsets, ["inner 3", "outer 3"])
  app.wheel(1, 1, "down")
  assert.deepEqual(offsets, ["inner 3", "outer 3", "outer 6"])
})

test("a controlled scroll area takes the wheel and its keys, not the parts around it", () => {
  let inner = 0
  let outer = 0
  const appKeys: string[] = []
  const app = createTestApp({
    mouse: true,
    columns: 10,
    rows: 6,
    keys: (key) => {
      appKeys.push(key.name)
      return false
    },
    view: (frame) =>
      ScrollArea.Root(
        frame,
        { id: "outer", total: 30, offset: outer, onOffsetChange: (value) => (outer = value) },
        (outerRoot) =>
          ScrollArea.Viewport(outerRoot, frame.rect, () => {
            ScrollArea.Root(
              frame,
              {
                id: "inner",
                lines: Array.from({ length: 10 }, (_, index) => `line ${index}`),
                offset: inner,
                onOffsetChange: (value) => (inner = value),
              },
              (innerRoot) => ScrollArea.Viewport(innerRoot, { x: 0, y: 0, columns: 10, rows: 3 }),
            )
          }),
      ),
  })
  assert.equal(app.focused(), "outer/viewport")
  app.wheel(1, 1, "down")
  assert.equal(inner, 3)
  assert.equal(outer, 0, "only the inner view scrolled")
  assert.deepEqual(text(app.screen()).slice(0, 3), ["line 3", "line 4", "line 5"])
  assert.deepEqual(appKeys, [], "the wheel reached no further than the inner view")
  app.wheel(1, 1, "down")
  app.wheel(1, 1, "down")
  assert.equal(inner, 7, "the inner view is at its end")
  app.wheel(1, 1, "down")
  assert.equal(inner, 7)
  assert.equal(outer, 3, "the report went on to the view around it")
  assert.deepEqual(appKeys, [])
  app.press("down")
  assert.equal(outer, 4, "the focused view took the key")
  assert.deepEqual(appKeys, [], "the key reached no further than the focused view")
})

test("a component that opts in takes the wheel as arrow keys", () => {
  const highlighted: string[] = []
  const app = createTestApp({
    mouse: true,
    columns: 20,
    rows: 3,
    view: (frame) =>
      Listbox.Root(
        frame,
        {
          id: "list",
          items,
          wheelAsArrows: true,
          onHighlight: (value) => highlighted.push(value),
        },
        (root) => Listbox.Content(root, frame.rect),
      ),
  })
  app.wheel(1, 1, "down")
  app.wheel(1, 1, "down")
  assert.deepEqual(highlighted, ["i1", "i2"])
  assert.deepEqual(app.screen(), [" Item 0", " Item 1", " Item 2"])
})

test("the app can give every part the arrow keys back", () => {
  const highlighted: string[] = []
  const app = createTestApp({
    mouse: true,
    columns: 20,
    rows: 3,
    wheelAsArrows: true,
    view: (frame) =>
      Listbox.Root(
        frame,
        { id: "list", items, onHighlight: (value) => highlighted.push(value) },
        (root) => Listbox.Content(root, frame.rect),
      ),
  })
  app.wheel(1, 1, "down")
  assert.deepEqual(highlighted, ["i1"])
})

test("the wheel neither focuses nor presses the part under it", () => {
  const picked: string[] = []
  const app = createTestApp({
    mouse: true,
    columns: 20,
    rows: 4,
    view: (frame: Frame) => {
      Input.Root(frame, { id: "field" }, (root) => Input.Field(root, { ...frame.rect, rows: 1 }))
      Listbox.Root(
        frame,
        { id: "list", items, onValueChange: (value) => picked.push(value) },
        (root) => Listbox.Content(root, { ...frame.rect, y: 1, rows: 3 }),
      )
    },
  })
  assert.equal(app.focused(), "field/field")
  app.wheel(1, 2, "down")
  app.wheel(1, 2, "down")
  assert.equal(app.focused(), "field/field")
  assert.deepEqual(picked, [])
  assert.deepEqual(app.screen().slice(1), [" Item 6", " Item 7", " Item 8"])
})

test("Home scrolls the highlight back into view after the wheel, even when it didn't move", () => {
  const list = createTestApp({
    mouse: true,
    columns: 20,
    rows: 3,
    view: (frame: Frame) =>
      Listbox.Root(frame, { id: "list", items }, (root) => Listbox.Content(root, frame.rect)),
  })
  list.wheel(1, 1, "down")
  list.wheel(1, 1, "down")
  assert.deepEqual(list.screen(), [" Item 6", " Item 7", " Item 8"])
  list.press("home")
  assert.deepEqual(list.screen(), [" Item 0", " Item 1", " Item 2"])

  const table = createTestApp({
    mouse: true,
    columns: 20,
    rows: 4,
    view: (frame: Frame) =>
      Table.Root(frame, { id: "table", columns: [{ label: "Name" }], rows }, (root) =>
        Table.Content(root, frame.rect),
      ),
  })
  table.wheel(1, 1, "down")
  table.wheel(1, 1, "down")
  assert.deepEqual(table.screen(), ["Name", "Row 6", "Row 7", "Row 8"])
  table.press("home")
  assert.deepEqual(table.screen(), ["Name", "Row 0", "Row 1", "Row 2"])

  const treeApp = createTestApp({
    mouse: true,
    columns: 20,
    rows: 3,
    view: (frame: Frame) =>
      Tree.Root(frame, { id: "tree", items: tree }, (root) => Tree.Content(root, frame.rect)),
  })
  treeApp.wheel(1, 1, "down")
  treeApp.wheel(1, 1, "down")
  assert.deepEqual(treeApp.screen(), ["  Item 6", "  Item 7", "  Item 8"])
  treeApp.press("home")
  assert.deepEqual(treeApp.screen(), ["  Item 0", "  Item 1", "  Item 2"])
})
