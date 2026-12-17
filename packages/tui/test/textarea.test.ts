import assert from "node:assert/strict"
import { test } from "node:test"
import { createAgent } from "../src/agent/agent.ts"
import { createTestApp, type Frame, type Rect, Textarea, type TextareaProps } from "../src/index.ts"

function textarea(props: TextareaProps, rect: Rect = { x: 0, y: 0, columns: 10, rows: 3 }) {
  const state = { value: props.defaultValue ?? "", submitted: [] as string[], rows: 0 }
  const ref: { api: { setValue: (value: string) => void } | null } = { api: null }
  const app = createTestApp({
    columns: rect.columns,
    rows: rect.rows,
    view: (frame: Frame) =>
      Textarea.Root(
        frame,
        {
          id: "message",
          value: state.value,
          onValueChange: (value) => (state.value = value),
          ...props,
        },
        (root) => {
          state.rows = root.api.rows(rect.columns)
          ref.api = root.api
          Textarea.Field(root, rect)
        },
      ),
  })
  return { app, state, ref }
}

test("text wraps after the last space that fits, and a long word anywhere", () => {
  const { app, state } = textarea({})
  app.type("hello there world")
  assert.deepEqual(app.screen(), ["hello", "there", "world"])
  assert.equal(state.rows, 3)
  assert.deepEqual(app.frame.cursor, { x: 5, y: 2 })
  app.press("ctrl+u")
  app.type("abcdefghijklm")
  assert.deepEqual(app.screen(), ["abcdefghij", "klm", ""])
})

test("Enter submits; Shift+Enter, Alt+Enter and Ctrl+J start a line; a paste keeps its lines", () => {
  const submitted: string[] = []
  const { app, state } = textarea({ onSubmit: (value) => submitted.push(value) })
  app.type("one")
  app.press("shift+newline")
  app.input("\x1b\r")
  app.input("\n")
  app.input("\x1b[200~two\r\nthree\x1b[201~")
  assert.equal(state.value, "one\n\n\ntwo\nthree")
  app.press("enter")
  assert.deepEqual(submitted, ["one\n\n\ntwo\nthree"])
  // Without onSubmit, Enter starts a line too.
  const plain = textarea({})
  plain.app.type("a")
  plain.app.press("enter")
  plain.app.type("b")
  assert.equal(plain.state.value, "a\nb")
})

test("a line's edits stay on it, and the arrows and Backspace cross line breaks", () => {
  const { app, state } = textarea({ defaultValue: "first\nsecond" })
  app.press("ctrl+a")
  assert.deepEqual(app.frame.cursor, { x: 0, y: 1 })
  app.press("backspace")
  assert.equal(state.value, "firstsecond")
  app.press("enter")
  app.press("ctrl+k")
  assert.equal(state.value, "first\n")
  app.press("left")
  app.press("ctrl+u")
  assert.equal(state.value, "\n")
  app.press("delete")
  assert.equal(state.value, "")
})

test("typing at the start of text that begins with a line break goes before it", () => {
  const { app, state } = textarea({ defaultValue: "\nabc" })
  app.press("up")
  assert.deepEqual(app.frame.cursor, { x: 0, y: 0 })
  app.type("x")
  assert.equal(state.value, "x\nabc")
  assert.deepEqual(app.frame.cursor, { x: 1, y: 0 })
})

test("Up and Down keep their column across rows, and leave the first and last row to the app", () => {
  let history = 0
  const app = createTestApp({
    columns: 10,
    rows: 3,
    view: (frame) =>
      Textarea.Root(frame, { id: "m", defaultValue: "abcdef\nab\nabcdef" }, (root) =>
        Textarea.Field(root, frame.rect),
      ),
    keys: (key) => {
      if (key.name === "up") {
        history++
        return true
      }
      return false
    },
  })
  app.press("left")
  app.press("left")
  assert.deepEqual(app.frame.cursor, { x: 4, y: 2 })
  app.press("up")
  assert.deepEqual(app.frame.cursor, { x: 2, y: 1 }, "as far as the shorter line goes")
  app.press("up")
  assert.deepEqual(app.frame.cursor, { x: 4, y: 0 }, "back to the column it started in")
  assert.equal(history, 0)
  app.press("up")
  assert.equal(history, 1)
})

test("it scrolls to keep the cursor in view, and an agent can set and submit it", () => {
  const { app } = textarea({ defaultValue: "1\n2\n3\n4\n5" })
  assert.deepEqual(app.screen(), ["3", "4", "5"])
  app.press("up")
  app.press("up")
  app.press("up")
  assert.deepEqual(app.screen(), ["2", "3", "4"])
  const submitted: string[] = []
  const agent = createAgent(textarea({ onSubmit: (value) => submitted.push(value) }).app)
  const result = agent.act({
    steps: [
      { ref: "message", action: "setValue", args: ["two\nlines"] },
      { ref: "message", action: "submit", args: [] },
    ],
  })
  assert.equal(result.ok, true, result.error)
  assert.deepEqual(submitted, ["two\nlines"])
  assert.deepEqual(result.snapshot.screen, ["two", "lines", ""])
})

test("Ctrl+J starts a line as the kitty keyboard protocol sends it too", () => {
  const { app, state } = textarea({ onSubmit: () => {} })
  app.type("a")
  app.input("\x1b[106;5u")
  app.input("\x1b[13;2u")
  app.type("b")
  assert.equal(state.value, "a\n\nb")
})

