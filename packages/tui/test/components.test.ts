import assert from "node:assert/strict"
import { test } from "node:test"
import {
  clusterAt,
  clusterEnd,
  createTestApp,
  createTextEditing,
  createTypeahead,
  Dialog,
  type Frame,
  Input,
  type KeyName,
  Listbox,
  ScrollArea,
  split,
} from "../src/index.ts"

function key(name: string, text = "", mods: { ctrl?: boolean; alt?: boolean } = {}) {
  return {
    name: name as KeyName,
    text,
    ctrl: mods.ctrl ?? false,
    alt: mods.alt ?? false,
    shift: false,
    base: name === "char" ? text.toLowerCase() : name,
    event: "press" as const,
    alone: true,
  }
}

function appleLabel() {
  return "Apple"
}

function limitedInput(maxLength: number | undefined, initial = "") {
  const state = { value: initial, api: null as { setValue: (value: string) => void } | null }
  const app = createTestApp({
    view: (frame: Frame) =>
      Input.Root(
        frame,
        { value: state.value, maxLength, onValueChange: (value) => (state.value = value) },
        (root) => {
          state.api = root.api
          Input.Field(root, frame.rect)
        },
      ),
  })
  return { app, state }
}

const fruits = [
  { value: "apple", label: "Apple" },
  { value: "banana", label: "Banana" },
  { value: "blueberry", label: "Blueberry" },
  { value: "cherry", label: "Cherry" },
]

test("a listbox moves its highlight with the arrows and picks with Enter", () => {
  const picks: string[] = []
  const app = createTestApp({
    columns: 20,
    rows: 4,
    view: (frame) =>
      Listbox.Root(
        frame,
        {
          items: fruits,
          onValueChange: (value, details) => picks.push(`${value} ${details.reason}`),
        },
        (root) => Listbox.Content(root, frame.rect),
      ),
  })
  assert.equal(app.focused(), "listbox/content")
  assert.deepEqual(app.screen(), [" Apple", " Banana", " Blueberry", " Cherry"])
  app.press("down")
  app.press("down")
  app.press("enter")
  assert.deepEqual(picks, ["blueberry item-press"])
  app.press("end")
  app.press("up")
  app.press("enter")
  assert.deepEqual(picks, ["blueberry item-press", "blueberry item-press"])
})

test("a listbox scrolls to keep the highlight in view", () => {
  const app = createTestApp({
    columns: 20,
    rows: 2,
    view: (frame) =>
      Listbox.Root(frame, { items: fruits }, (root) => Listbox.Content(root, frame.rect)),
  })
  app.press("end")
  assert.deepEqual(app.screen(), [" Blueberry", " Cherry"])
  app.press("home")
  assert.deepEqual(app.screen(), [" Apple", " Banana"])
})

test("typeahead finds an item by its label, and one letter again moves on", () => {
  let highlighted = ""
  const app = createTestApp({
    view: (frame) =>
      Listbox.Root(
        frame,
        { items: fruits, onHighlight: (value) => (highlighted = value) },
        (root) => Listbox.Content(root, frame.rect),
      ),
  })
  app.type("b")
  assert.equal(highlighted, "banana")
  app.type("b")
  assert.equal(highlighted, "blueberry")
  app.type("c")
  assert.equal(highlighted, "cherry")
})

test("a controlled listbox keeps its value until the owner changes it", () => {
  const app = createTestApp({
    view: (frame) =>
      Listbox.Root(frame, { items: fruits, value: "apple" }, (root) => {
        Listbox.Content(root, frame.rect)
        assert.equal(root.state.value.get(), "apple")
      }),
  })
  app.press("down")
  app.press("enter")
  app.screen()
})

test("a listbox reads items changed in place on the next frame", () => {
  const items = [
    { value: "a", label: "Alpha" },
    { value: "b", label: "Beta" },
  ]
  const app = createTestApp({
    columns: 10,
    rows: 2,
    view: (frame) => Listbox.Root(frame, { items }, (root) => Listbox.Content(root, frame.rect)),
  })
  assert.deepEqual(app.screen(), [" Alpha", " Beta"])
  items[1] = { value: "b", label: "Bravo" }
  app.frame.redraw()
  assert.deepEqual(app.screen(), [" Alpha", " Bravo"])
})

