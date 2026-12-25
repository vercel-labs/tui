import assert from "node:assert/strict"
import { test } from "node:test"
import { createAgent } from "../src/agent/agent.ts"
import { createTestApp, Table, type TableRow } from "../src/index.ts"

const columns = [
  { label: "Name" },
  { label: "Status", width: 8 },
  { label: "Took", width: 5, align: "right" as const },
]
const rows: TableRow[] = [
  { value: "a", cells: ["lint", "passed", "3s"] },
  { value: "b", cells: ["test-unit-and-integration", "failed", "41s"] },
  { value: "c", cells: ["build", "running", ""] },
]

test("a table lays its columns out in its width, scrolls, and picks a row", () => {
  const picked: string[] = []
  const app = createTestApp({
    columns: 26,
    rows: 3,
    view: (frame) =>
      Table.Root(
        frame,
        { id: "runs", columns, rows, onValueChange: (value) => picked.push(value) },
        (root) => Table.Content(root, frame.rect),
      ),
  })
  assert.deepEqual(app.screen(), [
    "Name        Status    Took",
    "lint        passed      3s",
    "test-unit-… failed     41s",
  ])
  app.press("end")
  assert.deepEqual(app.screen().slice(1), ["test-unit-… failed     41s", "build       running"])
  app.press("enter")
  app.press("home")
  app.press("t")
  app.press(" ")
  assert.deepEqual(picked, ["c", "b"])
})

test("an agent picks a row by its value", () => {
  const app = createTestApp({
    columns: 30,
    rows: 4,
    view: (frame) =>
      Table.Root(frame, { id: "runs", columns, rows }, (root) => Table.Content(root, frame.rect)),
  })
  const agent = createAgent(app)
  assert.equal(agent.act({ steps: [{ ref: "runs", action: "select", args: ["b"] }] }).ok, true)
  const table = agent.snapshot().components[0]
  assert.equal(table?.state.value, "b")
  assert.equal(table?.items[1]?.label, "test-unit-and-integration · failed · 41s")
})

test("a table fits its cells at the frame's ambiguous character width", () => {
  const ambiguousRows: TableRow[] = [
    { value: "a", cells: ["ΩΩ", "4528"] },
    { value: "b", cells: ["ΩΩΩΩΩΩ", "4528"] },
  ]
  const app = createTestApp({
    columns: 11,
    rows: 3,
    view: (frame) =>
      Table.Root(
        frame,
        {
          id: "ohms",
          columns: [{ label: "Name" }, { label: "Value", align: "right" }],
          rows: ambiguousRows,
        },
        (root) => Table.Content(root, frame.rect),
      ),
  })
  // Ambiguous characters one column wide: every cell fits its column.
  assert.deepEqual(app.screen(), ["Name  Value", "ΩΩ     4528", "ΩΩΩΩ…  4528"])
  // Two columns wide, the cells still fit: the padding is measured as the cells draw it.
  app.frame.cells.ambiguousWidth = 2
  app.frame.redraw()
  assert.deepEqual(app.screen(), ["Name  Value", "ΩΩ   4528", "Ω…   4528"])
})

test("typeahead reads each row's label once, so a miss on a large table stays quick", () => {
  const many: TableRow[] = []
  for (let index = 0; index < 20000; index++) {
    many.push({ value: `r${index}`, cells: [`Row ${index}`, "x"] })
  }
  const app = createTestApp({
    columns: 20,
    rows: 5,
    view: (frame) =>
      Table.Root(frame, { id: "many", columns: [{ label: "Name" }], rows: many }, (root) =>
        Table.Content(root, frame.rect),
      ),
  })
  const started = Date.now()
  app.press("z")
  const took = Date.now() - started
  assert.ok(took < 400, `a typed letter with no match took ${took}ms`)
})

test("Shift with a typed letter moves the highlight without extending the selection", () => {
  const picked: string[][] = []
  const app = createTestApp({
    columns: 30,
    rows: 4,
    view: (frame) =>
      Table.Root(
        frame,
        {
          id: "runs",
          columns,
          rows,
          selectionMode: "multiple",
          onSelectedValuesChange: (values) => picked.push([...values]),
        },
        (root) => Table.Content(root, frame.rect),
      ),
  })
  app.press("enter")
  assert.deepEqual(picked, [["a"]])
  app.press("shift+b")
  assert.deepEqual(picked, [["a"]], "typed letters only move the highlight")
})

test("rows added or removed in place are reached by the keys", () => {
  const live: TableRow[] = [
    { value: "a", cells: ["Alpha"] },
    { value: "b", cells: ["Bravo"] },
  ]
  const highlighted: string[] = []
  const app = createTestApp({
    columns: 20,
    rows: 3,
    view: (frame) =>
      Table.Root(
        frame,
        {
          id: "live",
          columns: [{ label: "Name" }],
          rows: live,
          onHighlight: (value) => highlighted.push(value),
        },
        (root) => Table.Content(root, frame.rect),
      ),
  })
  live.push({ value: "c", cells: ["Charlie"] })
  app.press("end")
  assert.equal(highlighted.at(-1), "c", "a row added in place is reached")
  live.splice(1, 1)
  app.press("home")
  app.press("end")
  assert.equal(highlighted.at(-1), "c", "a row removed in place is gone")
  live.pop()
  app.press("home")
  app.press("end")
  assert.equal(highlighted.at(-1), "a")
})

