import assert from "node:assert/strict"
import { test } from "node:test"
import {
  createTestApp,
  type Frame,
  Input,
  type InputProps,
  type Key,
  type Rect,
  Textarea,
} from "../src/index.ts"

interface Move {
  cursor: number
  reason: string
  source: string
  key: string | null
}

interface FieldApi {
  setCursor: (cursor: number) => boolean
  setValue: (value: string, cursor?: number) => void
  clear: () => boolean
}

const line: Rect = { x: 0, y: 0, columns: 12, rows: 1 }
const press = (x: number, y = 0) => `\x1b[<0;${x + 1};${y + 1}M`
const drag = (x: number, y = 0) => `\x1b[<32;${x + 1};${y + 1}M`
const release = (x: number, y = 0) => `\x1b[<0;${x + 1};${y + 1}m`

function input(props: InputProps, moves: Move[] = [], rect: Rect = line) {
  const ref: { api: FieldApi | null } = { api: null }
  const app = createTestApp({
    columns: 12,
    rows: 1,
    view: (frame: Frame) =>
      Input.Root(
        frame,
        {
          ...props,
          onCursorChange: (cursor, details) => {
            moves.push({
              cursor,
              reason: details.reason,
              source: details.source,
              key: details.key?.name ?? null,
            })
            props.onCursorChange?.(cursor, details)
          },
        },
        (root) => {
          ref.api = root.api
          Input.Field(root, rect)
        },
      ),
  })
  return { app, moves, ref }
}

function area(props: InputProps, moves: Move[] = [], rows = 3) {
  const rect: Rect = { x: 0, y: 0, columns: 10, rows }
  const ref: { api: FieldApi | null } = { api: null }
  const app = createTestApp({
    columns: 10,
    rows,
    mouse: true,
    view: (frame: Frame) =>
      Textarea.Root(
        frame,
        {
          selectable: true,
          ...props,
          onCursorChange: (cursor, details) => {
            moves.push({
              cursor,
              reason: details.reason,
              source: details.source,
              key: details.key?.name ?? null,
            })
            props.onCursorChange?.(cursor, details)
          },
        },
        (root) => {
          ref.api = root.api
          Textarea.Field(root, rect)
        },
      ),
  })
  return { app, moves, ref }
}

test("defaultCursor starts the caret where asked, and typing goes there", () => {
  const { app, moves } = input({ defaultValue: "hello", defaultCursor: 1 })
  assert.deepEqual(app.frame.cursor, { x: 1, y: 0 })
  app.type("E")
  assert.deepEqual(app.screen(), ["hEello"])
  assert.deepEqual(app.frame.cursor, { x: 2, y: 0 })
  assert.deepEqual(moves, [{ cursor: 2, reason: "input-change", source: "keyboard", key: "char" }])
})

test("defaultCursor is kept inside the value and on a whole character", () => {
  const cases = [
    { defaultValue: "hello", defaultCursor: 99, x: 5 },
    { defaultValue: "hello", defaultCursor: -2, x: 0 },
    { defaultValue: "e\u0301x", defaultCursor: 1, x: 0 },
    { defaultValue: "abc", defaultCursor: Number.NaN, x: 3 },
    { defaultValue: "abcd", defaultCursor: 2.7, x: 2 },
    { defaultValue: "", defaultCursor: 4, x: 0 },
  ]
  for (const { defaultValue, defaultCursor, x } of cases) {
    const { app } = input({ defaultValue, defaultCursor })
    assert.deepEqual(
      app.frame.cursor,
      { x, y: 0 },
      `${defaultCursor} in ${JSON.stringify(defaultValue)}`,
    )
  }
})

test("the arrows report the caret, and a canceled change leaves it where it was", () => {
  const { app, moves } = input({ defaultValue: "abc" })
  app.press("left")
  app.press("home")
  app.press("home")
  assert.deepEqual(moves, [
    { cursor: 2, reason: "cursor", source: "keyboard", key: "left" },
    { cursor: 0, reason: "cursor", source: "keyboard", key: "home" },
  ])
  const vetoed = input({
    defaultValue: "abc",
    onCursorChange: (_cursor, details) => details.cancel(),
  })
  vetoed.app.press("left")
  assert.deepEqual(vetoed.app.frame.cursor, { x: 3, y: 0 })
  assert.deepEqual(
    vetoed.moves.map((move) => move.cursor),
    [2],
  )
})

