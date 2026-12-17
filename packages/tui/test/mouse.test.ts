import assert from "node:assert/strict"
import { test } from "node:test"
import { createAgent } from "../src/agent/agent.ts"
import {
  capturePointer,
  CheckboxGroup,
  createKeyReader,
  createTestApp,
  definePrimitive,
  Dialog,
  type Frame,
  Input,
  Listbox,
  ScrollArea,
  split,
  Table,
  Tabs,
} from "../src/index.ts"

/** An SGR mouse report: a button's code, at a cell from 0. */
const click = (x: number, y: number) => `\x1b[<0;${x + 1};${y + 1}M\x1b[<0;${x + 1};${y + 1}m`
const press = (x: number, y: number) => `\x1b[<0;${x + 1};${y + 1}M`
const drag = (x: number, y: number) => `\x1b[<32;${x + 1};${y + 1}M`
const move = (x: number, y: number) => `\x1b[<35;${x + 1};${y + 1}M`
const release = (x: number, y: number) => `\x1b[<0;${x + 1};${y + 1}m`
const wheel = (x: number, y: number, down = true) => `\x1b[<${down ? 65 : 64};${x + 1};${y + 1}M`

/** A part that takes the pointer on a left press, recording every report it gets. */
function createScrub(
  events: string[],
  onCancel?: () => void,
  cancelOnEscape = false,
  takeDrags = true,
) {
  return definePrimitive({
    name: "scrub",
    state: () => ({}),
    api: () => ({}),
    slots: (slot, Root) => {
      const Content = slot("content", {
        focusable: true,
        mouse: (key, part) => {
          const mouse = key.mouse
          if (mouse?.action !== "press" || mouse.button !== "left") {
            return false
          }
          capturePointer(
            part.frame,
            (dragged) => {
              const at = dragged.mouse
              events.push(at ? `${at.action} ${at.x},${at.y}` : dragged.name)
              return takeDrags
            },
            { onCancel, cancelOnEscape },
          )
          return true
        },
      })
      return { Root, Content }
    },
  })
}

test("the mouse arrives as keys: buttons, drags, moves, the wheel and modifiers", () => {
  const events = createKeyReader()
    .read(
      "\x1b[<0;3;2M\x1b[<0;3;2m\x1b[<34;4;5M\x1b[<35;1;1M\x1b[<64;1;1M\x1b[<67;1;1M\x1b[<20;2;2M",
    )
    .map((key) => `${key.mouse?.action} ${key.mouse?.button} ${key.mouse?.x},${key.mouse?.y}`)
  assert.deepEqual(events, [
    "press left 2,1",
    "release left 2,1",
    "drag right 3,4",
    "move none 0,0",
    "scroll-up none 0,0",
    "scroll-right none 0,0",
    "press left 1,1",
  ])
  const [ctrl] = createKeyReader().read("\x1b[<20;2;2M")
  assert.ok(ctrl.ctrl && ctrl.shift && !ctrl.alt)
  // An extra button, a zero cell, a cut-off report: none are keys.
  assert.deepEqual(createKeyReader().read("\x1b[<128;1;1M\x1b[<0;0;1M\x1b[<0;1M"), [])
})

