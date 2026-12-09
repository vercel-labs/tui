import assert from "node:assert/strict"
import { test } from "node:test"
import { createGridNavigation, type Key, type KeyName } from "../src/index.ts"

function key(name: KeyName, extra: { ctrl?: boolean; alt?: boolean } = {}): Key {
  return {
    name,
    text: "",
    base: name,
    event: "press",
    ctrl: extra.ctrl === true,
    alt: extra.alt === true,
    shift: false,
    alone: true,
  }
}

function grid(
  rows: number,
  columns: number,
  extra: {
    loopRows?: boolean
    loopColumns?: boolean
    wrapRow?: boolean
    page?: number
    disabled?: Set<string>
  } = {},
) {
  return createGridNavigation({
    rows: () => rows,
    columns: () => columns,
    loopRows: () => extra.loopRows === true,
    loopColumns: () => extra.loopColumns === true,
    wrapRow: () => extra.wrapRow === true,
    page: extra.page,
    isDisabled: (row, column) => extra.disabled?.has(`${row},${column}`) === true,
  })
}

test("the arrows move one cell and stop at the edges", () => {
  const cells = grid(3, 4)
  assert.deepEqual(cells.move({ row: 0, column: 0 }, key("right")), { row: 0, column: 1 })
  assert.deepEqual(cells.move({ row: 0, column: 1 }, key("down")), { row: 1, column: 1 })
  assert.deepEqual(cells.move({ row: 1, column: 1 }, key("left")), { row: 1, column: 0 })
  assert.deepEqual(cells.move({ row: 1, column: 1 }, key("up")), { row: 0, column: 1 })
  assert.equal(cells.move({ row: 0, column: 0 }, key("left")), null)
  assert.equal(cells.move({ row: 2, column: 3 }, key("right")), null)
  assert.equal(cells.move({ row: 0, column: 0 }, key("down", { alt: true })), null)
})

test("columns and rows wrap only when asked, and a wrap stays in its row or enters the next", () => {
  const columns = grid(3, 4, { loopColumns: true })
  assert.deepEqual(columns.move({ row: 1, column: 3 }, key("right")), { row: 1, column: 0 })
  const rows = grid(3, 4, { loopRows: true })
  assert.deepEqual(rows.move({ row: 2, column: 2 }, key("down")), { row: 0, column: 2 })
  assert.deepEqual(rows.move({ row: 0, column: 2 }, key("up")), { row: 2, column: 2 })
  const wrap = grid(3, 4, { wrapRow: true })
  assert.deepEqual(wrap.move({ row: 0, column: 3 }, key("right")), { row: 1, column: 0 })
  assert.deepEqual(wrap.move({ row: 1, column: 0 }, key("left")), { row: 0, column: 3 })
})

test("disabled cells are skipped in the direction of travel", () => {
  const cells = grid(2, 4, { disabled: new Set(["0,1", "0,2", "1,1"]) })
  assert.deepEqual(cells.move({ row: 0, column: 0 }, key("right")), { row: 0, column: 3 })
  assert.deepEqual(cells.move({ row: 1, column: 0 }, key("right")), { row: 1, column: 2 })
  assert.equal(cells.move({ row: 0, column: 3 }, key("right")), null)
})

test("the page keys move by pages and clamp at the ends", () => {
  const cells = grid(20, 3, { page: 5 })
  assert.deepEqual(cells.move({ row: 2, column: 1 }, key("pagedown")), { row: 7, column: 1 })
  assert.deepEqual(cells.move({ row: 2, column: 1 }, key("pageup")), { row: 0, column: 1 })
  assert.deepEqual(cells.move({ row: 18, column: 1 }, key("pagedown")), { row: 19, column: 1 })
})

test("Home and End move to a row's ends, and Ctrl with them to the grid's corners", () => {
  const cells = grid(3, 4)
  assert.deepEqual(cells.move({ row: 1, column: 2 }, key("home")), { row: 1, column: 0 })
  assert.deepEqual(cells.move({ row: 1, column: 2 }, key("end")), { row: 1, column: 3 })
  assert.deepEqual(cells.move({ row: 1, column: 2 }, key("home", { ctrl: true })), {
    row: 0,
    column: 0,
  })
  assert.deepEqual(cells.move({ row: 1, column: 2 }, key("end", { ctrl: true })), {
    row: 2,
    column: 3,
  })
  assert.equal(cells.move({ row: 1, column: 0 }, key("home")), null, "already there")
})

test("Ctrl+Home and Ctrl+End skip a fully disabled edge row", () => {
  const cells = grid(3, 3, {
    disabled: new Set(["0,0", "0,1", "0,2", "2,0", "2,1", "2,2"]),
  })
  assert.deepEqual(cells.move({ row: 1, column: 1 }, key("home", { ctrl: true })), {
    row: 1,
    column: 0,
  })
  assert.deepEqual(cells.move({ row: 1, column: 1 }, key("end", { ctrl: true })), {
    row: 1,
    column: 2,
  })
})

test("page keys skip a disabled page row and prefer the direction", () => {
  const down = grid(20, 2, { page: 10, disabled: new Set(["10,0", "19,0"]) })
  assert.deepEqual(down.move({ row: 0, column: 0 }, key("pagedown")), { row: 11, column: 0 })
  assert.deepEqual(down.move({ row: 18, column: 0 }, key("pagedown")), { row: 18, column: 0 })
  const up = grid(20, 2, { page: 10, disabled: new Set(["9,0"]) })
  assert.deepEqual(up.move({ row: 19, column: 0 }, key("pageup")), { row: 8, column: 0 })
})

test("an empty or fully disabled grid reports no move", () => {
  assert.equal(grid(0, 4).move({ row: 0, column: 0 }, key("down")), null)
  assert.equal(grid(2, 0).move({ row: 0, column: 0 }, key("right")), null)
  const all = grid(2, 2, { disabled: new Set(["0,0", "0,1", "1,0", "1,1"]) })
  assert.equal(all.move({ row: 0, column: 0 }, key("right")), null)
})
