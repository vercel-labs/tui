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

function key(name: KeyName, extra: { shift?: boolean } = {}): Key {
  return {
    name,
    text: "",
    base: name,
    event: "press",
    ctrl: false,
    alt: false,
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
    capturePointer(next: (key: Key) => boolean, options?: { onCancel?: () => void }) {
      handler = next
      onCancel = options?.onCancel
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
