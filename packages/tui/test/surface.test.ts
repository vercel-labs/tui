import assert from "node:assert/strict"
import { test } from "node:test"
import {
  Button,
  CheckboxGroup,
  classic,
  createTestApp,
  defaultTheme,
  Dialog,
  type Frame,
  Input,
  inset,
  type Key,
  Listbox,
  RadioGroup,
  runApp,
  Select,
  Slider,
  Switch,
  Tabs,
  surfaceFor,
  surfaceOf,
  Table,
  type TerminalInput,
  type TerminalOutput,
  text,
  Textarea,
  Tree,
} from "../src/index.ts"

const choices = [
  { value: "a", label: "A" },
  { value: "b", label: "B" },
]

// A dark background and a step toward white from it; a light one and a step toward black.
const DARK = "#282c34"
const DARK_SURFACE = "#393d44"
const LIGHT = "#fdf6e3"
const LIGHT_SURFACE = "#eee7d5"

/** A button with the focus, a field, a text area, a select, and a list without the focus. */
function kit(frame: Frame) {
  Button.Root(frame, { id: "go", label: "Go", autoFocus: true }, (root) =>
    Button.Content(root, { x: 0, y: 0, columns: 6, rows: 1 }),
  )
  Button.Root(frame, { id: "stop", label: "Stop" }, (root) =>
    Button.Content(root, { x: 8, y: 0, columns: 8, rows: 1 }),
  )
  Input.Root(frame, { id: "name", defaultValue: "Ada" }, (root) =>
    Input.Field(root, { x: 0, y: 1, columns: 10, rows: 1 }),
  )
  Textarea.Root(frame, { id: "note", defaultValue: "Hi" }, (root) =>
    Textarea.Field(root, { x: 0, y: 2, columns: 10, rows: 2 }),
  )
  Select.Root(frame, { id: "pick", items: choices, value: "a" }, (root) =>
    Select.Content(root, { x: 0, y: 4, columns: 10, rows: 1 }),
  )
  Listbox.Root(frame, { id: "list", items: choices, defaultValue: "b" }, (root) =>
    Listbox.Content(root, { x: 0, y: 5, columns: 10, rows: 2 }),
  )
}

const size = { columns: 16, rows: 7 }

test("a terminal that says nothing about its background gets no surfaces", () => {
  const app = createTestApp({ ...size, colors: "truecolor", view: kit })
  assert.equal(app.frame.background, null)
  assert.deepEqual(app.screen(), ["[ Go ]  [ Stop ]", "Ada", "Hi", "", "A ▾", " A", " B      ✓"])
  for (let y = 0; y < size.rows; y++) {
    for (let x = 0; x < size.columns; x++) {
      assert.equal(app.cell(x, y).bg, "default", `${x},${y}`)
    }
  }
})

test("a known background raises fields, buttons and the row a list will come back to", () => {
  const app = createTestApp({ ...size, colors: "truecolor", background: DARK, view: kit })
  assert.equal(app.frame.background, DARK)
  // The brackets leave their room empty: the fill says it's a button.
  assert.deepEqual(app.screen(), ["  Go      Stop", "Ada", "Hi", "", "A ▾", " A", " B      ✓"])
  // The focused button is the highlight; the other is on the surface, to its last cell.
  assert.equal(app.cell(0, 0).inverse, true)
  assert.equal(app.cell(8, 0).bg, DARK_SURFACE)
  assert.equal(app.cell(15, 0).bg, DARK_SURFACE)
  assert.equal(app.cell(6, 0).bg, "default", "between the buttons")
  // A field is filled as wide and as tall as its rect, past its text.
  assert.equal(app.cell(0, 1).bg, DARK_SURFACE)
  assert.equal(app.cell(9, 1).bg, DARK_SURFACE)
  assert.equal(app.cell(10, 1).bg, "default")
  assert.equal(app.cell(9, 3).bg, DARK_SURFACE, "the text area's second row")
  assert.equal(app.cell(9, 4).bg, DARK_SURFACE, "the select's field, past its arrow")
  // The list doesn't have the focus: its current row rests on the surface, the other doesn't.
  assert.equal(app.cell(1, 6).bg, DARK_SURFACE)
  assert.equal(app.cell(1, 5).bg, "default")
  // With the focus, the row is the highlight instead.
  app.focus("list")
  assert.equal(app.cell(1, 6).inverse, true)
  assert.equal(app.cell(1, 6).bg, "default")
})

