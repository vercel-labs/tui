import assert from "node:assert/strict"
import { test } from "node:test"
import {
  createResize,
  type Frame,
  type Key,
  type KeyName,
  type Mouse,
  type Rect,
} from "../src/index.ts"

function key(name: KeyName, extra: { shift?: boolean; ctrl?: boolean; alt?: boolean } = {}): Key {
  return {
    name,
    text: "",
    base: name,
    event: "press",
    ctrl: extra.ctrl === true,
    alt: extra.alt === true,
    shift: extra.shift === true,
    alone: true,
  }
}

function mouseKey(action: Mouse["action"], x: number, y: number): Key {
  return {
    name: "mouse",
    text: "",
    base: "mouse",
    event: "press",
    ctrl: false,
    alt: false,
    shift: false,
    alone: true,
    mouse: { action, button: "left", x, y },
  }
}

function fakeFrame() {
  let handler: ((key: Key) => boolean) | null = null
  let onCancel: (() => void) | undefined
  const frame = {
    rect: { x: 0, y: 0, columns: 40, rows: 20 },
    capturePointer(next: (key: Key) => boolean, options?: { onCancel?: () => void }) {
      handler = next
      onCancel = options?.onCancel
    },
    releasePointer() {
      handler = null
    },
  } as unknown as Frame
  return {
    frame,
    move(pressed: Key) {
      return handler?.(pressed) ?? false
    },
    cancel() {
      onCancel?.()
    },
  }
}

function harness(
  edge: Parameters<typeof createResize>[0]["edge"],
  rect: Rect = { x: 2, y: 2, columns: 10, rows: 5 },
) {
  let current = rect
  const changes: Rect[] = []
  const commits: { rect: Rect; reason: string }[] = []
  const resize = createResize({
    rect: () => current,
    edge,
    bounds: () => ({ x: 0, y: 0, columns: 40, rows: 20 }),
    min: () => ({ columns: 2, rows: 2 }),
    max: () => ({ columns: 20, rows: 10 }),
    step: () => 1,
    largeStep: () => 5,
    onChange: (next) => {
      current = next
      changes.push(next)
    },
    onCommit: (next, details) => commits.push({ rect: next, reason: details.reason }),
  })
  return {
    resize,
    changes,
    commits,
    get rect() {
      return current
    },
  }
}

test("the east edge grows and shrinks with the arrows and Shift", () => {
  const run = harness("e")
  assert.equal(run.resize.keys(key("right")), true)
  assert.equal(run.rect.columns, 11)
  assert.equal(run.resize.keys(key("right", { shift: true })), true)
  assert.equal(run.rect.columns, 16)
  assert.equal(run.resize.keys(key("left")), true)
  assert.equal(run.rect.columns, 15)
  assert.deepEqual(
    run.commits.map((commit) => commit.reason),
    ["keyboard-step", "keyboard-step", "keyboard-step"],
  )
})

test("Alt with a key is left to the app, as the lists and grids leave it", () => {
  const run = harness("e")
  assert.equal(run.resize.keys(key("right", { alt: true })), false)
  assert.equal(run.resize.keys(key("home", { alt: true })), false)
  assert.deepEqual(run.rect, { x: 2, y: 2, columns: 10, rows: 5 }, "the edge stayed put")
  assert.deepEqual(run.changes, [])
  assert.deepEqual(run.commits, [])
  assert.equal(run.resize.keys(key("right")), true, "a plain arrow still resizes")
  assert.deepEqual(run.rect, { x: 2, y: 2, columns: 11, rows: 5 })
})

test("Ctrl with a key is left to the app, so a pane keeps Ctrl+Left and Ctrl+End", () => {
  const run = harness("e")
  assert.equal(run.resize.keys(key("right", { ctrl: true })), false)
  assert.equal(run.resize.keys(key("left", { ctrl: true })), false)
  assert.equal(run.resize.keys(key("home", { ctrl: true })), false)
  assert.equal(run.resize.keys(key("end", { ctrl: true })), false)
  assert.deepEqual(run.rect, { x: 2, y: 2, columns: 10, rows: 5 }, "the edge stayed put")
  assert.deepEqual(run.changes, [])
  assert.deepEqual(run.commits, [])
  assert.equal(
    run.resize.keys(key("right", { shift: true })),
    true,
    "Shift with a key still resizes",
  )
  assert.deepEqual(run.rect, { x: 2, y: 2, columns: 15, rows: 5 })
})