test("a listbox reads a middle value changed in place on the next arrow", () => {
  const items = Array.from({ length: 2000 }, (_, index) => ({
    value: `item-${index}`,
    label: `Item ${index}`,
  }))
  let highlighted = ""
  const app = createTestApp({
    columns: 20,
    rows: 3,
    view: (frame) =>
      Listbox.Root(
        frame,
        {
          items,
          defaultHighlighted: "item-1000",
          onHighlight: (value) => (highlighted = value),
        },
        (root) => Listbox.Content(root, frame.rect),
      ),
  })
  app.press("down")
  assert.equal(highlighted, "item-1001")
  items[1002] = { value: "changed", label: "Changed" }
  app.frame.redraw()
  app.settle()
  app.press("down")
  assert.equal(highlighted, "changed")
})

test("a listbox keeps its hint as items move, and when its owner refuses the keys", () => {
  let reads = 0
  const items = Array.from({ length: 2000 }, (_, index) => ({
    get value() {
      reads++
      return `item-${index}`
    },
    label: `Item ${index}`,
  }))
  let chosen = "item-1000"
  let state: { highlightIndex: number } | undefined
  const app = createTestApp({
    columns: 20,
    rows: 3,
    view: (frame) =>
      Listbox.Root(frame, { items, highlighted: chosen }, (root) => {
        state = root.state
        Listbox.Content(root, frame.rect)
      }),
  })
  assert.deepEqual(app.screen(), [" Item 998", " Item 999", " Item 1000"])
  reads = 0
  app.frame.redraw()
  app.settle()
  assert.ok(reads < 50, "a draw off the hint reads the rows near it, not the list")
  app.press("down")
  assert.deepEqual(app.screen(), [" Item 998", " Item 999", " Item 1000"])
  assert.equal(state?.highlightIndex, 1000, "a refused key leaves the hint on the highlight")
  const moved = items[1000]!
  items.splice(1000, 1)
  items.unshift(moved)
  app.frame.redraw()
  app.settle()
  assert.deepEqual(app.screen(), [" Item 1000", " Item 0", " Item 1"])
  assert.equal(state?.highlightIndex, 0, "the hint follows the item a reorder moved")
  chosen = "item-0"
  app.frame.redraw()
  app.settle()
  assert.equal(state?.highlightIndex, 1, "the hint follows the item the owner picks")
})

test("a listbox reads loop from the current props", () => {
  let loop = true
  let highlighted = ""
  const app = createTestApp({
    columns: 20,
    rows: 4,
    view: (frame) =>
      Listbox.Root(
        frame,
        { items: fruits, loop, onHighlight: (value) => (highlighted = value) },
        (root) => Listbox.Content(root, frame.rect),
      ),
  })
  app.press("up")
  assert.equal(highlighted, "cherry")
  loop = false
  app.frame.redraw()
  app.settle()
  app.press("down")
  assert.equal(highlighted, "cherry", "the last item stays when looping is off")
})

test("a change can be canceled", () => {
  let value = ""
  const app = createTestApp({
    view: (frame) =>
      Input.Root(
        frame,
        {
          onValueChange: (next, details) => {
            if (next.includes("x")) {
              assert.equal(details.canceled, false)
              details.cancel()
              assert.equal(details.canceled, true)
            }
          },
        },
        (root) => {
          value = root.state.value.get()
          Input.Field(root, frame.rect)
        },
      ),
  })
  app.type("abxc")
  assert.equal(value, "abc")
})

test("an input's api clears its text", () => {
  const ref: { api: { clear: () => boolean } | null } = { api: null }
  const app = createTestApp({
    columns: 20,
    rows: 1,
    view: (frame) =>
      Input.Root(frame, { defaultValue: "hello" }, (root) => {
        ref.api = root.api
        Input.Field(root, frame.rect)
      }),
  })
  assert.deepEqual(app.screen(), ["hello"])
  assert.equal(ref.api?.clear(), true)
  app.settle()
  assert.deepEqual(app.screen(), [""])
  assert.equal(ref.api?.clear(), false)
})