test("mod+enter waits for Ctrl+Enter to submit, and clear empties the text", () => {
  const submitted: string[] = []
  const ref: { api: { clear: () => boolean } | null } = { api: null }
  const app = createTestApp({
    columns: 10,
    rows: 3,
    view: (frame) =>
      Textarea.Root(
        frame,
        {
          id: "message",
          defaultValue: "hello",
          submitShortcut: "mod+enter",
          onSubmit: (value) => submitted.push(value),
        },
        (root) => {
          ref.api = root.api
          Textarea.Field(root, frame.rect)
        },
      ),
  })
  app.press("enter")
  assert.deepEqual(submitted, [])
  assert.deepEqual(app.screen(), ["hello", "", ""])
  app.press("ctrl+enter")
  assert.deepEqual(submitted, ["hello\n"])
  assert.equal(ref.api?.clear(), true)
  app.settle()
  assert.deepEqual(app.screen(), ["", "", ""])
  assert.equal(ref.api?.clear(), false)
})

test("an empty focused textarea draws at a width of -1, 0 and 1", () => {
  for (const columns of [-1, 0, 1]) {
    const app = createTestApp({
      columns: 4,
      rows: 2,
      view: (frame: Frame) =>
        Textarea.Root(frame, { id: "empty" }, (root) =>
          Textarea.Field(root, { x: 0, y: 0, columns, rows: 1 }),
        ),
    })
    assert.equal(app.focused(), "empty/field")
    assert.deepEqual(app.screen(), ["", ""])
  }
})

test("maxLength keeps a textarea to whole characters", () => {
  const family = "👨‍👩‍👧‍👦"
  const typed = textarea({ maxLength: 1 })
  typed.app.type("😀")
  assert.equal(typed.state.value, "")
  const cases = [
    { text: "e\u0301", maxLength: 1, value: "" },
    { text: "\u0301x", maxLength: 2, initial: "e", value: "e\u0301" },
    { text: family, maxLength: 11, initial: "a", value: "a" },
  ]
  for (const { text, maxLength, initial = "", value } of cases) {
    const { app, state } = textarea({ maxLength, defaultValue: initial })
    app.input(`\x1b[200~${text}\x1b[201~`)
    assert.equal(state.value, value, `${text} at ${maxLength}`)
    assert.doesNotMatch(state.value, /\p{Cs}/u)
  }
})

test("maxLength keeps the whole characters a paste leaves room for", () => {
  const cut = textarea({ maxLength: 6 })
  cut.app.type("abc")
  cut.app.input("\x1b[200~e\u0301😀\x1b[201~")
  assert.equal(cut.state.value, "abce\u0301")
  assert.deepEqual(cut.app.frame.cursor, { x: 4, y: 0 })
  const full = textarea({ maxLength: 5 })
  full.app.type("abc")
  full.app.input("\x1b[200~😀😀\x1b[201~")
  assert.equal(full.state.value, "abc😀")
  full.app.input("\x1b[200~😀\x1b[201~")
  assert.equal(full.state.value, "abc😀")
})

test("maxLength counts an insertion that joins the text as one character", () => {
  const joined = textarea({ maxLength: 3, defaultValue: "👩" })
  joined.app.input("\x1b[200~\u200d💻\x1b[201~")
  assert.equal(joined.state.value, "👩")
  const flag = textarea({ maxLength: 4, defaultValue: "🇸" })
  flag.app.press("home")
  flag.app.input("\x1b[200~🇺x\x1b[201~")
  assert.equal(flag.state.value, "🇺🇸")
  assert.deepEqual(flag.app.frame.cursor, { x: 2, y: 0 })
  flag.app.press("backspace")
  assert.equal(flag.state.value, "")
  for (const maxLength of [4, undefined]) {
    const exact = textarea({ maxLength, defaultValue: "🇸" })
    exact.app.press("home")
    exact.app.input("\x1b[200~🇺\x1b[201~")
    assert.equal(exact.state.value, "🇺🇸", `exact fit at ${maxLength ?? "no limit"}`)
    assert.deepEqual(exact.app.frame.cursor, { x: 2, y: 0 })
    exact.app.press("backspace")
    assert.equal(exact.state.value, "")
  }
  const merged = textarea({ defaultValue: "🇺\n🇸" })
  merged.app.press("home")
  merged.app.press("backspace")
  assert.equal(merged.state.value, "🇺🇸")
  assert.deepEqual(merged.app.frame.cursor, { x: 2, y: 0 })
  merged.app.press("backspace")
  assert.equal(merged.state.value, "")
})

test("maxLength cuts a set textarea value at a whole character", () => {
  const family = "👨‍👩‍👧‍👦"
  const cases = [
    { maxLength: 10, given: family, value: "" },
    { maxLength: 11, given: `${family}x`, value: family },
    { maxLength: 2.5, given: "abc", value: "ab" },
    { maxLength: Infinity, given: "😀😀", value: "😀😀" },
    { maxLength: NaN, given: "abc", value: "" },
  ]
  for (const { maxLength, given, value } of cases) {
    const { app, state, ref } = textarea({ maxLength })
    ref.api?.setValue(given)
    app.settle()
    assert.equal(state.value, value, `${given} at ${maxLength}`)
  }
})