test("Home and End go to the minimum and maximum, and other axes are left alone", () => {
  const run = harness("e")
  assert.equal(run.resize.keys(key("home")), true)
  assert.equal(run.rect.columns, 2)
  assert.equal(run.resize.keys(key("end")), true)
  assert.equal(run.rect.columns, 20)
  assert.equal(run.resize.keys(key("up")), false)
  const rows = harness("s")
  assert.equal(rows.resize.keys(key("down")), true)
  assert.equal(rows.rect.rows, 6)
})

test("the west and north edges keep their opposite edge in place", () => {
  const west = harness("w")
  west.resize.keys(key("left"))
  assert.deepEqual(west.rect, { x: 1, y: 2, columns: 11, rows: 5 })
  west.resize.keys(key("right", { shift: true }))
  assert.deepEqual(west.rect, { x: 6, y: 2, columns: 6, rows: 5 })
  const north = harness("n")
  north.resize.keys(key("up"))
  assert.deepEqual(north.rect, { x: 2, y: 1, columns: 10, rows: 6 })
})

test("dividers resize their one axis", () => {
  const horizontal = harness("divider-x")
  horizontal.resize.keys(key("right"))
  assert.equal(horizontal.rect.columns, 11)
  const vertical = harness("divider-y")
  vertical.resize.keys(key("down"))
  assert.equal(vertical.rect.rows, 6)
})

test("a drag resizes, commits on release, and clamps to the min and max", () => {
  const run = harness("e")
  const frame = fakeFrame()
  assert.equal(run.resize.mouse(mouseKey("press", 12, 3), frame.frame), true)
  frame.move(mouseKey("drag", 15, 3))
  assert.equal(run.rect.columns, 13)
  frame.move(mouseKey("drag", 100, 3))
  assert.equal(run.rect.columns, 20)
  frame.move(mouseKey("release", 100, 3))
  assert.deepEqual(run.commits, [
    { rect: { x: 2, y: 2, columns: 20, rows: 5 }, reason: "pointer-release" },
  ])
  assert.equal(run.resize.isResizing(), false)
})

test("Home and End reach the limits on west and north edges", () => {
  const west = harness("w", { x: 20, y: 2, columns: 10, rows: 5 })
  west.resize.keys(key("home"))
  assert.equal(west.rect.columns, 2)
  west.resize.keys(key("end"))
  assert.equal(west.rect.columns, 20)
  const north = harness("n", { x: 2, y: 10, columns: 10, rows: 5 })
  north.resize.keys(key("home"))
  assert.equal(north.rect.rows, 2)
  north.resize.keys(key("end"))
  assert.equal(north.rect.rows, 10)
})

test("an omitted bounds uses the frame rectangle", () => {
  const run = createResize({
    rect: () => ({ x: 5, y: 5, columns: 10, rows: 5 }),
    edge: "e",
    onChange: () => {},
  })
  const frame = fakeFrame()
  run.mouse(mouseKey("press", 15, 6), frame.frame)
  frame.move(mouseKey("drag", 100, 6))
  assert.equal(run.draft().columns, 35)
})

test("a change that onChange cancels is not kept as the draft", () => {
  let current = { x: 2, y: 2, columns: 10, rows: 5 }
  const commits: Rect[] = []
  const resize = createResize({
    rect: () => current,
    edge: "e",
    bounds: () => ({ x: 0, y: 0, columns: 40, rows: 20 }),
    onChange: (next, details) => {
      if (next.columns > 12) {
        details.cancel()
        return
      }
      current = next
    },
    onCommit: (next) => commits.push(next),
  })
  const frame = fakeFrame()
  resize.mouse(mouseKey("press", 12, 3), frame.frame)
  frame.move(mouseKey("drag", 18, 3))
  assert.deepEqual(resize.draft(), { x: 2, y: 2, columns: 10, rows: 5 })
  frame.move(mouseKey("release", 18, 3))
  assert.equal(commits.length, 0)
})

test("a canceled drag restores the rect without a commit", () => {
  const run = harness("e")
  const frame = fakeFrame()
  run.resize.mouse(mouseKey("press", 12, 3), frame.frame)
  frame.move(mouseKey("drag", 18, 3))
  assert.equal(run.rect.columns, 16)
  frame.cancel()
  assert.deepEqual(run.rect, { x: 2, y: 2, columns: 10, rows: 5 })
  assert.equal(run.commits.length, 0)
  assert.equal(run.resize.isResizing(), false)
})

test("bounds keep a growing edge inside the frame", () => {
  const run = harness("e", { x: 30, y: 2, columns: 5, rows: 5 })
  run.resize.keys(key("end"))
  assert.deepEqual(run.rect, { x: 30, y: 2, columns: 10, rows: 5 })
})