test("an input's maxLength keeps whole characters, as a textarea does", () => {
  const family = "👨‍👩‍👧‍👦"
  const typed = limitedInput(1)
  typed.app.type("😀")
  assert.equal(typed.state.value, "")
  const room = limitedInput(5)
  room.app.type("abc")
  room.app.input("\x1b[200~😀😀\x1b[201~")
  assert.equal(room.state.value, "abc😀")
  assert.doesNotMatch(room.state.value, /\p{Cs}/u)
  for (const { maxLength, pasted } of [
    { maxLength: 4, pasted: "🇺x" },
    { maxLength: 4, pasted: "🇺" },
    { maxLength: undefined, pasted: "🇺" },
  ]) {
    const joining = limitedInput(maxLength, "🇸")
    joining.app.press("home")
    joining.app.input(`\x1b[200~${pasted}\x1b[201~`)
    assert.equal(joining.state.value, "🇺🇸", `${pasted} at ${maxLength ?? "no limit"}`)
    assert.deepEqual(joining.app.frame.cursor, { x: 2, y: 0 })
    joining.app.press("backspace")
    assert.equal(joining.state.value, "")
  }
  const deleting = limitedInput(undefined, "🇺x🇸")
  deleting.app.press("home")
  deleting.app.press("right")
  deleting.app.press("delete")
  assert.equal(deleting.state.value, "🇺🇸")
  assert.deepEqual(deleting.app.frame.cursor, { x: 2, y: 0 })
  deleting.app.press("backspace")
  assert.equal(deleting.state.value, "")
  for (const { maxLength, given, value } of [
    { maxLength: 10, given: family, value: "" },
    { maxLength: 2.5, given: "abc", value: "ab" },
  ]) {
    const { app, state } = limitedInput(maxLength)
    state.api?.setValue(given)
    app.settle()
    assert.equal(state.value, value, `${given} at ${maxLength}`)
  }
})

test("a listbox wraps by default, and automatic activation picks as it moves", () => {
  let highlighted = ""
  let picked = ""
  const app = createTestApp({
    view: (frame) =>
      Listbox.Root(
        frame,
        {
          items: fruits,
          activation: "automatic",
          onHighlight: (value) => (highlighted = value),
          onValueChange: (value) => (picked = value),
        },
        (root) => Listbox.Content(root, frame.rect),
      ),
  })
  app.press("up")
  assert.equal(highlighted, "cherry")
  assert.equal(picked, "cherry")
  app.press("down")
  assert.equal(highlighted, "apple")
  assert.equal(picked, "apple")
})

test("canceling a highlight under automatic activation leaves the selection and highlight", () => {
  let highlighted = ""
  let picked = ""
  const app = createTestApp({
    view: (frame) =>
      Listbox.Root(
        frame,
        {
          items: fruits,
          activation: "automatic",
          onHighlight: (value, details) => {
            highlighted = value
            details.cancel()
          },
          onValueChange: (value) => (picked = value),
        },
        (root) => Listbox.Content(root, frame.rect),
      ),
  })
  app.press("down")
  assert.equal(highlighted, "banana")
  assert.equal(picked, "")
  app.press("c")
  assert.equal(highlighted, "cherry")
  assert.equal(picked, "")
  assert.equal(app.cell(1, 0).inverse, true)
  assert.equal(app.cell(1, 1).inverse, false)
})