test("a click focuses the part under it and presses the item; the wheel scrolls the view", () => {
  const picked: string[] = []
  const items = ["one", "two", "three", "four"].map((value) => ({ value, label: value }))
  const app = createTestApp({
    mouse: true,
    columns: 20,
    rows: 4,
    view: (frame) => {
      const [left, right] = split(frame.rect, "columns", [10, -1])
      Input.Root(frame, { id: "name" }, (root) => Input.Field(root, { ...right, rows: 1 }))
      Listbox.Root(
        frame,
        { id: "list", items, onValueChange: (value) => picked.push(value) },
        (root) =>
          Listbox.Content(root, left, (content) =>
            items.forEach((item, row) =>
              Listbox.Item(content, { ...left, y: row, rows: 1 }, null, item),
            ),
          ),
      )
    },
  })
  assert.equal(app.focused(), "name/field")
  app.input(click(2, 2))
  assert.equal(app.focused(), "list/content")
  assert.deepEqual(picked, ["three"])
  // Off every part: nothing happens.
  app.input(click(15, 3))
  assert.equal(app.focused(), "list/content")
  app.input(click(12, 0))
  assert.equal(app.focused(), "name/field")
  const scrolled: number[] = []
  const lines = Array.from({ length: 10 }, (_, index) => `line ${index}`)
  const area = createTestApp({
    mouse: true,
    columns: 10,
    rows: 3,
    view: (frame) =>
      ScrollArea.Root(
        frame,
        { id: "log", lines, onOffsetChange: (offset) => scrolled.push(offset) },
        (root) => ScrollArea.Viewport(root, frame.rect),
      ),
  })
  area.input(wheel(1, 1))
  area.input(wheel(1, 1))
  area.input(wheel(1, 1, false))
  // A report counts as three rows, and the view stops at the end.
  assert.deepEqual(scrolled, [3, 6, 3])
})

test("clicks check, open and pick in checkbox groups, tabs and tables, and place the cursor", () => {
  let checked: readonly string[] = []
  let tab = ""
  let row = ""
  let value = "hello world"
  const view = (frame: Frame) => {
    const [top, middle, bottom, field] = split(frame.rect, "rows", [2, 1, 3, 1])
    CheckboxGroup.Root(
      frame,
      {
        id: "todo",
        items: [
          { value: "a", label: "first" },
          { value: "b", label: "second" },
        ],
        onValueChange: (values) => (checked = values),
      },
      (root) => CheckboxGroup.Content(root, top),
    )
    Tabs.Root(
      frame,
      {
        id: "tabs",
        items: [
          { value: "one", label: "One" },
          { value: "two", label: "Two" },
        ],
        onValueChange: (next, details) => (tab = `${next} ${details.reason} ${details.source}`),
      },
      (root) => Tabs.List(root, middle),
    )
    Table.Root(
      frame,
      {
        id: "runs",
        columns: [{ label: "Step" }],
        rows: [
          { value: "1", cells: ["lint"] },
          { value: "2", cells: ["test"] },
        ],
        onValueChange: (next) => (row = next),
      },
      (root) => Table.Content(root, bottom),
    )
    Input.Root(frame, { id: "field", value, onValueChange: (next) => (value = next) }, (root) =>
      Input.Field(root, field),
    )
  }
  const app = createTestApp({ mouse: true, columns: 20, rows: 7, view })
  app.input(click(3, 1))
  assert.deepEqual(checked, ["b"])
  // " One " is cells 0 to 4, " Two " 5 to 9.
  app.input(click(6, 2))
  assert.equal(tab, "two item-press mouse")
  // The header is row 3; its click picks nothing.
  app.input(click(1, 3))
  assert.equal(row, "")
  app.input(click(1, 5))
  assert.equal(row, "2")
  app.input(click(5, 6))
  app.type("!")
  assert.equal(value, "hello! world")
})

test("while a dialog is open, the mouse reaches only what's inside it", () => {
  const keys: string[] = []
  let open = true
  const app = createTestApp({
    mouse: true,
    columns: 20,
    rows: 5,
    view: (frame) => {
      Input.Root(frame, { id: "behind" }, (root) => Input.Field(root, { ...frame.rect, rows: 1 }))
      if (open) {
        Dialog.Root(
          frame,
          { id: "ask", defaultOpen: true, onOpenChange: (next) => (open = next) },
          (root) =>
            Dialog.Content(root, { x: 5, y: 2, columns: 10, rows: 3 }, (content) =>
              Input.Root(frame, { id: "inside" }, (input) =>
                Input.Field(input, { ...content.rect, rows: 1 }),
              ),
            ),
        )
      }
    },
    keys: (key) => {
      keys.push(key.name)
      return false
    },
  })
  assert.equal(app.focused(), "inside/field")
  app.input(click(1, 0))
  assert.equal(app.focused(), "inside/field")
  assert.deepEqual(keys, [])
  open = false
  app.frame.redraw()
  app.input(click(1, 0))
  assert.equal(app.focused(), "behind/field")
  app.input(click(1, 4))
  // The release over the field, then the press and release over nothing.
  assert.deepEqual(keys, ["mouse", "mouse", "mouse"])
  assert.deepEqual(app.frame.pointer, { x: 1, y: 4 })
})

