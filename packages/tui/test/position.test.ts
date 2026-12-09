import assert from "node:assert/strict"
import { test } from "node:test"
import { positionRect } from "../src/index.ts"

const bounds = { x: 0, y: 0, columns: 40, rows: 12 }
const anchor = { x: 10, y: 4, columns: 8, rows: 1 }

test("a popup opens below its anchor, lined up at the start", () => {
  assert.deepEqual(positionRect(anchor, { columns: 10, rows: 3 }, bounds), {
    rect: { x: 10, y: 5, columns: 10, rows: 3 },
    side: "bottom",
    align: "start",
    clipped: false,
  })
})

test("center and end align along the anchor's edge", () => {
  const center = positionRect(anchor, { columns: 10, rows: 3 }, bounds, { align: "center" })
  assert.equal(center.rect.x, 9)
  const end = positionRect(anchor, { columns: 10, rows: 3 }, bounds, { align: "end" })
  assert.equal(end.rect.x, 8)
  const offset = positionRect(anchor, { columns: 10, rows: 3 }, bounds, { alignOffset: 3 })
  assert.equal(offset.rect.x, 13)
})

test("it flips to the top when the bottom has no room", () => {
  const low = { x: 10, y: 9, columns: 8, rows: 1 }
  const placed = positionRect(low, { columns: 10, rows: 3 }, bounds)
  assert.equal(placed.side, "top")
  assert.deepEqual(placed.rect, { x: 10, y: 6, columns: 10, rows: 3 })
})

test("the side offset is the gap from the anchor", () => {
  const placed = positionRect(anchor, { columns: 10, rows: 2 }, bounds, { sideOffset: 2 })
  assert.equal(placed.rect.y, 7)
  const left = positionRect(anchor, { columns: 5, rows: 2 }, bounds, {
    side: "left",
    sideOffset: 1,
  })
  assert.equal(left.rect.x, 4)
  assert.equal(left.side, "left")
})

test("it shifts along the edge to stay inside the bounds", () => {
  const right = { x: 35, y: 4, columns: 4, rows: 1 }
  const placed = positionRect(right, { columns: 10, rows: 2 }, bounds)
  assert.equal(placed.rect.x, 30)
  assert.equal(placed.side, "bottom")
})

test("it keeps padding from the bounds", () => {
  const placed = positionRect(
    { x: 0, y: 0, columns: 4, rows: 1 },
    { columns: 10, rows: 3 },
    bounds,
    { padding: 2 },
  )
  assert.deepEqual(placed.rect, { x: 2, y: 2, columns: 10, rows: 3 })
  assert.equal(placed.side, "bottom")
})

test("a popup larger than the room shrinks to fit and says so", () => {
  const placed = positionRect(
    anchor,
    { columns: 100, rows: 100 },
    { x: 0, y: 0, columns: 20, rows: 10 },
  )
  assert.equal(placed.clipped, true)
  assert.equal(placed.rect.columns, 20)
  assert.equal(placed.rect.rows, 5)
})

test("shrink false keeps the requested size", () => {
  const placed = positionRect(
    anchor,
    { columns: 100, rows: 100 },
    { x: 0, y: 0, columns: 20, rows: 10 },
    { shrink: false },
  )
  assert.equal(placed.clipped, false)
  assert.equal(placed.rect.columns, 100)
  assert.equal(placed.rect.rows, 100)
})

test("flip false keeps the preferred side", () => {
  const low = { x: 10, y: 9, columns: 8, rows: 1 }
  const placed = positionRect(low, { columns: 10, rows: 3 }, bounds, { flip: false })
  assert.equal(placed.side, "bottom")
  assert.equal(placed.rect.y, 10)
})

test("an anchor inside the padding does not let a large popup cross the far padding", () => {
  const placed = positionRect(
    { x: 5, y: 0, columns: 4, rows: 1 },
    { columns: 10, rows: 6 },
    { x: 0, y: 0, columns: 20, rows: 10 },
    { padding: 2 },
  )
  assert.equal(placed.rect.y, 2)
  assert.equal(placed.rect.rows, 6)
  assert.equal(placed.rect.y + placed.rect.rows, 8)
})

test("shrink and shift off keep the requested side and gap when the popup is oversized", () => {
  const placed = positionRect(
    { x: 5, y: 5, columns: 4, rows: 1 },
    { columns: 10, rows: 10 },
    { x: 0, y: 0, columns: 20, rows: 20 },
    { side: "top", sideOffset: 1, flip: false, shrink: false, shift: false },
  )
  assert.equal(placed.side, "top")
  assert.equal(placed.rect.y, -6)
  assert.equal(placed.rect.rows, 10)
  assert.equal(placed.rect.y + placed.rect.rows, 4, "one row of gap above the anchor")
})

test("a point anchor has no size of its own", () => {
  const placed = positionRect({ x: 5, y: 2 }, { columns: 4, rows: 1 }, bounds)
  assert.deepEqual(placed.rect, { x: 5, y: 2, columns: 4, rows: 1 })
  const right = positionRect({ x: 5, y: 2 }, { columns: 4, rows: 1 }, bounds, {
    side: "right",
  })
  assert.deepEqual(right.rect, { x: 5, y: 2, columns: 4, rows: 1 })
})