test("api.setCursor moves the caret as imperative and clear takes it to the start", () => {
  const { app, moves, ref } = input({ defaultValue: "hello" })
  assert.equal(ref.api?.setCursor(1), true)
  app.settle()
  assert.deepEqual(app.frame.cursor, { x: 1, y: 0 })
  assert.equal(ref.api?.setCursor(99), true)
  app.settle()
  assert.deepEqual(app.frame.cursor, { x: 5, y: 0 })
  ref.api?.setValue("hi")
  app.settle()
  assert.deepEqual(moves, [
    { cursor: 1, reason: "imperative", source: "programmatic", key: null },
    { cursor: 5, reason: "imperative", source: "programmatic", key: null },
    { cursor: 2, reason: "imperative", source: "programmatic", key: null },
  ])
  assert.equal(ref.api?.clear(), true)
  app.settle()
  assert.deepEqual(app.frame.cursor, { x: 0, y: 0 })
  assert.deepEqual(moves.at(-1), {
    cursor: 0,
    reason: "clear-press",
    source: "programmatic",
    key: null,
  })
})

test("a disabled or read-only field keeps its caret", () => {
  for (const props of [{ disabled: true }, { readOnly: true }]) {
    const { app, ref } = input({ defaultValue: "abc", ...props })
    assert.equal(ref.api?.setCursor(1), false)
    app.settle()
    assert.deepEqual(app.frame.cursor, null, `${JSON.stringify(props)} takes no caret`)
  }
})

test("a controlled cursor is where the prop says, and the callback reports the keys", () => {
  const state = { cursor: 1 }
  const moves: Move[] = []
  const app = createTestApp({
    columns: 12,
    rows: 1,
    view: (frame: Frame) =>
      Input.Root(
        frame,
        {
          defaultValue: "hello",
          cursor: state.cursor,
          onCursorChange: (cursor) => moves.push({ cursor, reason: "", source: "", key: null }),
        },
        (root) => Input.Field(root, frame.rect),
      ),
  })
  assert.deepEqual(app.frame.cursor, { x: 1, y: 0 })
  app.type("A")
  assert.deepEqual(moves.at(-1)?.cursor, 2, "the callback reports where the caret would go")
  assert.deepEqual(app.frame.cursor, { x: 1, y: 0 }, "and the prop keeps it where it was")
  state.cursor = 4
  app.frame.redraw()
  app.settle()
  assert.deepEqual(app.frame.cursor, { x: 4, y: 0 })
  app.press("end")
  assert.deepEqual(moves.at(-1)?.cursor, 6)
  assert.deepEqual(app.frame.cursor, { x: 4, y: 0 })
})

test("onKeyFirst takes a key before editing, and onKey hears it after", () => {
  const order: string[] = []
  const submitted: string[] = []
  const app = createTestApp({
    columns: 12,
    rows: 1,
    view: (frame: Frame) =>
      Input.Root(
        frame,
        {
          defaultValue: "ab",
          defaultCursor: 1,
          onSubmit: (value) => submitted.push(value),
          onKeyFirst: (key: Key) => {
            order.push(`first:${key.name}`)
            return key.name === "up" || key.name === "enter"
          },
          onKey: (key: Key) => {
            order.push(`last:${key.name}`)
            return key.name === "down"
          },
        },
        (root) => Input.Field(root, frame.rect),
      ),
  })
  app.press("up")
  app.press("enter")
  app.press("down")
  app.press("x")
  assert.deepEqual(order, ["first:up", "first:enter", "first:down", "last:down", "first:char"])
  assert.deepEqual(submitted, [], "onKeyFirst took Enter before onSubmit")
  assert.deepEqual(app.screen(), ["axb"])
})

test("a textarea's controlled caret counts across lines, and a click reports it", () => {
  const { app, moves, ref } = area({ defaultValue: "one\ntwo", defaultCursor: 5 })
  assert.deepEqual(app.frame.cursor, { x: 1, y: 1 })
  app.click(2, 1)
  assert.deepEqual(moves.at(-1), { cursor: 6, reason: "cursor", source: "mouse", key: "mouse" })
  app.press("up")
  assert.deepEqual(app.frame.cursor, { x: 2, y: 0 })
  assert.deepEqual(moves.at(-1), { cursor: 2, reason: "cursor", source: "keyboard", key: "up" })
  assert.equal(ref.api?.setCursor(4), true)
  app.settle()
  assert.deepEqual(app.frame.cursor, { x: 0, y: 1 })
})