test("the surface is a step toward black on a light background", () => {
  const app = createTestApp({ ...size, colors: "truecolor", background: LIGHT, view: kit })
  assert.equal(app.cell(0, 1).bg, LIGHT_SURFACE)
  const white = createTestApp({ ...size, colors: "truecolor", background: "#ffffff", view: kit })
  assert.equal(white.cell(0, 1).bg, "#f0f0f0")
  const black = createTestApp({ ...size, colors: "truecolor", background: "#000000", view: kit })
  assert.equal(black.cell(0, 1).bg, "#141414")
  // Solarized's light and dark, and the same tint for a background an app names.
  assert.deepEqual(surfaceFor("#fdf6e3"), { bg: LIGHT_SURFACE })
  assert.deepEqual(surfaceFor("#002b36"), { bg: "#143c46" })
})

test("the terminal's answer sets the background, and still reaches the app's keys", () => {
  const replies: string[] = []
  const app = createTestApp({
    ...size,
    colors: "truecolor",
    view: kit,
    keys: (key: Key) => {
      if (key.name === "reply") {
        replies.push(key.text)
      }
      return false
    },
  })
  assert.equal(app.cell(0, 1).bg, "default")
  app.input("\x1b]11;rgb:2828/2c2c/3434\x1b\\")
  assert.equal(app.frame.background, DARK)
  assert.equal(app.cell(0, 1).bg, DARK_SURFACE)
  assert.deepEqual(replies, ["11;rgb:2828/2c2c/3434"])
  // Two digits a channel, and an answer about something else.
  app.input("\x1b]11;rgb:fd/f6/e3\x07")
  assert.equal(app.frame.background, LIGHT)
  assert.equal(app.cell(0, 1).bg, LIGHT_SURFACE)
  app.input("\x1b]10;rgb:0000/0000/0000\x1b\\")
  assert.equal(app.frame.background, LIGHT)
})

test("the answer draws the view once when something rests on a surface", () => {
  let drawn = 0
  const app = createTestApp({
    ...size,
    colors: "truecolor",
    view: (frame: Frame) => {
      drawn++
      kit(frame)
    },
  })
  // The first frame can draw the view more than once, settling the focus.
  const before = drawn
  app.input("\x1b]11;rgb:2828/2c2c/3434\x1b\\")
  assert.ok(drawn > before, "the view is drawn again for the surface")
  assert.equal(app.cell(0, 1).bg, DARK_SURFACE)
})

test("the answer paints the same cells as a frame drawn with the background known", () => {
  const answered = createTestApp({ ...size, colors: "truecolor", view: kit })
  answered.input("\x1b]11;rgb:2828/2c2c/3434\x1b\\")
  const known = createTestApp({ ...size, colors: "truecolor", background: DARK, view: kit })
  for (let y = 0; y < size.rows; y++) {
    for (let x = 0; x < size.columns; x++) {
      assert.deepEqual(answered.cell(x, y), known.cell(x, y), `${x},${y}`)
    }
  }
})

test("the answer paints a table's and a tree's resting rows too", () => {
  const rows = [
    { value: "alpha", cells: ["Alpha"] },
    { value: "bravo", cells: ["Bravo"] },
  ]
  const nodes = [{ value: "src", label: "src", children: [{ value: "app", label: "app" }] }]
  let drawn = 0
  const view = (frame: Frame) => {
    drawn++
    Button.Root(frame, { id: "go", label: "Go" }, (root) =>
      Button.Content(root, { x: 0, y: 0, columns: 6, rows: 1 }),
    )
    Table.Root(frame, { id: "table", columns: [{ label: "Name" }], rows }, (root) =>
      Table.Content(root, { x: 0, y: 1, columns: 20, rows: 2 }),
    )
    Tree.Root(frame, { id: "tree", items: nodes, defaultExpanded: ["src"] }, (root) =>
      Tree.Content(root, { x: 0, y: 4, columns: 20, rows: 3 }),
    )
  }
  const area = { columns: 20, rows: 7 }
  const answered = createTestApp({ ...area, colors: "truecolor", view })
  const before = drawn
  answered.input("\x1b]11;rgb:2828/2c2c/3434\x1b\\")
  assert.ok(drawn > before, "the view is drawn again for the surface")
  const known = createTestApp({ ...area, colors: "truecolor", background: DARK, view })
  for (let y = 0; y < area.rows; y++) {
    for (let x = 0; x < area.columns; x++) {
      assert.deepEqual(answered.cell(x, y), known.cell(x, y), `${x},${y}`)
    }
  }
})

