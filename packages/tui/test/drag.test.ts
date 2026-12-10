import assert from "node:assert/strict"
import { test } from "node:test"
import {
  createDrag,
  createTestApp,
  definePrimitive,
  type Frame,
  type Key,
  type Mouse,
  text,
} from "../src/index.ts"

function mouseKey(
  action: Mouse["action"],
  x: number,
  y: number,
  button: Mouse["button"] = "left",
): Key {
  return {
    name: "mouse",
    text: "",
    base: "mouse",
    event: "press",
    ctrl: false,
    alt: false,
    shift: false,
    alone: true,
    mouse: { action, button, x, y },
  }
}

function escapeKey(): Key {
  return {
    name: "escape",
    text: "",
    base: "escape",
    event: "press",
    ctrl: false,
    alt: false,
    shift: false,
    alone: true,
  }
}

function fakeFrame() {
  const frame = { captureKey: null, pointerRoot: "", pointer: { x: -1, y: -1 } } as unknown as Frame
  return {
    frame,
    move(key: Key) {
      return (frame.captureKey?.(key) ?? 0) !== 0
    },
    capturing() {
      return frame.captureKey !== null
    },
  }
}

test("a press starts a drag and a release ends it", () => {
  const starts: string[] = []
  const moves: string[] = []
  const ends: string[] = []
  const run = fakeFrame()
  const drag = createDrag({
    onStart: () => {
      starts.push("start")
      return true
    },
    onMove: (sample) => moves.push(`${sample.dx},${sample.dy}`),
    onEnd: (_sample, canceled) => ends.push(String(canceled)),
  })
  assert.equal(drag.mouse(mouseKey("press", 2, 3), run.frame), true)
  assert.deepEqual(starts, ["start"])
  assert.equal(drag.isDragging(), true)
  run.move(mouseKey("drag", 5, 4))
  assert.deepEqual(moves, ["3,1"])
  run.move(mouseKey("release", 6, 4))
  assert.deepEqual(ends, ["false"])
  assert.equal(drag.isDragging(), false)
  assert.equal(run.capturing(), false, "a release releases the pointer")
})

test("a threshold delays the start and the moves until it is passed", () => {
  const starts: string[] = []
  const moves: string[] = []
  const run = fakeFrame()
  const drag = createDrag({
    threshold: 2,
    onStart: () => {
      starts.push("start")
    },
    onMove: (sample) => moves.push(`${sample.dx},${sample.dy}`),
  })
  drag.mouse(mouseKey("press", 0, 0), run.frame)
  assert.deepEqual(starts, [])
  run.move(mouseKey("drag", 1, 0))
  assert.deepEqual(starts, [])
  run.move(mouseKey("drag", 2, 0))
  assert.deepEqual(starts, ["start"])
  assert.deepEqual(moves, ["2,0"])
  run.move(mouseKey("drag", 4, 1))
  assert.deepEqual(moves, ["2,0", "4,1"])
})

test("a refused start ends the drag canceled", () => {
  const ended: boolean[] = []
  const run = fakeFrame()
  const drag = createDrag({
    onStart: () => false,
    onMove: () => {},
    onEnd: (_sample, canceled) => ended.push(canceled),
  })
  drag.mouse(mouseKey("press", 1, 1), run.frame)
  assert.deepEqual(ended, [true])
  assert.equal(drag.isDragging(), false)
  assert.equal(run.capturing(), false, "a refused start releases the pointer")
})

test("Escape cancels through pointer capture, and cancel ends an active drag", () => {
  const ended: boolean[] = []
  const run = fakeFrame()
  const drag = createDrag({
    cancelOnEscape: true,
    onMove: () => {},
    onEnd: (_sample, canceled) => ended.push(canceled),
  })
  drag.mouse(mouseKey("press", 0, 0), run.frame)
  assert.equal(run.capturing(), true)
  run.move(escapeKey())
  assert.deepEqual(ended, [true])
  assert.equal(run.capturing(), false, "Escape releases the pointer")
  const second = fakeFrame()
  const other = createDrag({ onMove: () => {}, onEnd: (_sample, canceled) => ended.push(canceled) })
  other.mouse(mouseKey("press", 0, 0), second.frame)
  other.cancel()
  assert.deepEqual(ended, [true, true])
  assert.equal(second.capturing(), false)
})

test("a non-left press, a wheel, or a second press is not a drag", () => {
  const run = fakeFrame()
  const drag = createDrag({ onMove: () => {} })
  assert.equal(drag.mouse(mouseKey("press", 0, 0, "right"), run.frame), false)
  assert.equal(drag.mouse(mouseKey("scroll-down", 0, 0, "none"), run.frame), false)
  assert.equal(drag.mouse(mouseKey("press", 0, 0), run.frame), true)
  assert.equal(drag.mouse(mouseKey("press", 1, 0), run.frame), false)
})

test("a release from another button leaves a left drag active until left is released", () => {
  const drags: Array<ReturnType<typeof createDrag>> = []
  const ends: Array<{ button: string; canceled: boolean }> = []
  const DragBox = definePrimitive({
    name: "drag-other-button",
    state: () => ({}),
    api: () => {
      const drag = createDrag({
        onMove: () => {},
        onEnd: (sample, canceled) =>
          ends.push({ button: sample.key.mouse?.button ?? "", canceled }),
      })
      drags.push(drag)
      return { drag }
    },
    slots: (slot, Root) => {
      const Content = slot("content", {
        focusable: true,
        mouse: (key, part) => part.api.drag.mouse(key, part.frame),
        draw: (part) => text(part.frame, part.rect.x, part.rect.y, "drag"),
      })
      return { Root, Content }
    },
  })
  const app = createTestApp({
    mouse: true,
    columns: 20,
    rows: 2,
    view: (frame) =>
      DragBox.Root(frame, { id: "box" }, (root) => DragBox.Content(root, frame.rect)),
  })
  app.input("\x1b[<0;2;1M")
  app.input("\x1b[<32;5;1M")
  app.input("\x1b[<2;5;1M")
  app.input("\x1b[<2;5;1m")
  assert.equal(drags[0]?.isDragging(), true, "the right release leaves the left drag active")
  assert.deepEqual(ends, [])
  app.input("\x1b[<0;5;1m")
  assert.equal(drags[0]?.isDragging(), false, "the left release ends the drag")
  assert.deepEqual(ends, [{ button: "left", canceled: false }])
})

test("a primitive can wire createDrag into a part's mouse handler", () => {
  const moves: string[] = []
  const DragBox = definePrimitive({
    name: "drag-box",
    state: () => ({}),
    api: () => ({
      drag: createDrag({
        onMove: (sample) => moves.push(`${sample.dx},${sample.dy}`),
      }),
    }),
    slots: (slot, Root) => {
      const Content = slot("content", {
        focusable: true,
        mouse: (key, part) => part.api.drag.mouse(key, part.frame),
        draw: (part) => text(part.frame, part.rect.x, part.rect.y, "drag"),
      })
      return { Root, Content }
    },
  })
  const app = createTestApp({
    mouse: true,
    columns: 20,
    rows: 2,
    view: (frame) =>
      DragBox.Root(frame, { id: "box" }, (root) => DragBox.Content(root, frame.rect)),
  })
  app.input("\x1b[<0;3;2M")
  app.input("\x1b[<32;6;2M")
  app.input("\x1b[<0;6;2m")
  assert.deepEqual(moves, ["3,0"])
})