test("a textarea's cursor prop moves the caret between rows", () => {
  const state = { cursor: 0 }
  const app = createTestApp({
    columns: 10,
    rows: 2,
    view: (frame: Frame) =>
      Textarea.Root(frame, { defaultValue: "one\ntwo", cursor: state.cursor }, (root) =>
        Textarea.Field(root, frame.rect),
      ),
  })
  assert.deepEqual(app.frame.cursor, { x: 0, y: 0 })
  state.cursor = 5
  app.frame.redraw()
  app.settle()
  assert.deepEqual(app.frame.cursor, { x: 1, y: 1 })
  app.type("X")
  assert.deepEqual(app.screen(), ["one", "tXwo"])
})

function highlighted(app: ReturnType<typeof createTestApp>, y = 0) {
  const cells = Array.from({ length: app.frame.rect.columns }, (_, x) => x)
  return cells.filter((x) => app.cell(x, y).bg === 8)
}

test("api.setCursor draws its caret and its cleared selection without onCursorChange", () => {
  const ref: { api: FieldApi | null } = { api: null }
  const app = createTestApp({
    columns: 12,
    rows: 1,
    view: (frame: Frame) =>
      Input.Root(frame, { defaultValue: "hello", selectable: true }, (root) => {
        ref.api = root.api
        Input.Field(root, frame.rect)
      }),
  })
  app.press("left")
  assert.deepEqual(app.frame.cursor, { x: 4, y: 0 })
  ref.api?.setCursor(1)
  app.settle()
  assert.deepEqual(app.frame.cursor, { x: 1, y: 0 }, "the caret draws without a key of its own")
  app.press("shift+left")
  assert.deepEqual(highlighted(app), [0])
  ref.api?.setCursor(1)
  app.settle()
  assert.deepEqual(highlighted(app), [], "clearing the selection draws without a key of its own")
})

test("a controlled caret keeps a proposed move out of the live caret", () => {
  const ref: { api: FieldApi | null } = { api: null }
  const app = createTestApp({
    columns: 12,
    rows: 1,
    view: (frame: Frame) =>
      Input.Root(
        frame,
        {
          defaultValue: "abcde",
          cursor: 1,
          onKeyFirst: () => {
            ref.api?.setCursor(3)
            return false
          },
        },
        (root) => {
          ref.api = root.api
          Input.Field(root, frame.rect)
        },
      ),
  })
  app.type("X")
  assert.deepEqual(app.screen(), ["aXbcde"], "the prop's caret is still 1 when the edit lands")
  assert.deepEqual(app.frame.cursor, { x: 1, y: 0 })
})

test("a rejected Shift move leaves no anchor behind", () => {
  const state = { cursor: 1 }
  const app = createTestApp({
    columns: 12,
    rows: 1,
    view: (frame: Frame) =>
      Input.Root(frame, { defaultValue: "abcde", cursor: state.cursor, selectable: true }, (root) =>
        Input.Field(root, frame.rect),
      ),
  })
  app.press("shift+left")
  assert.deepEqual(highlighted(app), [], "the caret is still 1, so nothing is selected")
  state.cursor = 3
  app.frame.redraw()
  app.settle()
  assert.deepEqual(highlighted(app), [], "a move the prop refused leaves no anchor")
  app.type("X")
  assert.deepEqual(app.screen(), ["abcXde"])
})

test("a controlled caret adopts a proposal its prop follows, selection included", () => {
  const state = { cursor: 2 }
  const moves: number[] = []
  const app = createTestApp({
    columns: 12,
    rows: 1,
    view: (frame: Frame) =>
      Input.Root(
        frame,
        {
          defaultValue: "abcde",
          cursor: state.cursor,
          selectable: true,
          onCursorChange: (cursor) => {
            moves.push(cursor)
            state.cursor = cursor
          },
        },
        (root) => Input.Field(root, frame.rect),
      ),
  })
  app.press("shift+left")
  assert.deepEqual(moves, [1])
  assert.deepEqual(app.frame.cursor, { x: 1, y: 0 })
  assert.deepEqual(highlighted(app), [1], "the move extended over the character before the caret")
})

test("a controlled caret clears its selection when setCursor names the same place", () => {
  const state = { cursor: 1 }
  const ref: { api: FieldApi | null } = { api: null }
  const app = createTestApp({
    columns: 12,
    rows: 1,
    view: (frame: Frame) =>
      Input.Root(
        frame,
        {
          defaultValue: "abcde",
          cursor: state.cursor,
          selectable: true,
          onCursorChange: (cursor) => {
            state.cursor = cursor
          },
        },
        (root) => {
          ref.api = root.api
          Input.Field(root, frame.rect)
        },
      ),
  })
  app.press("shift+left")
  assert.deepEqual(highlighted(app), [0])
  ref.api?.setCursor(0)
  app.settle()
  assert.deepEqual(highlighted(app), [], "the selection clears without the prop moving")
})