test("Shift with Ctrl+N extends the selection, because it is still a navigation key", () => {
  const picked: string[][] = []
  const app = createTestApp({
    columns: 30,
    rows: 4,
    view: (frame) =>
      Table.Root(
        frame,
        {
          id: "runs",
          columns,
          rows,
          selectionMode: "multiple",
          onSelectedValuesChange: (values) => picked.push([...values]),
        },
        (root) => Table.Content(root, frame.rect),
      ),
  })
  app.press("enter")
  assert.deepEqual(picked, [["a"]])
  app.press("ctrl+shift+n")
  assert.deepEqual(picked, [["a"], ["a", "b"]], "Ctrl+N moves down, and Shift extends")
  app.press("ctrl+shift+p")
  assert.deepEqual(picked, [["a"], ["a", "b"], ["a"]], "Ctrl+P moves back up, shrinking it")
})

function highlightedApp(given: readonly TableRow[]) {
  const seen: string[] = []
  const app = createTestApp({
    columns: 16,
    rows: 4,
    view: (frame) =>
      Table.Root(
        frame,
        {
          id: "runs",
          columns: [{ label: "Name" }],
          rows: given,
          onHighlight: (value) => seen.push(value),
        },
        (root) => Table.Content(root, frame.rect),
      ),
  })
  return { app, seen }
}

test("typeahead matches a row's first cell, and its value when it has none", () => {
  const runs: TableRow[] = [
    { value: "run-a", cells: ["lint"] },
    { value: "deploy-me", cells: [] },
    { value: "run-c", cells: ["build"] },
  ]
  const byCell = highlightedApp(runs)
  byCell.app.press("l")
  assert.deepEqual(byCell.seen, ["run-a"])
  const byValue = highlightedApp(runs)
  byValue.app.press("d")
  assert.deepEqual(byValue.seen, ["deploy-me"])
})

test("typeahead tells duplicate row values apart by their first cell", () => {
  const runs: TableRow[] = [
    { value: "start", cells: ["Start"] },
    { value: "x", cells: ["Alpha"] },
    { value: "x", cells: ["Bravo"] },
  ]
  const byBravo = highlightedApp(runs)
  byBravo.app.press("b")
  assert.deepEqual(byBravo.seen, ["x"])
  const byAlpha = highlightedApp(runs)
  byAlpha.app.press("a")
  assert.deepEqual(byAlpha.seen, ["x"])
})

test("a table finds the highlight again after its rows move in place", () => {
  const runs: TableRow[] = [
    { value: "a", cells: ["alpha"] },
    { value: "b", cells: ["bravo"] },
    { value: "c", cells: ["charlie"] },
    { value: "d", cells: ["delta"] },
  ]
  const { app, seen } = highlightedApp(runs)
  app.press("down")
  app.press("down")
  assert.equal(seen.at(-1), "c")
  const moved = runs[1]
  runs[1] = runs[2]
  runs[2] = moved
  app.frame.redraw()
  app.settle()
  assert.deepEqual(app.screen(), ["Name", "alpha", "charlie", "bravo"])
  assert.equal(app.cell(1, 2).inverse, true)
  app.press("down")
  assert.equal(seen.at(-1), "b")
})

test("a table's selection reads rows changed in place", () => {
  const runs: TableRow[] = [
    { value: "a", cells: ["alpha"] },
    { value: "b", cells: ["bravo"] },
    { value: "c", cells: ["charlie"] },
    { value: "d", cells: ["delta"] },
  ]
  const changes: (readonly string[])[] = []
  const app = createTestApp({
    columns: 16,
    rows: 4,
    view: (frame) =>
      Table.Root(
        frame,
        {
          id: "runs",
          columns: [{ label: "Name" }],
          rows: runs,
          selectionMode: "multiple",
          onSelectedValuesChange: (values) => changes.push(values),
        },
        (root) => Table.Content(root, frame.rect),
      ),
  })
  app.press("down")
  app.press("space")
  assert.deepEqual(changes.at(-1), ["b"])
  runs[2] = { value: "renamed", cells: ["renamed"] }
  app.frame.redraw()
  app.settle()
  app.press("shift+down")
  assert.deepEqual(changes.at(-1), ["b", "renamed"])
})

test("a large table moves from its last row without walking it", () => {
  const runs: TableRow[] = Array.from({ length: 10000 }, (_, index) => ({
    value: `row-${index}`,
    cells: [`Row ${index}`],
  }))
  const { app, seen } = highlightedApp(runs)
  app.press("end")
  assert.equal(seen.at(-1), "row-9999")
  assert.deepEqual(app.screen(), ["Name", "Row 9997", "Row 9998", "Row 9999"])
  assert.equal(app.cell(1, 3).inverse, true)
  app.press("up")
  assert.equal(seen.at(-1), "row-9998")
  app.press("down")
  assert.equal(seen.at(-1), "row-9999")
  app.press("down")
  assert.equal(seen.at(-1), "row-0")
  assert.deepEqual(app.screen(), ["Name", "Row 0", "Row 1", "Row 2"])
})

test("a large table's typeahead reads only the labels it searches", () => {
  const reads = { cells: 0 }
  const runs: TableRow[] = Array.from({ length: 10000 }, (_, index) => {
    const cells = [`Row ${index}`]
    return {
      value: `row-${index}`,
      get cells() {
        reads.cells++
        return cells
      },
    }
  })
  const app = createTestApp({
    columns: 16,
    rows: 4,
    view: (frame) =>
      Table.Root(frame, { id: "runs", columns: [{ label: "Name" }], rows: runs }, (root) =>
        Table.Content(root, frame.rect),
      ),
  })
  reads.cells = 0
  app.press("r")
  assert.ok(reads.cells < 40, `${reads.cells} cell reads for a typed letter`)
  assert.equal(app.cell(1, 2).inverse, true)
})
