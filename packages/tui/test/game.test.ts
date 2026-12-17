import assert from "node:assert/strict"
import { test } from "node:test"
import {
  createCamera,
  createFixedStep,
  createSprite,
  createTestApp,
  createTilemap,
  drawSprite,
  drawTilemap,
  Hit,
  lerp,
  moveBody,
  overlaps,
  type Rect,
  type Tile,
  touches,
} from "../src/index.ts"

const ROOM = ["#######", "#.....#", "#..*..#", "#.....#", "#######"]
const tiles: Record<string, Tile> = { "#": { solid: true, fg: "#888888" }, ".": { char: " " } }

const stepApp = (rate: number, most?: number) => {
  const fixed = createFixedStep(() => {}, { rate, most })
  const clock = { at: -1 }
  const app = createTestApp({
    columns: 2,
    rows: 1,
    view: (frame) => {
      frame.time = clock.at === -1 ? frame.time : clock.at
      fixed.update(frame)
    },
  })
  return { fixed, clock, advance: (ms: number) => app.advance(ms) }
}

const drawn = (art: string[], rect: Rect, [columns, rows]: [number, number]) => {
  const camera = createCamera()
  camera.x = rect.x
  camera.y = rect.y
  const app = createTestApp({
    columns,
    rows,
    view: (frame) => {
      drawTilemap(frame, createTilemap(art, tiles), rect, camera)
    },
  })
  return app.screen()
}

test("a sprite draws its art at a rounded cell, and a space shows what's under it", () => {
  const ship = createSprite([" ^ ", "<r>"], { r: { char: "█", fg: "#ff0000" } })
  assert.equal(ship.columns, 3)
  assert.equal(ship.rows, 2)
  const app = createTestApp({
    columns: 6,
    rows: 3,
    view: (frame) => {
      frame.cells.chars.fill(".".codePointAt(0) ?? 0)
      drawSprite(frame, ship, 1.4, 0.6)
    },
  })
  assert.equal(app.screen()[0], "......")
  assert.equal(app.screen()[1], "..^...")
  assert.equal(app.screen()[2], ".<█>..")
  assert.equal(app.cell(2, 2).fg, "#ff0000")
})

test("a sprite is clipped to its rect, and leaves out characters that aren't one cell wide", () => {
  const art = createSprite(["a😀b"])
  const app = createTestApp({
    columns: 6,
    rows: 1,
    view: (frame) => {
      drawSprite(frame, art, -1, 0)
      drawSprite(frame, art, 3, 0, { x: 0, y: 0, columns: 5, rows: 1 })
    },
  })
  assert.equal(app.screen()[0], " b a")
})

test("a tilemap draws what the camera sees, and the camera stays inside the map", () => {
  const map = createTilemap(ROOM, tiles)
  const camera = createCamera()
  camera.follow(5, 3, 4, 3, map)
  assert.deepEqual([camera.x, camera.y], [3, 2])
  camera.follow(0, 0, 4, 3, map)
  assert.deepEqual([camera.x, camera.y], [0, 0])
  camera.follow(3, 2, 20, 20, map)
  assert.deepEqual([camera.x, camera.y], [0, 0])
  camera.follow(NaN, 2, 4, 3, map)
  camera.follow(3, Infinity, 4, 3, map)
  assert.deepEqual([camera.x, camera.y], [0, 0])
  const app = createTestApp({
    columns: 4,
    rows: 3,
    view: (frame) => {
      camera.follow(3, 3, 4, 3, map)
      drawTilemap(frame, map, frame.rect, camera)
    },
  })
  assert.deepEqual(app.screen(), ["  *", "", "####"])
  assert.equal(app.cell(0, 2).fg, "#888888")
})

test("a tilemap finds, reads and changes its tiles, and is solid outside", () => {
  const map = createTilemap(ROOM, tiles)
  assert.deepEqual(map.find("*"), [{ x: 3, y: 2 }])
  assert.deepEqual(map.find("?"), [])
  assert.equal(map.get(3.7, 2.2), "*")
  assert.equal(map.get(-1, 0), "")
  map.set(3, 2, ".")
  map.set(99, 99, "*")
  assert.equal(map.get(3, 2), ".")
  assert.equal(map.solid(0, 0), true)
  assert.equal(map.solid(1, 1), false)
  assert.equal(map.solid(-1, 2), true)
  assert.equal(map.solid(7, 2), true)
  assert.equal(map.get(NaN, 2), "")
  assert.equal(map.solid(NaN, 2), true)
})