test("components that draw no surface cost the answer nothing", () => {
  const options = [
    { value: "a", label: "A" },
    { value: "b", label: "B" },
  ]
  let drawn = 0
  const view = (frame: Frame) => {
    drawn++
    Switch.Root(frame, { id: "on", label: "On", defaultChecked: true }, (root) =>
      Switch.Content(root, { x: 0, y: 0, columns: 16, rows: 1 }),
    )
    RadioGroup.Root(frame, { id: "radio", items: options, value: "a" }, (root) =>
      RadioGroup.Content(root, { x: 0, y: 1, columns: 16, rows: 2 }),
    )
    CheckboxGroup.Root(frame, { id: "checks", items: options, value: ["a"] }, (root) =>
      CheckboxGroup.Content(root, { x: 0, y: 3, columns: 16, rows: 2 }),
    )
    Slider.Root(frame, { id: "vol", label: "Vol", defaultValue: 50 }, (root) =>
      Slider.Content(root, { x: 0, y: 5, columns: 16, rows: 1 }),
    )
    Tabs.Root(frame, { id: "tabs", items: options, value: "a" }, (root) =>
      Tabs.List(root, { x: 0, y: 6, columns: 16, rows: 1 }),
    )
  }
  const area = { columns: 16, rows: 7 }
  const answered = createTestApp({ ...area, colors: "truecolor", view })
  const before = drawn
  answered.input("\x1b]11;rgb:2828/2c2c/3434\x1b\\")
  assert.equal(drawn, before, "nothing in the view rests on a surface")
  const known = createTestApp({ ...area, colors: "truecolor", background: DARK, view })
  for (let y = 0; y < area.rows; y++) {
    for (let x = 0; x < area.columns; x++) {
      assert.deepEqual(answered.cell(x, y), known.cell(x, y), `${x},${y}`)
    }
  }
})

function dialogView(frame: Frame) {
  Dialog.Root(frame, { id: "edit", title: "Name", defaultOpen: true }, (root) =>
    Dialog.Content(root, { x: 0, y: 0, columns: 16, rows: 5 }, (content) => {
      Input.Root(content.frame, { id: "name", defaultValue: "Ada" }, (input) =>
        Input.Field(input, inset(content.rect, [1, 1])),
      )
    }),
  )
}

test("the answer paints a dialog as if the background were known", () => {
  const view = dialogView
  const area = { columns: 16, rows: 6 }
  const answered = createTestApp({ ...area, colors: "truecolor", view })
  answered.input("\x1b]11;rgb:2828/2c2c/3434\x1b\\")
  const known = createTestApp({ ...area, colors: "truecolor", background: DARK, view })
  for (let y = 0; y < area.rows; y++) {
    for (let x = 0; x < area.columns; x++) {
      assert.deepEqual(answered.cell(x, y), known.cell(x, y), `${x},${y}`)
    }
  }
})

test("a custom item body gets the resting row's surface", () => {
  const people = [
    { value: "ada", label: "Ada" },
    { value: "lin", label: "Lin" },
  ]
  const view = (frame: Frame) => {
    Button.Root(frame, { id: "go", label: "Go" }, (root) =>
      Button.Content(root, { x: 0, y: 0, columns: 6, rows: 1 }),
    )
    Listbox.Root(frame, { id: "people", items: people, defaultValue: "lin" }, (root) =>
      Listbox.Content(root, { x: 0, y: 1, columns: 12, rows: 2 }, (content) => {
        people.forEach((person, index) => {
          const rect = { x: 0, y: 1 + index, columns: 12, rows: 1 }
          Listbox.Item(
            content,
            rect,
            (item) => {
              text(item.frame, 1, rect.y, item.label, item.style, rect)
            },
            person,
          )
        })
      }),
    )
  }
  const area = { columns: 12, rows: 3 }
  const answered = createTestApp({ ...area, colors: "truecolor", view })
  answered.input("\x1b]11;rgb:2828/2c2c/3434\x1b\\")
  const known = createTestApp({ ...area, colors: "truecolor", background: DARK, view })
  for (let y = 0; y < area.rows; y++) {
    for (let x = 0; x < area.columns; x++) {
      assert.deepEqual(answered.cell(x, y), known.cell(x, y), `${x},${y}`)
    }
  }
  assert.equal(answered.cell(1, 2).bg, DARK_SURFACE, "the resting row")
})

