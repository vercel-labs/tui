import assert from "node:assert/strict"
import { test } from "node:test"
import {
  createCollection,
  createList,
  createSelection,
  createTestApp,
  createTypeahead,
  definePrimitive,
  type CollectionEntry,
  type Key,
  type KeyName,
  text,
} from "../src/index.ts"

function key(
  name: KeyName,
  extra: { text?: string; ctrl?: boolean; shift?: boolean; wheel?: "down" | "up" } = {},
): Key {
  const item: Key = {
    name,
    text: extra.text ?? "",
    base: name === "char" ? (extra.text ?? "") : name,
    event: "press",
    ctrl: extra.ctrl === true,
    alt: false,
    shift: extra.shift === true,
    alone: true,
  }
  if (extra.wheel) {
    item.mouse = {
      action: extra.wheel === "down" ? "scroll-down" : "scroll-up",
      button: "none",
      x: 0,
      y: 0,
    }
  }
  return item
}

const entries: CollectionEntry[] = [
  { value: "a", label: "Alpha" },
  { value: "b", label: "Bravo", disabled: true },
  { value: "c", label: "Charlie" },
  { value: "d", label: "Delta" },
  { value: "e", label: "Echo" },
]

function harness(
  options: {
    multiple?: boolean
    activation?: "automatic" | "manual"
    loop?: boolean
    multipleClick?: "replace" | "toggle"
    wheelAsArrows?: boolean
    selectAll?: boolean
    cancelHighlight?: boolean
    onEnter?: (current: string, key: Key) => boolean
  } = {},
) {
  const state = { highlighted: "", selected: [] as readonly string[] }
  const changes: string[] = []
  const collection = createCollection({ entries: () => entries })
  const list = createList({
    collection,
    highlighted: {
      get: () => state.highlighted,
      set: (value, reason) => {
        if (options.cancelHighlight === true) {
          changes.push(`cancel:${value}:${reason}`)
          return false
        }
        state.highlighted = value
        changes.push(`highlight:${value}:${reason}`)
        return true
      },
    },
    selected: () => state.selected,
    setSelected: (values, reason) => {
      state.selected = values
      changes.push(`select:${values.join(",")}:${reason}`)
      return true
    },
    selectionMode: () => (options.multiple ? "multiple" : "single"),
    selection: createSelection,
    typeahead: createTypeahead,
    activation: () => options.activation ?? "manual",
    loop: () => options.loop ?? false,
    multipleClick: () => options.multipleClick ?? "replace",
    wheelAsArrows: () => options.wheelAsArrows === true,
    selectAll: () => options.selectAll !== false,
    onEnter: options.onEnter,
  })
  return { list, state, changes }
}

test("current takes the selected value, the highlight, then the first enabled item", () => {
  const run = harness()
  assert.equal(run.list.current(), "a")
  run.state.selected = ["c"]
  assert.equal(run.list.current(), "c")
  run.state.highlighted = "d"
  assert.equal(run.list.current(), "d")
  run.state.highlighted = "b"
  assert.equal(run.list.current(), "c", "a disabled highlight falls back to the selection")
  run.state.selected = []
  assert.equal(run.list.current(), "a")
})

test("navigation skips disabled items and loops when asked", () => {
  const run = harness({ loop: true })
  assert.equal(run.list.keys(key("down")), true)
  assert.equal(run.state.highlighted, "c", "Bravo is disabled")
  assert.equal(run.list.keys(key("down")), true)
  assert.equal(run.state.highlighted, "d")
  assert.equal(run.list.keys(key("up")), true)
  assert.equal(run.state.highlighted, "c")
  assert.equal(run.list.keys(key("home")), true)
  assert.equal(run.state.highlighted, "a")
  assert.equal(run.list.keys(key("end")), true)
  assert.equal(run.state.highlighted, "e")
  assert.equal(run.list.keys(key("down")), true)
  assert.equal(run.state.highlighted, "a", "past the end loops")
})