test("boxes overlap only when they share some area", () => {
  const a = { x: 0, y: 0, columns: 2, rows: 2 }
  assert.equal(overlaps(a, { x: 1.5, y: 1.5, columns: 1, rows: 1 }), true)
  assert.equal(overlaps(a, { x: 2, y: 0, columns: 1, rows: 1 }), false)
  assert.equal(overlaps(a, { x: 0, y: -1, columns: 1, rows: 1 }), false)
})

test("a body stops flush against walls, and says which side it hit", () => {
  const map = createTilemap(ROOM, tiles)
  const body = { x: 2, y: 2, columns: 1, rows: 1 }
  assert.equal(moveBody(map, body, 1.25, 0), 0)
  assert.equal(body.x, 3.25)
  assert.equal(moveBody(map, body, 10, 0), Hit.right)
  assert.equal(body.x, 5)
  assert.equal(moveBody(map, body, -10, 0), Hit.left)
  assert.equal(body.x, 1)
  assert.equal(moveBody(map, body, 0, 5), Hit.bottom)
  assert.equal(body.y, 3)
  assert.equal(moveBody(map, body, 3, -0.4), 0)
  assert.equal(moveBody(map, body, 0, -9), Hit.top)
  assert.equal(body.y, 1)
  // Both at once, into the corner.
  assert.equal(moveBody(map, body, 9, 9), Hit.right | Hit.bottom)
  assert.deepEqual([body.x, body.y], [5, 3])
  assert.equal(touches(map, { x: 2.5, y: 2, columns: 1, rows: 1 }, "*"), true)
  assert.equal(touches(map, { x: 1, y: 1, columns: 1, rows: 1 }, "*"), false)
})

test("a fast body doesn't pass through a thin wall", () => {
  const map = createTilemap(["#...#...#"], tiles)
  const body = { x: 1, y: 0, columns: 1, rows: 1 }
  assert.equal(moveBody(map, body, 40, 0), Hit.right)
  assert.equal(body.x, 3)
})

test("a body whose move or box isn't a number stays put, and a huge move stops at the edge", () => {
  const map = createTilemap(ROOM, tiles)
  const body = { x: 2, y: 2, columns: 1, rows: 1 }
  for (const [dx, dy] of [
    [NaN, 0],
    [0, Infinity],
    [-Infinity, NaN],
  ]) {
    assert.equal(moveBody(map, body, dx, dy), 0)
  }
  assert.equal(moveBody(map, { x: 2, y: 2, columns: NaN, rows: 1 }, 1e16, 1e16), 0)
  assert.deepEqual([body.x, body.y], [2, 2])
  assert.equal(moveBody(map, body, 1e16, 0), Hit.right)
  assert.equal(body.x, 5)
  assert.equal(moveBody(map, body, -1e16, -1e16), Hit.left | Hit.top)
  assert.deepEqual([body.x, body.y], [1, 1])
})

test("a box with no cell under it, or one the map can't hold, moves as far as it likes", () => {
  const map = createTilemap(ROOM, tiles)
  const flat = { x: -5, y: 0, columns: 1, rows: 0 }
  assert.equal(moveBody(map, flat, 0.5, 0), 0)
  assert.equal(flat.x, -4.5)
  const reversed = { x: 1e16, y: 0, columns: -1e16, rows: 1 }
  assert.equal(moveBody(map, reversed, 1e16, 0), 0)
  assert.equal(reversed.x, 2e16)
  const tiny = { x: 0, y: 0, columns: 1e-7, rows: 1 }
  assert.equal(moveBody(createTilemap(["."], { ".": {} }), tiny, 1e16, 0), Hit.right)
  assert.ok(Math.abs(tiny.x - (1 - 1e-7)) < 1e-12)
})

test("a box the map can't hold is read only where the map is", () => {
  const map = createTilemap(ROOM, tiles)
  assert.equal(touches(map, { x: -100, y: 2, columns: 200, rows: 1 }, "*"), true)
  assert.equal(touches(map, { x: 0, y: 0, columns: Infinity, rows: 1 }, "*"), false)
  assert.equal(touches(map, { x: 0, y: 0, columns: NaN, rows: 1 }, "*"), false)
  assert.equal(touches(map, { x: 0, y: 0, columns: 0, rows: 0 }, ""), false)
})