test("a captured drag keeps reporting outside the part, and ends on release", () => {
  const events: string[] = []
  const Scrub = createScrub(events)
  const app = createTestApp({
    mouse: true,
    columns: 20,
    rows: 6,
    view: (frame) =>
      Scrub.Root(frame, {}, (root) => Scrub.Content(root, { x: 2, y: 2, columns: 4, rows: 1 })),
  })
  app.input(press(3, 2))
  assert.deepEqual(app.frame.pointer, { x: 3, y: 2 })
  app.input(move(15, 0))
  assert.deepEqual(app.frame.pointer, { x: 15, y: 0 })
  app.input(drag(1, 5))
  app.input(release(1, 5))
  app.input(drag(1, 5))
  assert.deepEqual(events, ["move 15,0", "drag 1,5", "release 1,5"])
})

test("Escape cancels a capture before the open dialog or the app sees it", () => {
  const events: string[] = []
  let canceled = 0
  let seen = 0
  let open = true
  const Scrub = createScrub(events, () => canceled++, true)
  const app = createTestApp({
    mouse: true,
    columns: 30,
    rows: 10,
    view: (frame) =>
      Dialog.Root(frame, { id: "ask", open, onOpenChange: (next) => (open = next) }, (root) =>
        Dialog.Content(root, { x: 2, y: 2, columns: 20, rows: 5 }, (content) =>
          Scrub.Root(frame, {}, (scrub) =>
            Scrub.Content(scrub, {
              x: content.rect.x,
              y: content.rect.y,
              columns: 10,
              rows: 1,
            }),
          ),
        ),
      ),
    keys: () => {
      seen++
      return true
    },
  })
  app.input(press(4, 3))
  app.press("escape")
  assert.equal(canceled, 1)
  assert.equal(seen, 0)
  assert.equal(open, true)
  app.press("escape")
  assert.equal(open, false)
  assert.equal(canceled, 1)
  assert.deepEqual(events, [])
})

test("a capture that doesn't take a report falls back to the app's keys", () => {
  const events: string[] = []
  const keys: string[] = []
  const Scrub = createScrub(events, undefined, false, false)
  const app = createTestApp({
    mouse: true,
    columns: 20,
    rows: 6,
    view: (frame) =>
      Scrub.Root(frame, {}, (root) => Scrub.Content(root, { x: 2, y: 2, columns: 4, rows: 1 })),
    keys: (key) => {
      if (key.mouse) {
        keys.push(`${key.mouse.action} ${key.mouse.x},${key.mouse.y}`)
      }
      return true
    },
  })
  app.input(press(3, 2))
  app.input(drag(1, 5))
  assert.deepEqual(events, ["drag 1,5"])
  assert.deepEqual(keys, ["drag 1,5"])
})

test("an agent step can't blur-cancel a capture it doesn't allow", () => {
  const events: string[] = []
  let canceled = 0
  const Scrub = createScrub(events, () => canceled++)
  const app = createTestApp({
    mouse: true,
    columns: 20,
    rows: 6,
    view: (frame) =>
      Scrub.Root(frame, {}, (root) => Scrub.Content(root, { x: 2, y: 2, columns: 4, rows: 1 })),
  })
  app.input(press(3, 2))
  app.frame.keysFirstAllowed = () => false
  app.input("\x1b[O")
  assert.equal(canceled, 0)
  app.input(drag(1, 5))
  assert.deepEqual(events, ["drag 1,5"])
  app.frame.keysFirstAllowed = (root) => root === "scrub"
  app.input("\x1b[O")
  assert.equal(canceled, 1)
})