function overlapView(frame: Frame) {
  Input.Root(frame, { id: "name", defaultValue: "Ada" }, (root) =>
    Input.Field(root, { x: 0, y: 0, columns: 10, rows: 1 }),
  )
  text(frame, 0, 0, "XX", { bg: 1 })
}

test("the answer keeps what was drawn over a surface part", () => {
  const view = overlapView
  const area = { columns: 10, rows: 1 }
  const answered = createTestApp({ ...area, colors: "truecolor", view })
  answered.input("\x1b]11;rgb:2828/2c2c/3434\x1b\\")
  const known = createTestApp({ ...area, colors: "truecolor", background: DARK, view })
  for (let x = 0; x < area.columns; x++) {
    assert.deepEqual(answered.cell(x, 0), known.cell(x, 0), `${x}`)
  }
  assert.equal(answered.cell(0, 0).text, "X")
  assert.equal(answered.cell(0, 0).bg, 1, "the layer drawn over the field")
})

function customButtonView(frame: Frame) {
  Button.Root(frame, { id: "go", label: "Go" }, (root) =>
    Button.Content(root, { x: 0, y: 0, columns: 10, rows: 1 }, (part) => {
      text(part.frame, 0, 0, "custom", part.style, part.rect)
    }),
  )
}

test("a raised part's custom body survives the answer", () => {
  const view = customButtonView
  const area = { columns: 10, rows: 1 }
  const answered = createTestApp({ ...area, colors: "truecolor", view })
  answered.input("\x1b]11;rgb:2828/2c2c/3434\x1b\\")
  const known = createTestApp({ ...area, colors: "truecolor", background: DARK, view })
  for (let x = 0; x < area.columns; x++) {
    assert.deepEqual(answered.cell(x, 0), known.cell(x, 0), `${x}`)
  }
  assert.equal(answered.screen()[0], "custom")
})

test("a later background report repaints surfaces that appeared since", () => {
  let open = false
  const app = createTestApp({
    columns: 20,
    rows: 8,
    colors: "truecolor",
    view: (frame: Frame) => {
      if (open) {
        Dialog.Root(frame, { id: "dialog", title: "T", defaultOpen: true }, (root) =>
          Dialog.Content(root, { x: 0, y: 0, columns: 12, rows: 4 }),
        )
      } else {
        text(frame, 0, 0, "plain")
      }
    },
    keys: (key: Key) => {
      if (key.name === "char" && key.text === "o") {
        open = true
        return true
      }
      return false
    },
  })
  app.input("\x1b]11;rgb:2828/2c2c/3434\x1b\\")
  assert.equal(app.cell(0, 0).bg, "default", "nothing on a surface yet")
  app.press("o")
  app.input("\x1b]11;rgb:fd/f6/e3\x07")
  assert.equal(app.cell(1, 1).bg, LIGHT_SURFACE, "the dialog takes the new background")
})

test("an answer changes nothing on a view with nothing on a surface", () => {
  let drawn = 0
  const app = createTestApp({
    ...size,
    colors: "truecolor",
    view: (frame: Frame) => {
      drawn++
      text(frame, 0, 0, "plain")
    },
  })
  const before = drawn
  app.input("\x1b]11;rgb:2828/2c2c/3434\x1b\\")
  assert.equal(drawn, before, "the view isn't drawn again")
  assert.equal(app.cell(0, 0).bg, "default")
})

test("a surface that appears before the answer is painted when it comes", () => {
  let open = false
  let drawn = 0
  const app = createTestApp({
    columns: 20,
    rows: 8,
    colors: "truecolor",
    view: (frame: Frame) => {
      drawn++
      if (open) {
        Dialog.Root(frame, { id: "dialog", title: "T", defaultOpen: true }, (root) =>
          Dialog.Content(root, { x: 0, y: 0, columns: 12, rows: 4 }),
        )
      } else {
        text(frame, 0, 0, "plain")
      }
    },
    keys: (key: Key) => {
      if (key.name === "char" && key.text === "o") {
        open = true
        return true
      }
      return false
    },
  })
  app.press("o")
  const before = drawn
  app.input("\x1b]11;rgb:2828/2c2c/3434\x1b\\")
  assert.ok(drawn > before, "the answer draws the view once for the surface it missed")
  assert.equal(app.cell(1, 1).bg, DARK_SURFACE)
})