test("an input edits like a shell and takes a paste whole", () => {
  let submitted = ""
  const app = createTestApp({
    columns: 30,
    rows: 1,
    view: (frame) =>
      Input.Root(frame, { onSubmit: (value) => (submitted = value) }, (root) =>
        Input.Field(root, frame.rect),
      ),
  })
  app.type("hello world")
  app.press("ctrl+w")
  assert.deepEqual(app.screen(), ["hello"])
  app.input("\x1b[200~there\nfriend\x1b[201~")
  assert.deepEqual(app.screen(), ["hello there friend"])
  app.press("ctrl+a")
  app.type(">")
  app.press("enter")
  assert.equal(submitted, ">hello there friend")
  assert.deepEqual(app.frame.cursor, { x: 1, y: 0 })
})

test("an input scrolls sideways to keep the cursor in view, wide characters included", () => {
  const app = createTestApp({
    columns: 6,
    rows: 1,
    view: (frame) => Input.Root(frame, {}, (root) => Input.Field(root, frame.rect)),
  })
  app.type("漢字かなabc")
  assert.deepEqual(app.screen(), ["なabc"])
  assert.deepEqual(app.frame.cursor, { x: 5, y: 0 })
  app.press("home")
  assert.deepEqual(app.screen(), ["漢字か"])
  assert.deepEqual(app.frame.cursor, { x: 0, y: 0 })
})

test("a scrolled input starts at a character, so its cursor meets its text", () => {
  const app = createTestApp({
    columns: 4,
    rows: 1,
    view: (frame) => Input.Root(frame, {}, (root) => Input.Field(root, frame.rect)),
  })
  app.type("你好世界")
  assert.deepEqual(app.screen(), ["界"])
  assert.deepEqual(app.frame.cursor, { x: 2, y: 0 })
  app.press("left")
  assert.deepEqual(app.frame.cursor, { x: 0, y: 0 })
  app.type("a")
  assert.deepEqual(app.screen(), ["a界"])
  assert.deepEqual(app.frame.cursor, { x: 1, y: 0 })
})

test("a click on a scrolled input puts the cursor before the character clicked", () => {
  const app = createTestApp({
    columns: 4,
    rows: 1,
    mouse: true,
    view: (frame) => Input.Root(frame, {}, (root) => Input.Field(root, frame.rect)),
  })
  app.type("你好世界")
  // The view starts at 界, so its first column is where 界 starts.
  app.click(0, 0)
  app.type("x")
  assert.deepEqual(app.screen(), ["x界"])
})

test("a scrolled input keeps the cursor on a character through a long run of wide text", () => {
  const app = createTestApp({
    columns: 4,
    rows: 1,
    view: (frame) => Input.Root(frame, {}, (root) => Input.Field(root, frame.rect)),
  })
  app.type("👍🏽".repeat(500))
  for (let step = 0; step <= 500; step++) {
    const x = app.frame.cursor?.x ?? -1
    assert.equal(x % 2, 0, `step ${step} put the cursor at column ${x}`)
    assert.equal(x >= 0 && x < 4, true, `step ${step} put the cursor at column ${x}`)
    if (step === 0) {
      assert.deepEqual(app.screen(), ["👍🏽"])
    }
    app.press("left")
  }
})

test("a placeholder shows while an input is empty", () => {
  const app = createTestApp({
    columns: 20,
    rows: 1,
    view: (frame) =>
      Input.Root(frame, { placeholder: "Search" }, (root) => Input.Field(root, frame.rect)),
  })
  assert.deepEqual(app.screen(), ["Search"])
  app.type("a")
  assert.deepEqual(app.screen(), ["a"])
})

test("Tab moves the focus between parts, and Shift+Tab back", () => {
  const app = createTestApp({
    view: (frame) => {
      const [top, bottom] = split(frame.rect, "rows", [1, -1])
      Input.Root(frame, { id: "query" }, (root) => Input.Field(root, top))
      Listbox.Root(frame, { id: "results", items: fruits }, (root) => Listbox.Content(root, bottom))
    },
  })
  assert.equal(app.focused(), "query/field")
  app.press("tab")
  assert.equal(app.focused(), "results/content")
  app.press("tab")
  assert.equal(app.focused(), "query/field")
  app.press("shift+tab")
  assert.equal(app.focused(), "results/content")
})