test("an agent step can't escape-cancel a capture it doesn't allow", () => {
  const events: string[] = []
  let canceled = 0
  const Scrub = createScrub(events, () => canceled++, true)
  const app = createTestApp({
    mouse: true,
    columns: 20,
    rows: 6,
    view: (frame) =>
      Scrub.Root(frame, {}, (root) => Scrub.Content(root, { x: 2, y: 2, columns: 4, rows: 1 })),
  })
  app.input(press(3, 2))
  app.frame.keysFirstAllowed = () => false
  app.press("escape")
  assert.equal(canceled, 0)
  app.input(drag(1, 5))
  assert.deepEqual(events, ["drag 1,5"])
  app.frame.keysFirstAllowed = (root) => root === "scrub"
  app.press("escape")
  assert.equal(canceled, 1)
})

test("an agent's blur shortcut can't cancel a denied component's capture", () => {
  const events: string[] = []
  let canceled = 0
  const Scrub = createScrub(events, () => canceled++)
  const app = createTestApp({
    mouse: true,
    columns: 20,
    rows: 4,
    view: (frame) => {
      const [top, bottom] = split(frame.rect, "rows", [1, -1])
      Input.Root(frame, { id: "allowed" }, (root) => Input.Field(root, top))
      Scrub.Root(frame, { id: "denied" }, (root) =>
        Scrub.Content(root, { x: bottom.x + 2, y: bottom.y, columns: 4, rows: 1 }),
      )
    },
  })
  assert.equal(app.focused(), "allowed/field")
  app.input(press(2, 1))
  assert.equal(app.focused(), "denied/content")
  const agent = createAgent(app, { allow: (action) => action.ref !== "denied" })
  const blurred = agent.act({
    steps: [{ ref: "allowed", action: "press", args: ["blur"] }],
  })
  assert.equal(blurred.ok, false)
  assert.equal(blurred.error, 'allowed press: not a key an agent can press: "blur"')
  const focused = agent.act({
    steps: [{ ref: "allowed", action: "press", args: ["focus"] }],
  })
  assert.equal(focused.error, 'allowed press: not a key an agent can press: "focus"')
  assert.equal(canceled, 0)
  app.input(drag(1, 3))
  assert.deepEqual(events, ["drag 1,3"])
})

test("an agent's Escape can't cancel a denied part nested in an allowed component", () => {
  const events: string[] = []
  let canceled = 0
  const Inner = definePrimitive({
    name: "inner",
    state: () => ({}),
    api: () => ({}),
    slots: (slot, Root) => {
      const Content = slot("content", {
        mouse: (key, part) => {
          const mouse = key.mouse
          if (mouse?.action !== "press" || mouse.button !== "left") {
            return false
          }
          capturePointer(
            part.frame,
            (dragged) => {
              const at = dragged.mouse
              events.push(at ? `${at.action} ${at.x},${at.y}` : dragged.name)
              return true
            },
            { cancelOnEscape: true, onCancel: () => canceled++ },
          )
          return true
        },
      })
      return { Root, Content }
    },
  })
  const Shell = definePrimitive({
    name: "shell",
    state: () => ({}),
    api: () => ({}),
    agent: () => ({ state: {}, items: [], actions: {} }),
    slots: (slot, Root) => {
      const Content = slot("content", {
        focusable: true,
        draw: (part) =>
          Inner.Root(part.frame, {}, (root) =>
            Inner.Content(root, {
              x: part.rect.x + 2,
              y: part.rect.y + 1,
              columns: 4,
              rows: 1,
            }),
          ),
      })
      return { Root, Content }
    },
  })
  const app = createTestApp({
    mouse: true,
    columns: 12,
    rows: 4,
    view: (frame) =>
      Shell.Root(frame, {}, (root) => Shell.Content(root, { x: 0, y: 0, columns: 10, rows: 3 })),
  })
  assert.equal(app.focused(), "shell/content")
  app.input(press(2, 1))
  assert.equal(app.focused(), "shell/content")
  const agent = createAgent(app, { allow: (action) => action.ref !== "inner" })
  const viaRef = agent.act({ steps: [{ ref: "shell", action: "press", args: ["escape"] }] })
  assert.equal(viaRef.ok, true, viaRef.error)
  const viaKeys = agent.act({ steps: [{ ref: "", action: "press", args: ["escape"] }] })
  assert.equal(viaKeys.ok, true, viaKeys.error)
  assert.equal(canceled, 0)
  app.input(drag(1, 3))
  assert.deepEqual(events, ["drag 1,3"])
})

