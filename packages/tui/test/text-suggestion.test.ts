import assert from "node:assert/strict"
import { test } from "node:test"
import {
  type ChangeDetails,
  createTestApp,
  type Frame,
  Input,
  type InputProps,
  Textarea,
} from "../src/index.ts"

function field(kind: "input" | "textarea", initial: InputProps = {}, columns = 12, rows = 3) {
  const props = { ...initial }
  const state = {
    value: initial.defaultValue ?? "",
    changes: [] as { value: string; reason: string }[],
  }
  const app = createTestApp({
    columns,
    rows,
    keys: () => true,
    view: (frame: Frame) => {
      const settings = {
        id: "field",
        value: state.value,
        ...props,
        defaultValue: undefined,
        onValueChange: (value: string, details: ChangeDetails) => {
          props.onValueChange?.(value, details)
          if (!details.canceled) {
            state.value = value
          }
          state.changes.push({ value, reason: details.reason })
        },
      }
      if (kind === "input") {
        Input.Root(frame, settings, (root) => Input.Field(root, { ...frame.rect, rows: 1 }))
      } else {
        Textarea.Root(frame, settings, (root) => Textarea.Field(root, frame.rect))
      }
    },
  })
  return { app, state, props }
}

function twoInputs(first: InputProps) {
  return createTestApp({
    columns: 10,
    rows: 2,
    view: (frame: Frame) => {
      Input.Root(frame, { id: "one", ...first }, (root) =>
        Input.Field(root, { ...frame.rect, y: 0, rows: 1 }),
      )
      Input.Root(frame, { id: "two", value: "" }, (root) =>
        Input.Field(root, { ...frame.rect, y: 1, rows: 1 }),
      )
    },
  })
}

test("an input draws a suggestion dimmed after the caret, and Tab takes it", () => {
  const { app, state } = field("input", { defaultValue: "/he", suggestion: "lp" }, 12, 1)
  assert.deepEqual(app.screen(), ["/help"])
  assert.deepEqual(app.frame.cursor, { x: 3, y: 0 })
  assert.deepEqual([app.cell(2, 0).text, app.cell(2, 0).dim], ["e", false])
  assert.deepEqual([app.cell(3, 0).text, app.cell(3, 0).dim], ["l", true])
  assert.deepEqual([app.cell(4, 0).text, app.cell(4, 0).dim], ["p", true])
  app.press("tab")
  assert.equal(state.value, "/help")
  assert.deepEqual(state.changes, [{ value: "/help", reason: "suggestion-accept" }])
  assert.deepEqual(app.frame.cursor, { x: 5, y: 0 })
  assert.equal(app.cell(3, 0).dim, false)
})

test("Right at the end takes a suggestion; Right elsewhere just moves", () => {
  const { app, state, props } = field("input", { defaultValue: "ab", suggestion: "cd" }, 12, 1)
  app.press("left")
  assert.deepEqual(app.screen(), ["ab"])
  app.press("right")
  assert.deepEqual(app.screen(), ["abcd"])
  assert.deepEqual(state.changes, [])
  app.press("right")
  assert.equal(state.value, "abcd")
  assert.deepEqual(state.changes, [{ value: "abcd", reason: "suggestion-accept" }])
  assert.deepEqual(app.frame.cursor, { x: 4, y: 0 })
  props.suggestion = "ef"
  state.changes.length = 0
  app.press("ctrl+right")
  app.press("alt+right")
  app.press("shift+right")
  assert.deepEqual(state.changes, [])
  assert.equal(state.value, "abcd")
})

test("Tab moves the focus when the caret is not at the end", () => {
  const first = { value: "ab", suggestion: "cd" }
  const second = { value: "" }
  const app = createTestApp({
    columns: 10,
    rows: 2,
    view: (frame: Frame) => {
      const one = { ...first, onValueChange: (value: string) => (first.value = value) }
      Input.Root(frame, { id: "one", ...one }, (root) =>
        Input.Field(root, { ...frame.rect, y: 0, rows: 1 }),
      )
      Input.Root(frame, { id: "two", ...second }, (root) =>
        Input.Field(root, { ...frame.rect, y: 1, rows: 1 }),
      )
    },
  })
  assert.equal(app.focused(), "one/field")
  app.press("left")
  app.press("tab")
  assert.equal(app.focused(), "two/field")
  assert.equal(first.value, "ab")
  app.press("shift+tab")
  assert.equal(app.focused(), "one/field")
  app.press("right")
  app.press("tab")
  assert.equal(app.focused(), "one/field")
  assert.equal(first.value, "abcd")
})