test("an open dialog keeps the keys and the focus, and Escape closes it", () => {
  let open = true
  let appKeys = 0
  function view(frame: Frame) {
    Listbox.Root(frame, { id: "behind", items: fruits }, (root) =>
      Listbox.Content(root, frame.rect),
    )
    Dialog.Root(frame, { open, title: "Name", onOpenChange: (next) => (open = next) }, (root) =>
      Dialog.Content(root, { x: 2, y: 1, columns: 16, rows: 3 }, (content) =>
        Input.Root(frame, { id: "name" }, (field) => Input.Field(field, content.rect)),
      ),
    )
  }
  const app = createTestApp({
    columns: 20,
    rows: 6,
    view,
    keys: () => {
      appKeys++
      return true
    },
  })
  assert.equal(app.focused(), "name/field")
  app.press("tab")
  assert.equal(app.focused(), "name/field", "Tab stays inside")
  app.type("Ada")
  assert.equal(app.screen()[2], " B│Ada           │")
  app.press("f5")
  assert.equal(appKeys, 0, "nothing behind it hears a key")
  app.press("escape")
  assert.equal(open, false)
  assert.equal(app.focused(), "behind/content")
  app.press("f5")
  assert.equal(appKeys, 1)
})

test("a scroll area scrolls by row, by page and to either end, with a bar", () => {
  const lines = Array.from({ length: 20 }, (_, index) => `line ${index + 1}`)
  const app = createTestApp({
    columns: 10,
    rows: 4,
    view: (frame) =>
      ScrollArea.Root(frame, { lines }, (root) => ScrollArea.Viewport(root, frame.rect)),
  })
  assert.deepEqual(app.screen(), ["line 1   ┃", "line 2", "line 3", "line 4"])
  app.press("down")
  assert.equal(app.screen()[0], "line 2   ┃")
  app.press("pagedown")
  assert.equal(app.screen()[0], "line 5")
  app.press("end")
  assert.deepEqual(app.screen(), ["line 17", "line 18", "line 19", "line 20  ┃"])
  app.press("home")
  assert.equal(app.screen()[0], "line 1   ┃")
})

test("a scroll area that sticks to the end reports Home's row", () => {
  const changes: string[] = []
  const app = createTestApp({
    columns: 10,
    rows: 4,
    view: (frame) =>
      ScrollArea.Root(
        frame,
        {
          id: "log",
          lines: Array.from({ length: 20 }, (_, index) => `line ${index}`),
          stickToEnd: true,
          onOffsetChange: (offset, details) => changes.push(`${offset} ${details.reason}`),
        },
        (root) => ScrollArea.Viewport(root, frame.rect),
      ),
  })
  assert.deepEqual(app.screen(), ["line 16", "line 17", "line 18", "line 19  ┃"])
  app.press("home")
  assert.deepEqual(changes, ["0 keyboard"])
  assert.deepEqual(app.screen(), ["line 0   ┃", "line 1", "line 2", "line 3"])
  app.press("home")
  assert.deepEqual(changes, ["0 keyboard"])
})

test("state lasts while a component is drawn, and resets after it isn't", () => {
  let shown = true
  const app = createTestApp({
    columns: 10,
    rows: 1,
    view: (frame) => {
      if (shown) {
        Input.Root(frame, {}, (root) => Input.Field(root, frame.rect))
      }
    },
  })
  app.type("abc")
  shown = false
  app.frame.redraw()
  assert.deepEqual(app.screen(), [""])
  shown = true
  app.frame.redraw()
  assert.deepEqual(app.screen(), [""])
})

test("text editing moves by word and deletes by word", () => {
  const { edit } = createTextEditing()
  const state = { value: "one two  three", cursor: 14 }
  assert.equal(edit(state, key("left", "", { alt: true }))?.cursor, 9)
  assert.equal(edit({ ...state, cursor: 9 }, key("left", "", { alt: true }))?.cursor, 4)
  assert.equal(edit({ ...state, cursor: 0 }, key("right", "", { ctrl: true }))?.cursor, 3)
  assert.equal(edit(state, key("backspace", "", { alt: true }))?.value, "one two  ")
  assert.equal(edit({ ...state, cursor: 4 }, key("char", "k", { ctrl: true }))?.value, "one ")
  assert.equal(edit({ value: "a👍🏽", cursor: 5 }, key("backspace"))?.value, "a", "a whole emoji")
  assert.equal(edit({ value: "", cursor: 0 }, key("backspace")), null)
})