test("automatic activation selects the item the keys move to", () => {
  const run = harness({ activation: "automatic" })
  run.list.keys(key("down"))
  assert.deepEqual(run.state.selected, ["c"], "the first move selects Charlie")
  run.list.keys(key("down"))
  assert.deepEqual(run.state.selected, ["d"])
})

test("manual activation moves the highlight and Enter selects", () => {
  const run = harness()
  run.list.keys(key("down"))
  assert.deepEqual(run.state.selected, [])
  assert.equal(run.list.keys(key("enter")), true)
  assert.deepEqual(run.state.selected, ["c"])
})

test("typeahead skips disabled labels", () => {
  const run = harness()
  assert.equal(run.list.keys(key("char", { text: "b" })), false)
  assert.equal(run.state.highlighted, "", "Bravo is disabled")
  assert.equal(run.list.keys(key("char", { text: "d" })), true)
  assert.equal(run.state.highlighted, "d")
})

test("multiple picks toggle, Shift extends, and Ctrl+A toggles every enabled item", () => {
  const run = harness({ multiple: true })
  assert.equal(run.list.keys(key("enter")), true)
  assert.deepEqual(run.state.selected, ["a"])
  run.list.keys(key("down"))
  run.list.keys(key("char", { text: " " }))
  assert.deepEqual(run.state.selected, ["a", "c"])
  run.list.keys(key("down", { shift: true }))
  assert.deepEqual(run.state.selected, ["a", "c", "d"])
  assert.equal(run.list.keys(key("char", { text: "a", ctrl: true })), true)
  assert.deepEqual(run.state.selected, ["a", "c", "d", "e"])
  assert.equal(run.list.keys(key("char", { text: "a", ctrl: true })), true)
  assert.deepEqual(run.state.selected, [])
})

test("a canceled highlight does not select under automatic activation", () => {
  const run = harness({ activation: "automatic", cancelHighlight: true })
  assert.equal(run.list.keys(key("down")), true)
  assert.deepEqual(run.state.selected, [])
})

test("Enter and Space are handled even when the selection does not change", () => {
  const run = harness()
  assert.equal(run.list.keys(key("enter")), true)
  assert.equal(run.list.keys(key("enter")), true)
  assert.deepEqual(run.state.selected, ["a"])
})

test("onEnter runs only for a standalone Enter, before selection", () => {
  const entered: string[] = []
  const run = harness({
    onEnter: (current) => {
      entered.push(current)
      return true
    },
  })
  const burst = key("enter")
  burst.alone = false
  assert.equal(run.list.keys(burst), false)
  assert.deepEqual(entered, [])
  assert.equal(run.list.keys(key("enter")), true)
  assert.deepEqual(entered, ["a"])
  assert.deepEqual(run.state.selected, [])
})

test("a plain click replaces a multiple selection unless toggle is asked for", () => {
  const replace = harness({ multiple: true })
  replace.list.pick("c", key("mouse"))
  replace.state.highlighted = "d"
  replace.list.pick("d", key("mouse"))
  assert.deepEqual(replace.state.selected, ["d"], "a plain click replaces")
  const toggle = harness({ multiple: true, multipleClick: "toggle" })
  toggle.list.pick("c", key("mouse"))
  toggle.list.pick("d", key("mouse"))
  assert.deepEqual(toggle.state.selected, ["c", "d"])
})

test("the wheel scrolls the view, or moves the highlight as arrows", () => {
  const run = harness()
  run.list.settle(2)
  assert.equal(run.list.wheel(key("mouse", { wheel: "down" }), 2, 1), true)
  assert.equal(run.list.settle(2), 1)
  const arrows = harness({ wheelAsArrows: true })
  arrows.list.settle(2)
  arrows.list.wheel(key("mouse", { wheel: "down" }), 2, 1)
  assert.equal(arrows.state.highlighted, "c")
})