test("a selection hides a suggestion, and Right collapses it before taking it", () => {
  const { app, state } = field(
    "input",
    { defaultValue: "ab", suggestion: "cd", selectable: true },
    12,
    1,
  )
  app.press("shift+left")
  assert.equal(app.cell(2, 0).text.trim(), "")
  assert.deepEqual(state.changes, [])
  app.press("right")
  assert.equal(state.value, "ab")
  assert.deepEqual(state.changes, [])
  assert.deepEqual(app.screen(), ["abcd"])
})

test("read-only and disabled fields neither draw nor take a suggestion", () => {
  const readOnly = field(
    "input",
    { defaultValue: "ab", suggestion: "cd", readOnly: true, selectable: true },
    12,
    1,
  )
  assert.deepEqual(readOnly.app.screen(), ["ab"])
  readOnly.app.press("tab")
  assert.equal(readOnly.state.value, "ab")
  assert.deepEqual(readOnly.state.changes, [])
  const disabled = field("input", { defaultValue: "ab", suggestion: "cd", disabled: true }, 12, 1)
  assert.deepEqual(disabled.app.screen(), ["ab"])
  disabled.app.press("tab")
  assert.equal(disabled.state.value, "ab")
})

test("a suggestion shows and takes only the room maxLength leaves", () => {
  const { app, state } = field(
    "input",
    { defaultValue: "ab", suggestion: "cdef", maxLength: 4 },
    12,
    1,
  )
  assert.deepEqual(app.screen(), ["abcd"])
  app.press("tab")
  assert.equal(state.value, "abcd")
  assert.deepEqual(state.changes, [{ value: "abcd", reason: "suggestion-accept" }])
})

test("a suggestion takes the placeholder's place while it is drawn", () => {
  const { app, props } = field("input", { suggestion: "/help", placeholder: "Search" }, 10, 1)
  assert.deepEqual(app.screen(), ["/help"])
  props.suggestion = ""
  app.frame.redraw()
  app.settle()
  assert.deepEqual(app.screen(), ["Search"])
})

test("a textarea draws a suggestion from the caret and wraps it at the edge", () => {
  const { app, state } = field("textarea", { defaultValue: "abc", suggestion: "defgh" }, 6, 3)
  assert.deepEqual(app.screen(), ["abcdef", "gh", ""])
  assert.deepEqual(app.frame.cursor, { x: 3, y: 0 })
  assert.deepEqual([app.cell(3, 0).text, app.cell(3, 0).dim], ["d", true])
  assert.deepEqual([app.cell(0, 1).text, app.cell(0, 1).dim], ["g", true])
  app.press("tab")
  assert.equal(state.value, "abcdefgh")
  assert.deepEqual(state.changes, [{ value: "abcdefgh", reason: "suggestion-accept" }])
  assert.deepEqual(app.frame.cursor, { x: 2, y: 1 })
})

test("a textarea draws its suggestion on the caret's row", () => {
  const { app } = field("textarea", { defaultValue: "one\ntw", suggestion: "o" }, 8, 3)
  assert.deepEqual(app.screen(), ["one", "two", ""])
  assert.deepEqual([app.cell(2, 1).text, app.cell(2, 1).dim], ["o", true])
})

test("only a suggestion's first line draws, and a wide character starts the next row", () => {
  const area = field("textarea", { defaultValue: "a", suggestion: "界b\nc" }, 3, 2)
  assert.deepEqual(area.app.screen(), ["a界", "b"])
  const input = field("input", { defaultValue: "a", suggestion: "界b" }, 3, 1)
  assert.deepEqual(input.app.screen(), ["a界"])
})

test("Tab takes a suggestion after the caret reaches the end in the same read", () => {
  const { app, state } = field("input", { defaultValue: "abc", suggestion: "d" }, 12, 1)
  app.press("left")
  app.input("\x1b[F\t")
  assert.equal(state.value, "abcd")
  assert.deepEqual(state.changes, [{ value: "abcd", reason: "suggestion-accept" }])
})