const wordChar = (char: string) =>
  char !== "" && !/\s/.test(char) && !/[.,;:!?'"()[\]{}<>/\\|`~@#$%^&*+=-]/.test(char)

/** The word move as a cluster-by-cluster walk back from the cursor, the slow way it reads. */
function slowWordBefore(text: string, index: number) {
  const previous = (from: number) => {
    let at = 0
    let before = 0
    while (at < from && at < text.length) {
      before = at
      at = clusterEnd(clusterAt(text, at))
    }
    return before
  }
  let at = index
  while (at > 0 && !wordChar(text[previous(at)] ?? "")) {
    at = previous(at)
  }
  while (at > 0 && wordChar(text[previous(at)] ?? "")) {
    at = previous(at)
  }
  return at
}

test("a word move lands where a walk back over the clusters lands, at every cursor", () => {
  const { edit } = createTextEditing()
  const lines = [
    "one two  three",
    "  leading, and trailing ...  ",
    "snake_case and kebab-case, url https://example.com/a?b=c#d!",
    "a👍🏽b 🇺🇸 👍🏽👨‍👩‍👧 e\u0301x 1️⃣key",
    "word\u00a0nbsp\u00a0here",
    "((((( )))))....;;;;",
  ]
  for (const value of lines) {
    for (let cursor = 0; cursor <= value.length; cursor++) {
      const at = slowWordBefore(value, cursor)
      const where = `cursor ${cursor} of ${JSON.stringify(value)}`
      assert.equal(edit({ value, cursor }, key("left", "", { alt: true }))?.cursor, at, where)
      assert.equal(edit({ value, cursor }, key("left", "", { ctrl: true }))?.cursor, at, where)
      assert.equal(edit({ value, cursor }, key("char", "b", { alt: true }))?.cursor, at, where)
      const back = edit({ value, cursor }, key("backspace", "", { alt: true }))
      if (at === cursor) {
        assert.equal(back, null, where)
      } else {
        assert.equal(back?.value, value.slice(0, at) + value.slice(cursor), where)
      }
      const wiped = edit({ value, cursor }, key("char", "w", { ctrl: true }))
      if (at === cursor) {
        assert.equal(wiped, null, where)
      } else {
        assert.equal(wiped?.value, value.slice(0, at) + value.slice(cursor), where)
      }
    }
  }
})

test("a word move over a long token lands at its start", () => {
  const { edit } = createTextEditing()
  const token = "x".repeat(32_000)
  const value = `keep ${token}`
  assert.equal(edit({ value, cursor: value.length }, key("left", "", { alt: true }))?.cursor, 5)
  assert.equal(
    edit({ value, cursor: value.length }, key("char", "b", { alt: true }))?.cursor,
    5,
    "the whole token is one word, however long",
  )
  assert.equal(
    edit({ value, cursor: value.length }, key("backspace", "", { alt: true }))?.value,
    "keep ",
  )
})

test("typeahead matches labels whatever the case of the keys", () => {
  const typeahead = createTypeahead({ now: () => 0 })
  const values = ["apple", "banana"]
  assert.equal(
    typeahead.find(values, (value) => value, "", key("char", "A")),
    "apple",
  )
  typeahead.reset()
  assert.equal(
    typeahead.findIndex(2, (index) => values[index], -1, key("char", "B")),
    1,
  )
})

test("typeahead skips items that cannot be chosen", () => {
  const typeahead = createTypeahead({ now: () => 0 })
  const values = ["apple", "apricot", "banana"]
  assert.equal(
    typeahead.find(
      values,
      (value) => value,
      "",
      key("char", "a"),
      (value) => value === "apple",
    ),
    "apricot",
  )
  typeahead.reset()
  assert.equal(
    typeahead.find(
      values,
      (value) => value,
      "",
      key("char", "a"),
      () => true,
    ),
    null,
  )
})

test("typeahead cycles through values with repeated letters", () => {
  const typeahead = createTypeahead({ now: () => 0 })
  const values = ["apple", "apricot", "avocado", "banana"]
  assert.equal(
    typeahead.find(values, (value) => value, "", key("char", "a")),
    "apple",
  )
  assert.equal(
    typeahead.find(values, (value) => value, "apple", key("char", "a")),
    "apricot",
  )
  assert.equal(
    typeahead.find(values, (value) => value, "apricot", key("char", "a")),
    "avocado",
  )
})

test("typeahead finds an index and skips the items it cannot choose", () => {
  const typeahead = createTypeahead({ now: () => 0 })
  const labels = ["Apple", "Apricot", "Banana"]
  const labelAt = (index: number) => labels[index]
  assert.equal(
    typeahead.findIndex(3, labelAt, -1, key("char", "a"), (index) => index === 0),
    1,
  )
  typeahead.reset()
  assert.equal(typeahead.findIndex(3, labelAt, 0, key("char", "b")), 2)
  assert.equal(typeahead.findIndex(0, labelAt, 0, key("char", "a")), null)
  assert.equal(typeahead.findIndex(3, labelAt, 0, key("down")), null)
})

test("typeahead reports a multi-letter query within its timeout", () => {
  let time = 0
  const typeahead = createTypeahead({ now: () => time })
  assert.equal(typeahead.isTyping(), false)
  typeahead.findIndex(1, appleLabel, -1, key("char", "a"))
  assert.equal(typeahead.isTyping(), false)
  time = 100
  typeahead.findIndex(1, appleLabel, -1, key("char", "p"))
  assert.equal(typeahead.isTyping(), true)
  time = 700
  assert.equal(typeahead.isTyping(), false)
  typeahead.reset()
  assert.equal(typeahead.isTyping(), false)
})

test("typeahead starts over after a pause", () => {
  let time = 0
  const typeahead = createTypeahead({ now: () => time })
  const values = ["apple", "apricot", "banana"]
  assert.equal(
    typeahead.find(values, (v) => v, "", key("char", "a")),
    "apple",
  )
  time = 100
  assert.equal(
    typeahead.find(values, (v) => v, "apple", key("char", "p")),
    "apple",
  )
  time = 2000
  assert.equal(
    typeahead.find(values, (v) => v, "apple", key("char", "b")),
    "banana",
  )
})

test("a scroll area scrolls to either end and says where it is", () => {
  const ref: {
    api: {
      scrollToEnd: () => void
      scrollToStart: () => void
      isAtEnd: () => boolean
      isAtStart: () => boolean
    } | null
  } = { api: null }
  createTestApp({
    columns: 10,
    rows: 2,
    view: (frame) =>
      ScrollArea.Root(frame, { id: "log", lines: ["one", "two", "three", "four"] }, (root) => {
        ref.api = root.api
        ScrollArea.Viewport(root, { x: 0, y: 0, columns: 10, rows: 2 })
      }),
  })
  assert.equal(ref.api?.isAtStart(), true)
  assert.equal(ref.api?.isAtEnd(), false)
  ref.api?.scrollToEnd()
  assert.equal(ref.api?.isAtEnd(), true)
  assert.equal(ref.api?.isAtStart(), false)
  ref.api?.scrollToStart()
  assert.equal(ref.api?.isAtStart(), true)
})

test("a controlled input keeps every key of a burst, its owner's value in between", () => {
  let query = ""
  const app = createTestApp({
    columns: 20,
    rows: 1,
    view: (frame) =>
      Input.Root(frame, { value: query, onValueChange: (value) => (query = value) }, (root) =>
        Input.Field(root, frame.rect),
      ),
  })
  app.input("banana")
  assert.equal(query, "banana")
  assert.deepEqual(app.screen(), ["banana"])
})