test("a custom view that asks for the surface is drawn when the answer comes", () => {
  let drawn = 0
  const view = (frame: Frame) => {
    drawn++
    const surface = surfaceOf(frame.theme, frame.tint)
    text(frame, 0, 0, surface === null ? "plain" : "custom", surface ?? 0)
  }
  const app = createTestApp({ columns: 8, rows: 1, colors: "truecolor", view })
  const before = drawn
  app.input("\x1b]11;rgb:2828/2c2c/3434\x1b\\")
  assert.ok(drawn > before, "the answer draws the view")
  assert.equal(app.screen()[0], "custom")
  assert.equal(app.cell(0, 0).bg, DARK_SURFACE)
})

test("an app turns surfaces off, or keeps its own", () => {
  const off = createTestApp({
    ...size,
    colors: "truecolor",
    background: DARK,
    surfaces: false,
    view: kit,
  })
  assert.equal(off.frame.background, DARK, "the background is still known")
  assert.equal(off.cell(0, 1).bg, "default")
  assert.equal(off.screen()[0], "[ Go ]  [ Stop ]")

  const own = createTestApp({
    ...size,
    colors: "truecolor",
    background: DARK,
    theme: { ...defaultTheme, surface: { bg: 4 } },
    view: kit,
  })
  assert.equal(own.cell(0, 1).bg, 4, "a theme's own surface stays")
  const set = createTestApp({
    ...size,
    colors: "truecolor",
    theme: { ...defaultTheme, surface: { bg: 4 } },
    view: kit,
  })
  assert.equal(set.cell(0, 1).bg, 4, "and needs no answer from the terminal")

  const spread = createTestApp({
    ...size,
    colors: "truecolor",
    background: DARK,
    theme: { ...defaultTheme, primary: { fg: 5 } },
    view: kit,
  })
  assert.equal(spread.cell(0, 1).bg, DARK_SURFACE, "a theme spread from the default takes the tint")

  const none = createTestApp({
    ...size,
    colors: "truecolor",
    background: DARK,
    theme: { ...defaultTheme, surface: {} },
    view: kit,
  })
  assert.equal(none.cell(0, 1).bg, "default", "an empty surface is none")

  // What an app draws its own raised things in: the tint for "auto", its own, or nothing.
  assert.deepEqual(spread.frame.tint, { bg: DARK_SURFACE })
  assert.deepEqual(surfaceOf(spread.frame.theme, spread.frame.tint), { bg: DARK_SURFACE })
  assert.deepEqual(surfaceOf(own.frame.theme, own.frame.tint), { bg: 4 })
  assert.equal(surfaceOf(none.frame.theme, none.frame.tint), null)
  assert.equal(off.frame.tint, null)
  assert.equal(surfaceOf(off.frame.theme, off.frame.tint), null)

  const old = createTestApp({
    ...classic,
    ...size,
    colors: "truecolor",
    background: DARK,
    view: kit,
  })
  assert.equal(old.cell(0, 1).bg, "default", "the classic look has none")
  assert.equal(old.screen()[0], "[ Go ]  [ Stop ]")
})

test("an instance with a background of its own keeps it", () => {
  const app = createTestApp({
    columns: 12,
    rows: 3,
    colors: "truecolor",
    background: DARK,
    view: (frame) => {
      Input.Root(frame, { id: "name", defaultValue: "Ada", style: { bg: 2 } }, (root) =>
        Input.Field(root, { x: 0, y: 0, columns: 10, rows: 1 }),
      )
      Input.Root(frame, { id: "bold", defaultValue: "Ada", style: { bold: true } }, (root) =>
        Input.Field(root, { x: 0, y: 1, columns: 10, rows: 1 }),
      )
      Listbox.Root(frame, { id: "list", items: choices, style: { bg: 2 } }, (root) =>
        Listbox.Content(root, { x: 0, y: 2, columns: 10, rows: 1 }),
      )
    },
  })
  assert.equal(app.cell(0, 0).bg, 2)
  assert.equal(app.cell(9, 0).bg, "default", "and isn't filled past its text")
  assert.equal(app.cell(0, 1).bg, DARK_SURFACE, "a style with no background goes over the surface")
  assert.equal(app.cell(0, 1).bold, true)
  assert.equal(app.cell(1, 2).bg, 2)
})