test("losing the terminal's focus cancels a capture", () => {
  const events: string[] = []
  let canceled = 0
  const Scrub = createScrub(events, () => canceled++)
  const app = createTestApp({
    mouse: true,
    columns: 20,
    rows: 6,
    view: (frame) =>
      Scrub.Root(frame, {}, (root) => Scrub.Content(root, { x: 2, y: 2, columns: 4, rows: 1 })),
  })
  app.input(press(3, 2))
  app.input("\x1b[O")
  assert.equal(canceled, 1)
  app.input(drag(1, 5))
  assert.deepEqual(events, [])
})

test("without cancelOnEscape, Escape reaches the app and the drag continues", () => {
  const events: string[] = []
  let escapes = 0
  const Scrub = createScrub(events)
  const app = createTestApp({
    mouse: true,
    columns: 20,
    rows: 6,
    view: (frame) =>
      Scrub.Root(frame, {}, (root) => Scrub.Content(root, { x: 2, y: 2, columns: 4, rows: 1 })),
    keys: (key) => {
      if (key.name !== "escape") {
        return false
      }
      escapes++
      return true
    },
  })
  app.input(press(3, 2))
  app.press("escape")
  assert.equal(escapes, 1)
  app.input(drag(1, 5))
  assert.deepEqual(events, ["drag 1,5"])
})

test("a capture leaves wheel reports and other presses on their parts", () => {
  const drags: string[] = []
  const Scrub = createScrub(drags)
  const seen: string[] = []
  const Other = definePrimitive({
    name: "other",
    state: () => ({}),
    api: () => ({}),
    slots: (slot, Root) => {
      const Content = slot("content", {
        focusable: true,
        mouse: (key) => {
          if (key.mouse) {
            seen.push(key.mouse.action)
          }
          return true
        },
      })
      return { Root, Content }
    },
  })
  const app = createTestApp({
    mouse: true,
    columns: 20,
    rows: 3,
    view: (frame) => {
      Scrub.Root(frame, {}, (root) => Scrub.Content(root, { x: 0, y: 0, columns: 5, rows: 2 }))
      Other.Root(frame, {}, (root) => Other.Content(root, { x: 10, y: 0, columns: 8, rows: 2 }))
    },
  })
  assert.equal(app.focused(), "scrub/content")
  app.input(press(1, 1))
  assert.deepEqual(drags, [], "the press starts a capture, and no drag has arrived")
  app.input(wheel(12, 1))
  assert.deepEqual(seen, ["scroll-down"], "the wheel still reaches the part under the pointer")
  app.input(press(12, 1))
  assert.equal(app.focused(), "other/content", "a press still focuses the part under it")
  assert.deepEqual(seen, ["scroll-down", "press"])
  app.input(drag(13, 1))
  assert.deepEqual(drags, ["drag 13,1"], "the capture still takes the drags that follow")
})
test("a press on a second part cancels the capture the first holds", () => {
  const first: string[] = []
  const second: string[] = []
  const canceled: string[] = []
  const A = createScrub(first, () => canceled.push("a"))
  const B = createScrub(second, () => canceled.push("b"))
  const app = createTestApp({
    mouse: true,
    columns: 20,
    rows: 3,
    view: (frame) => {
      A.Root(frame, {}, (root) => A.Content(root, { x: 0, y: 0, columns: 5, rows: 2 }))
      B.Root(frame, {}, (root) => B.Content(root, { x: 10, y: 0, columns: 5, rows: 2 }))
    },
  })
  app.input(press(1, 1))
  app.input(press(11, 1))
  assert.deepEqual(canceled, ["a"], "the part that lost the press is canceled once")
  app.input(drag(13, 1))
  app.input(release(13, 1))
  assert.deepEqual(first, [], "the replaced capture gets no report")
  assert.deepEqual(second, ["drag 13,1", "release 13,1"])
})