test("a fixed step ticks at its rate whatever the frames, and keeps an app without fps drawing", () => {
  let ticks = 0
  let seconds = 0
  const fixed = createFixedStep(
    (step) => {
      ticks++
      seconds = step
    },
    { rate: 50 },
  )
  let alpha = -1
  const app = createTestApp({
    columns: 4,
    rows: 1,
    view: (frame) => {
      alpha = fixed.update(frame)
    },
  })
  assert.equal(ticks, 0)
  app.advance(10)
  assert.equal(ticks, 0)
  assert.ok(Math.abs(alpha - 0.5) < 1e-9)
  app.advance(35)
  assert.equal(ticks, 2)
  assert.equal(seconds, 0.02)
  assert.ok(Math.abs(alpha - 0.25) < 1e-9)
  assert.equal(fixed.ticks, 2)
  // A stall catches up at most 250 ms.
  app.advance(5000)
  assert.equal(ticks, 2 + 12)
  fixed.reset()
  assert.equal(fixed.alpha, 0)
  app.advance(1000)
  assert.equal(ticks, 14)
  app.advance(20)
  assert.equal(ticks, 15)
})

test("lerp is between its ends", () => {
  assert.equal(lerp(2, 4, 0), 2)
  assert.equal(lerp(2, 4, 0.5), 3)
  assert.equal(lerp(2, 4, 1), 4)
})

test("a fixed step falls back to 60 a second and 250 ms when its options can't be used", () => {
  for (const rate of [NaN, Infinity, -Infinity, 0, -60]) {
    const run = stepApp(rate)
    run.advance(20)
    assert.equal(run.fixed.ticks, 1)
    assert.ok(Math.abs(run.fixed.alpha - 0.2) < 1e-9)
  }
  for (const most of [NaN, Infinity, -Infinity, -5]) {
    const run = stepApp(50, most)
    run.advance(5000)
    assert.equal(run.fixed.ticks, 12)
    assert.ok(Math.abs(run.fixed.alpha - 0.5) < 1e-9)
  }
  const fast = stepApp(2000)
  fast.advance(100)
  assert.equal(fast.fixed.ticks, 100)
})

test("a fixed step runs 1000 ticks at most, however long a pause it catches up", () => {
  const capped = stepApp(60, 1e6)
  capped.advance(1e16)
  assert.ok(capped.fixed.ticks === 1000 && capped.fixed.alpha >= 0 && capped.fixed.alpha < 1e-9)
  const carry = stepApp(60, 1e6)
  carry.clock.at = 16.66666666666
  carry.advance(15)
  assert.equal(carry.fixed.ticks, 0)
  assert.ok(carry.fixed.alpha > 0.99 && carry.fixed.alpha < 1)
  carry.clock.at = 1e6
  carry.advance(15)
  assert.ok(carry.fixed.ticks <= 1000 && carry.fixed.alpha >= 0 && carry.fixed.alpha < 1)
})

test("a fixed step keeps its clock when a frame's time isn't a number", () => {
  const run = stepApp(50)
  run.advance(10)
  assert.equal(run.fixed.alpha, 0.5)
  run.clock.at = NaN
  run.advance(10)
  assert.equal(run.fixed.alpha, 0.5)
  run.clock.at = 30
  run.advance(20)
  assert.equal(run.fixed.ticks, 1)
  assert.equal(run.fixed.alpha, 0.5)
})

test("a tilemap stops a far-off view at the map's last column and row", () => {
  const across = { x: -1e16, y: 0, columns: 2e16, rows: 2 }
  assert.deepEqual(drawn(["abc", "def"], across, [4, 2]), ["abc", "def"])
  assert.deepEqual(drawn(["a", "b"], across, [4, 2]), ["a", "b"])
  const down = { x: 0, y: -1e16, columns: 3, rows: 2e16 }
  assert.deepEqual(drawn(["abc", "def", "ghi"], down, [3, 4]), ["abc", "def", "ghi", ""])
  assert.deepEqual(drawn(["abc"], down, [3, 4]), ["abc", "", "", ""])
})

test("a tilemap draws only what its screen holds, and nothing through a view that isn't a size", () => {
  assert.deepEqual(drawn(ROOM, { x: 0, y: 0, columns: 1e16, rows: 1e16 }, [4, 2]), ["####", "#"])
  assert.deepEqual(drawn(ROOM, { x: 0, y: 0, columns: Infinity, rows: 2 }, [4, 2]), ["", ""])
})