test("one component takes a surface of its own, or asks for the terminal's in a theme without one", () => {
  const app = createTestApp({
    ...classic,
    columns: 12,
    rows: 3,
    colors: "truecolor",
    background: DARK,
    view: (frame) => {
      Input.Root(frame, { id: "plain", defaultValue: "Ada" }, (root) =>
        Input.Field(root, { x: 0, y: 0, columns: 10, rows: 1 }),
      )
      Input.Root(frame, { id: "own", defaultValue: "Ada", theme: { surface: { bg: 4 } } }, (root) =>
        Input.Field(root, { x: 0, y: 1, columns: 10, rows: 1 }),
      )
      Input.Root(frame, { id: "auto", defaultValue: "Ada", theme: { surface: "auto" } }, (root) =>
        Input.Field(root, { x: 0, y: 2, columns: 10, rows: 1 }),
      )
    },
  })
  assert.equal(app.cell(0, 0).bg, "default")
  assert.equal(app.cell(0, 1).bg, 4)
  assert.equal(app.cell(0, 2).bg, DARK_SURFACE)
})

test("fewer than every color gets no surface", () => {
  const app = createTestApp({ ...size, colors: "256", background: DARK, view: kit })
  assert.equal(app.frame.background, DARK)
  assert.equal(app.cell(0, 1).bg, "default")
})

function fakeTerminal(isTTY: boolean) {
  const written: string[] = []
  const output: TerminalOutput = {
    isTTY,
    columns: 20,
    rows: 4,
    write(bytes) {
      written.push(typeof bytes === "string" ? bytes : new TextDecoder().decode(bytes))
      return true
    },
    on() {
      return output
    },
    off() {
      return output
    },
  }
  const listeners: ((chunk: Uint8Array) => void)[] = []
  const input: TerminalInput = {
    isTTY: false,
    on(_event, listener) {
      listeners.push(listener)
      return input
    },
    off() {
      return input
    },
    resume() {
      return input
    },
    pause() {
      return input
    },
  }
  return {
    input,
    output,
    text: () => written.join(""),
    emit(chunk: string) {
      const bytes = new TextEncoder().encode(chunk)
      for (const listener of listeners) {
        listener(bytes)
      }
    },
  }
}

const QUESTION = "\x1b]11;?\x1b\\"

test("an app asks the terminal for its background once, after its first frame", () => {
  const stream = fakeTerminal(true)
  const app = runApp({ ...stream, colors: "truecolor", view: kit })
  app.stop()
  const output = stream.text()
  assert.equal(output.split(QUESTION).length, 2)
  assert.ok(output.indexOf("Ada") < output.indexOf(QUESTION), "the frame doesn't wait")
})

test("a view with nothing on a surface asks for nothing", () => {
  const stream = fakeTerminal(true)
  const app = runApp({
    ...stream,
    colors: "truecolor",
    view: (frame: Frame) => {
      text(frame, 0, 0, "plain")
    },
  })
  app.stop()
  assert.ok(!stream.text().includes(QUESTION))
})

test("a view that asks for the surface asks for the background", () => {
  const stream = fakeTerminal(true)
  const app = runApp({
    ...stream,
    colors: "truecolor",
    view: (frame: Frame) => {
      const surface = surfaceOf(frame.theme, frame.tint)
      text(frame, 0, 0, "x", surface ?? 0)
    },
  })
  app.stop()
  assert.ok(stream.text().includes(QUESTION))
})

test("a surface that appears later asks then", async () => {
  const stream = fakeTerminal(true)
  let open = false
  const app = runApp({
    ...stream,
    colors: "truecolor",
    view: (frame: Frame) => {
      if (open) {
        Dialog.Root(frame, { id: "dialog", title: "T", defaultOpen: true }, (root) =>
          Dialog.Content(root, { x: 0, y: 0, columns: 12, rows: 4 }),
        )
      } else {
        text(frame, 0, 0, "plain")
      }
    },
    keys: (key) => {
      if (key.name === "char" && key.text === "o") {
        open = true
        return true
      }
      return false
    },
  })
  assert.ok(!stream.text().includes(QUESTION), "nothing on a surface yet")
  stream.emit("o")
  await new Promise((resolve) => setImmediate(resolve))
  assert.ok(stream.text().includes(QUESTION), "the dialog's frame asks")
  app.stop()
})

test("an app doesn't ask when it couldn't use the answer", () => {
  const off = fakeTerminal(true)
  runApp({ ...off, colors: "truecolor", surfaces: false, view: kit }).stop()
  assert.ok(!off.text().includes(QUESTION), "surfaces are off")
  const few = fakeTerminal(true)
  runApp({ ...few, colors: "16", view: kit }).stop()
  assert.ok(!few.text().includes(QUESTION), "sixteen colors")
  const piped = fakeTerminal(false)
  runApp({ ...piped, colors: "truecolor", view: kit }).stop()
  assert.ok(!piped.text().includes(QUESTION), "not a terminal")
})