test("onCursorChange can move the caret with api.setCursor without looping", () => {
  const moves: number[] = []
  const ref: { api: FieldApi | null } = { api: null }
  const app = createTestApp({
    columns: 12,
    rows: 1,
    view: (frame: Frame) =>
      Input.Root(
        frame,
        {
          defaultValue: "abcd",
          onCursorChange: (cursor) => {
            moves.push(cursor)
            ref.api?.setCursor(cursor)
          },
        },
        (root) => {
          ref.api = root.api
          Input.Field(root, frame.rect)
        },
      ),
  })
  app.press("left")
  assert.deepEqual(app.frame.cursor, { x: 3, y: 0 })
  assert.deepEqual(moves, [3])
})

test("api.setValue sets the text and the caret in one change", () => {
  const { app, moves, ref } = input({ defaultValue: "abc" })
  ref.api?.setValue("hello", 2)
  app.settle()
  assert.deepEqual(app.screen(), ["hello"])
  assert.deepEqual(app.frame.cursor, { x: 2, y: 0 })
  assert.deepEqual(moves, [{ cursor: 2, reason: "imperative", source: "programmatic", key: null }])
})

test("setValue and its caret land before a controlled value catches up", () => {
  const state = { value: "ab" }
  const moves: number[] = []
  const ref: { api: FieldApi | null } = { api: null }
  const app = createTestApp({
    columns: 12,
    rows: 1,
    view: (frame: Frame) =>
      Input.Root(
        frame,
        {
          value: state.value,
          onValueChange: (value) => {
            state.value = value
          },
          onCursorChange: (cursor) => moves.push(cursor),
        },
        (root) => {
          ref.api = root.api
          Input.Field(root, frame.rect)
        },
      ),
  })
  ref.api?.setValue("hello", 4)
  app.settle()
  assert.deepEqual(moves, [4], "the caret is kept to the text being set, not the one last drawn")
  assert.deepEqual(app.screen(), ["hello"])
  assert.deepEqual(app.frame.cursor, { x: 4, y: 0 })
})

test("a read-only field moves its caret only when it is selectable", () => {
  const selectable = input({ defaultValue: "abc", readOnly: true, selectable: true })
  assert.equal(selectable.ref.api?.setCursor(1), true)
  selectable.app.settle()
  assert.deepEqual(selectable.app.frame.cursor, { x: 1, y: 0 })
  const plain = input({ defaultValue: "abc", readOnly: true })
  assert.equal(plain.ref.api?.setCursor(1), false)
  plain.app.settle()
  assert.deepEqual(plain.app.frame.cursor, null)
})

test("a controlled click keeps its pointer capture for the drag that follows", () => {
  const state = { cursor: 5 }
  const app = createTestApp({
    columns: 12,
    rows: 1,
    mouse: true,
    view: (frame: Frame) =>
      Input.Root(
        frame,
        {
          defaultValue: "abcdef",
          cursor: state.cursor,
          selectable: true,
          onCursorChange: (cursor) => {
            state.cursor = cursor
          },
        },
        (root) => Input.Field(root, frame.rect),
      ),
  })
  app.input(press(1))
  assert.deepEqual(app.frame.cursor, { x: 1, y: 0 })
  app.input(drag(3))
  assert.deepEqual(app.frame.cursor, { x: 3, y: 0 }, "the drag still reaches the field")
  assert.deepEqual(highlighted(app), [1, 2])
  app.input(release(3))
  app.type("X")
  assert.deepEqual(app.screen(), ["aXdef"])
})

test("onCursorChange can move the caret past the key that reported it", () => {
  const moves: number[] = []
  const ref: { api: FieldApi | null } = { api: null }
  const app = createTestApp({
    columns: 12,
    rows: 1,
    view: (frame: Frame) =>
      Input.Root(
        frame,
        {
          defaultValue: "abcdef",
          defaultCursor: 2,
          onCursorChange: (cursor) => {
            moves.push(cursor)
            if (cursor === 1) {
              ref.api?.setCursor(5)
            }
          },
        },
        (root) => {
          ref.api = root.api
          Input.Field(root, frame.rect)
        },
      ),
  })
  app.press("left")
  assert.deepEqual(moves, [1])
  assert.deepEqual(app.frame.cursor, { x: 5, y: 0 }, "the callback's move stands")
  app.press("home")
  assert.deepEqual(app.frame.cursor, { x: 0, y: 0 })
})