test("Home reveals the highlighted row after the wheel scrolled it away", () => {
  const run = harness()
  assert.equal(run.list.settle(2), 0)
  run.list.wheel(key("mouse", { wheel: "down" }), 2, 1)
  assert.equal(run.list.settle(2), 1)
  assert.equal(run.list.keys(key("home")), true)
  assert.equal(run.state.highlighted, "a")
  assert.equal(run.list.settle(2), 0)
})

test("settle reveals the highlighted row", () => {
  const run = harness()
  run.state.selected = ["e"]
  assert.equal(run.list.settle(2), 3)
})

test("a primitive can compose createList for keys, wheel, and drawing", () => {
  let selected: readonly string[] = []
  const Row = definePrimitive({
    name: "row-list",
    state: () => ({ highlighted: "" }),
    api: (context, state) => {
      const collection = createCollection({ entries: () => entries })
      const list = createList({
        collection,
        highlighted: {
          get: () => state.highlighted,
          set: (value) => {
            if (state.highlighted === value) {
              return false
            }
            state.highlighted = value
            context.redraw()
            return true
          },
        },
        selected: () => selected,
        setSelected: (values) => {
          selected = values
          context.redraw()
          return true
        },
        selection: createSelection,
        typeahead: createTypeahead,
        loop: () => true,
      })
      return { list }
    },
    slots: (slot, Root) => {
      const Content = slot("content", {
        focusable: true,
        keys: (pressed, part) => part.api.list.keys(pressed),
        wheel: (pressed, part) => part.api.list.wheel(pressed, part.rect.rows, 1),
        draw: (part) => {
          const rows = part.api.list.collection.rows()
          const current = part.api.list.current()
          for (let index = 0; index < rows.length; index++) {
            const row = rows[index]
            const y = part.rect.y + index - part.api.list.settle(part.rect.rows)
            if (y < part.rect.y || y >= part.rect.y + part.rect.rows) {
              continue
            }
            text(part.frame, part.rect.x, y, `${row.value === current ? ">" : " "}${row.label}`)
          }
        },
      })
      return { Root, Content }
    },
  })
  const app = createTestApp({
    columns: 20,
    rows: 3,
    view: (frame) => Row.Root(frame, { id: "rows" }, (root) => Row.Content(root, frame.rect)),
  })
  app.press("down")
  app.press("enter")
  assert.deepEqual(selected, ["c"])
  app.press("d")
  app.press("enter")
  assert.deepEqual(selected, ["d"])
})

test("a plain list without a selection or typeahead only moves the highlight", () => {
  const state = { highlighted: "" }
  const collection = createCollection({ entries: () => entries })
  const list = createList({
    collection,
    highlighted: {
      get: () => state.highlighted,
      set: (value) => {
        state.highlighted = value
        return true
      },
    },
    selected: () => [],
    setSelected: () => false,
    activation: () => "automatic",
  })
  assert.equal(list.selection, null)
  assert.equal(list.keys(key("down")), true)
  assert.equal(state.highlighted, "c", "automatic activation does not select without a selection")
  assert.equal(list.keys(key("char", { text: "d" })), false, "no typeahead")
  assert.equal(state.highlighted, "c")
  assert.equal(list.keys(key("enter")), false, "no selection")
  assert.equal(list.keys(key("char", { text: " " })), false)
  assert.equal(list.select("c"), false)
  assert.equal(list.toggle("c"), false)
  assert.equal(list.pick("c"), false)
})

test("a typeahead without a selection moves the highlight only", () => {
  const state = { highlighted: "" }
  const collection = createCollection({ entries: () => entries })
  const list = createList({
    collection,
    highlighted: {
      get: () => state.highlighted,
      set: (value) => {
        state.highlighted = value
        return true
      },
    },
    selected: () => [],
    setSelected: () => false,
    typeahead: createTypeahead,
  })
  assert.equal(list.selection, null)
  assert.equal(list.keys(key("char", { text: "d" })), true)
  assert.equal(state.highlighted, "d")
  assert.equal(list.keys(key("enter")), false, "no selection")
})