test("Tab moves the focus when maxLength leaves no room for the suggestion", () => {
  const first = { value: "ab", maxLength: 2, suggestion: "cd" }
  const app = createTestApp({
    columns: 10,
    rows: 2,
    view: (frame: Frame) => {
      const one = { ...first, onValueChange: (value: string) => (first.value = value) }
      Input.Root(frame, { id: "one", ...one }, (root) =>
        Input.Field(root, { ...frame.rect, y: 0, rows: 1 }),
      )
      Input.Root(frame, { id: "two", value: "" }, (root) =>
        Input.Field(root, { ...frame.rect, y: 1, rows: 1 }),
      )
    },
  })
  assert.equal(app.focused(), "one/field")
  app.press("tab")
  assert.equal(app.focused(), "two/field")
  assert.equal(first.value, "ab")
})

test("a canceled suggestion leaves the text and the caret", () => {
  const { app, state } = field(
    "input",
    {
      defaultValue: "ab",
      suggestion: "cd",
      onValueChange: (_, details) => details.cancel(),
    },
    12,
    1,
  )
  app.press("tab")
  assert.equal(state.value, "ab")
  assert.deepEqual(state.changes, [{ value: "abcd", reason: "suggestion-accept" }])
  assert.deepEqual(app.frame.cursor, { x: 2, y: 0 })
  assert.deepEqual(app.screen(), ["abcd"])
})

test("a textarea ghost starts past a full row instead of over its characters", () => {
  const narrow = field("textarea", { defaultValue: "abc", suggestion: "de" }, 3, 2)
  assert.deepEqual(narrow.app.screen(), ["abc", "de"])
  const wide = field("textarea", { defaultValue: "a界", suggestion: "bc" }, 3, 2)
  assert.deepEqual(wide.app.screen(), ["a界", "bc"])
})

test("Tab and Shift+Tab reach the focus when a suggestion cannot be taken", () => {
  const seen: string[] = []
  const trap = (key: { name: string }) => {
    seen.push(key.name)
    return key.name === "tab"
  }
  const away = twoInputs({ value: "ab", suggestion: "cd", onKey: trap })
  away.press("left")
  away.press("tab")
  assert.equal(away.focused(), "two/field")
  assert.deepEqual(seen, [])

  const backward = twoInputs({ value: "ab", suggestion: "cd", onKey: trap })
  backward.press("shift+tab")
  assert.equal(backward.focused(), "two/field")

  const selected = twoInputs({ value: "ab", suggestion: "cd", selectable: true, onKey: trap })
  selected.press("shift+left")
  selected.press("tab")
  assert.equal(selected.focused(), "two/field")

  const full = twoInputs({ value: "ab", suggestion: "cd", maxLength: 2, onKey: trap })
  full.press("tab")
  assert.equal(full.focused(), "two/field")
  assert.deepEqual(seen, [])

  const takenFirst = {
    value: "ab",
    suggestion: "cd",
    onValueChange: (value: string) => (takenFirst.value = value),
    onKey: trap,
  }
  const taken = twoInputs(takenFirst)
  taken.press("tab")
  assert.equal(taken.focused(), "one/field")
  assert.equal(takenFirst.value, "abcd")
  assert.deepEqual(seen, [])
})

test("an input previews and takes a suggestion the way it takes a paste", () => {
  const newline = field("input", { defaultValue: "a", suggestion: "b\nc" }, 12, 1)
  assert.deepEqual(newline.app.screen(), ["ab c"])
  const tab = field("input", { defaultValue: "a", suggestion: "b\tc" }, 12, 1)
  assert.deepEqual(tab.app.screen(), ["ab c"])
  newline.app.press("tab")
  assert.equal(newline.state.value, "ab c")
  assert.deepEqual(newline.state.changes, [{ value: "ab c", reason: "suggestion-accept" }])
})

test("a suggestion is not cut inside a character at maxLength", () => {
  const { app, state } = field(
    "input",
    { defaultValue: "👩", suggestion: "\u200d💻x", maxLength: 3 },
    12,
    1,
  )
  assert.deepEqual(app.screen(), ["👩"])
  app.press("tab")
  assert.equal(state.value, "👩")
  assert.deepEqual(state.changes, [])
})

test("an input draws its ghost on its first row only", () => {
  const app = createTestApp({
    columns: 4,
    rows: 3,
    view: (frame: Frame) =>
      Input.Root(frame, { id: "one", value: "ab", suggestion: "cdefg" }, (root) =>
        Input.Field(root, frame.rect),
      ),
  })
  assert.deepEqual(app.screen(), ["abcd", "", ""])
})

test("a glyph wider than a textarea row does not hide the rest of the suggestion", () => {
  const { app } = field("textarea", { suggestion: "界a" }, 1, 3)
  assert.deepEqual(app.screen(), ["", "a", ""])
})
