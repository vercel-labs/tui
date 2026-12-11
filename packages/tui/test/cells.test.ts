import assert from "node:assert/strict"
import { test } from "node:test"
import { createCells, createStyles, drawBox, fill, rowText, write } from "../src/index.ts"

test("writes clip to the edge, and a wide character never splits", () => {
  const cells = createCells(5, 1)
  assert.equal(write(cells, 0, 0, "ab漢字"), 5, "after the space that took the cut-off half")
  assert.equal(rowText(cells, 0), "ab漢 ")
  write(cells, 4, 0, "漢")
  assert.equal(rowText(cells, 0), "ab漢 ", "the last column can't hold half of it")
})

test("overwriting half of a wide character clears the other half", () => {
  const cells = createCells(4, 1)
  write(cells, 0, 0, "漢字")
  write(cells, 1, 0, "x")
  assert.equal(rowText(cells, 0), " x字")
  write(cells, 2, 0, "y")
  assert.equal(rowText(cells, 0), " xy ")
})

test("control characters are drawn as symbols, never sent", () => {
  const cells = createCells(6, 1)
  write(cells, 0, 0, "a\x1b[2Jb")
  assert.equal(rowText(cells, 0), "a␛[2Jb")
})

test("emoji clusters live in one cell pair", () => {
  const cells = createCells(4, 1)
  write(cells, 0, 0, "👨‍👩‍👧!")
  assert.equal(rowText(cells, 0), "👨‍👩‍👧! ")
})

test("a box draws its border and title, and gives the inside", () => {
  const cells = createCells(12, 3)
  const styles = createStyles()
  const inside = drawBox(
    cells,
    { x: 0, y: 0, columns: 12, rows: 3 },
    { title: "Chat", style: styles.style({ dim: true }) },
  )
  write(cells, inside.x, inside.y, "hi", 0, inside.x + inside.columns)
  assert.deepEqual(
    [0, 1, 2].map((row) => rowText(cells, row)),
    ["╭ Chat ────╮", "│hi        │", "╰──────────╯"],
  )
  fill(cells, inside)
  assert.equal(rowText(cells, 1), "│          │")
})

test("a box draws each border style", () => {
  const expected = {
    single: ["┌───┐", "│   │", "└───┘"],
    double: ["╔═══╗", "║   ║", "╚═══╝"],
    heavy: ["┏━━━┓", "┃   ┃", "┗━━━┛"],
    ascii: ["+---+", "|   |", "+---+"],
  } as const
  for (const border of ["single", "double", "heavy", "ascii"] as const) {
    const cells = createCells(5, 3)
    const inside = drawBox(cells, { x: 0, y: 0, columns: 5, rows: 3 }, { border })
    assert.deepEqual(inside, { x: 1, y: 1, columns: 3, rows: 1 }, border)
    assert.deepEqual(
      [0, 1, 2].map((row) => rowText(cells, row)),
      expected[border],
      border,
    )
  }
})

test("a box title is cut to fit the top edge and never covers a corner", () => {
  const cells = createCells(10, 2)
  drawBox(cells, { x: 0, y: 0, columns: 10, rows: 2 }, { border: "single", title: "Conversation" })
  assert.equal(rowText(cells, 0), "┌ Conve… ┐")
  const wide = createCells(9, 2)
  drawBox(wide, { x: 0, y: 0, columns: 9, rows: 2 }, { border: "single", title: "漢字漢字" })
  assert.equal(rowText(wide, 0), "┌ 漢字… ┐")
  const narrow = createCells(4, 2)
  drawBox(narrow, { x: 0, y: 0, columns: 4, rows: 2 }, { border: "single", title: "Chat" })
  assert.equal(rowText(narrow, 0), "┌──┐", "no room for a title")
})

test("a box too small for a border draws nothing and has an empty inside", () => {
  const cells = createCells(4, 3)
  for (const rect of [
    { x: 1, y: 1, columns: 1, rows: 2 },
    { x: 1, y: 1, columns: 3, rows: 1 },
    { x: 1, y: 1, columns: 0, rows: 0 },
  ]) {
    assert.deepEqual(drawBox(cells, rect, { title: "Chat" }), { x: 1, y: 1, columns: 0, rows: 0 })
  }
  assert.deepEqual(
    [0, 1, 2].map((row) => rowText(cells, row)),
    ["    ", "    ", "    "],
  )
  const smallest = drawBox(cells, { x: 1, y: 1, columns: 2, rows: 2 }, { border: "ascii" })
  assert.deepEqual(smallest, { x: 2, y: 2, columns: 0, rows: 0 })
  assert.deepEqual(
    [0, 1, 2].map((row) => rowText(cells, row)),
    ["    ", " ++ ", " ++ "],
  )
})

test("a joined BMP pictograph takes two cells", () => {
  const cells = createCells(6, 1)
  write(cells, 0, 0, "❤‍❤x")
  assert.deepEqual(Array.from(cells.widths.subarray(0, 6)), [2, 0, 1, 1, 1, 1])
})
