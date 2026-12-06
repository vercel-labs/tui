import assert from "node:assert/strict"
import { test } from "node:test"
import {
  createTestApp,
  definePrimitive,
  Dialog,
  Input,
  type PrimitiveContext,
  type RootProps,
  split,
  text,
} from "../src/index.ts"

interface MarkerProps extends RootProps {}

// Draws whether it has the focus, and puts the cursor on it while it does.
const Marker = definePrimitive({
  name: "marker",
  state: (_context: PrimitiveContext<MarkerProps>) => ({}),
  api: () => ({}),
  slots: (slot, Root) => {
    const View = slot("view", {
      focusable: true,
      draw: (view) => {
        text(view.frame, view.rect.x, view.rect.y, view.focused ? "focused" : "idle")
        if (view.focused) {
          view.frame.cursor = { x: view.rect.x, y: view.rect.y }
        }
      },
    })
    return { Root, View }
  },
})

interface TabberProps extends RootProps {}

const pressed: string[] = []

const Tabber = definePrimitive({
  name: "tabber",
  state: (_context: PrimitiveContext<TabberProps>) => ({}),
  api: () => ({}),
  slots: (slot, Root) => {
    const View = slot("view", {
      focusable: true,
      acceptsTab: true,
      keys: (key) => {
        if (key.name !== "tab") {
          return false
        }
        pressed.push(key.name)
        return true
      },
      draw: (view) => {
        text(view.frame, view.rect.x, view.rect.y, "tabber")
      },
    })
    return { Root, View }
  },
})

test("an app focuses a root by id, reads the focused part, and hears each change once", () => {
  const events: string[] = []
  const app = createTestApp({
    columns: 20,
    rows: 2,
    view: (frame) => {
      Input.Root(
        frame,
        {
          id: "first",
          onFocus: (details) => events.push(`focus ${details.id} ${details.reason}`),
          onBlur: (details) => events.push(`blur ${details.id} ${details.reason}`),
        },
        (root) => Input.Field(root, { ...frame.rect, rows: 1 }),
      )
      Input.Root(
        frame,
        {
          id: "second",
          onFocus: (details) => events.push(`focus ${details.id} ${details.reason}`),
          onBlur: (details) => events.push(`blur ${details.id} ${details.reason}`),
        },
        (root) => Input.Field(root, { ...frame.rect, y: frame.rect.y + 1, rows: 1 }),
      )
    },
  })
  assert.equal(app.focused(), "first/field")
  assert.deepEqual(events, ["focus first auto"])
  assert.equal(app.focus("second"), true)
  assert.equal(app.focused(), "second/field")
  assert.deepEqual(events, [
    "focus first auto",
    "blur first programmatic",
    "focus second programmatic",
  ])
  // Focusing the same part again is not a change.
  assert.equal(app.focus("second"), true)
  assert.deepEqual(events, [
    "focus first auto",
    "blur first programmatic",
    "focus second programmatic",
  ])
  assert.equal(app.focus("missing"), false)
})

test("Tab and Shift+Tab follow tabIndex, then draw order, and skip disabled parts", () => {
  const app = createTestApp({
    columns: 20,
    rows: 5,
    view: (frame) => {
      const [plain, first, second, third] = split(frame.rect, "rows", [1, 1, 1, -1])
      Input.Root(frame, { id: "plain" }, (root) => Input.Field(root, plain))
      Input.Root(frame, { id: "late", tabIndex: 2 }, (root) => Input.Field(root, first))
      Input.Root(frame, { id: "early", tabIndex: 1 }, (root) => Input.Field(root, second))
      Input.Root(frame, { id: "off", disabled: true }, (root) => Input.Field(root, third))
    },
  })
  // The first part drawn takes the focus when nothing asks for it.
  assert.equal(app.focused(), "plain/field")
  // Parts with a tabIndex come first, lowest first; the rest follow in draw order.
  app.press("tab")
  assert.equal(app.focused(), "early/field")
  app.press("tab")
  assert.equal(app.focused(), "late/field")
  app.press("tab")
  assert.equal(app.focused(), "plain/field")
  app.press("shift+tab")
  assert.equal(app.focused(), "late/field")
})

test("a negative tabIndex stays out of Tab order but focus still reaches it", () => {
  const app = createTestApp({
    columns: 20,
    rows: 3,
    view: (frame) => {
      const [first, second, third] = split(frame.rect, "rows", [1, 1, -1])
      Input.Root(frame, { id: "first" }, (root) => Input.Field(root, first))
      Input.Root(frame, { id: "out", tabIndex: -1 }, (root) => Input.Field(root, second))
      Input.Root(frame, { id: "last" }, (root) => Input.Field(root, third))
    },
  })
  app.press("tab")
  assert.equal(app.focused(), "last/field")
  app.press("tab")
  assert.equal(app.focused(), "first/field")
  assert.equal(app.focus("out"), true)
  assert.equal(app.focused(), "out/field")
})

test("a dialog saves the focus behind it and restores it when it closes", () => {
  const state = { dialog: false }
  const app = createTestApp({
    columns: 24,
    rows: 4,
    view: (frame) => {
      const [behind, front] = split(frame.rect, "rows", [1, -1])
      Input.Root(frame, { id: "editor" }, (root) => Input.Field(root, behind))
      Dialog.Root(frame, { id: "dialog", open: state.dialog, title: "Edit" }, (dialog) =>
        Dialog.Content(dialog, front, (content) => {
          Input.Root(frame, { id: "prompt" }, (root) => Input.Field(root, content.rect))
        }),
      )
    },
  })
  assert.equal(app.focused(), "editor/field")
  state.dialog = true
  app.frame.redraw()
  app.settle()
  assert.equal(app.focused(), "prompt/field")
  state.dialog = false
  app.frame.redraw()
  app.settle()
  assert.equal(app.focused(), "editor/field")
})

test("closing a dialog whose saved part is gone focuses the first eligible part", () => {
  const state = { dialog: false, extra: true }
  const app = createTestApp({
    columns: 24,
    rows: 5,
    view: (frame) => {
      const [first, second, third, front] = split(frame.rect, "rows", [1, 1, 1, -1])
      if (state.extra) {
        Input.Root(frame, { id: "temp" }, (root) => Input.Field(root, first))
      }
      Input.Root(frame, { id: "editor" }, (root) => Input.Field(root, second))
      // Drawn after the editor, so the fallback must not prefer it.
      Input.Root(frame, { id: "eager", autoFocus: true }, (root) => Input.Field(root, third))
      Dialog.Root(frame, { id: "dialog", open: state.dialog }, (dialog) =>
        Dialog.Content(dialog, front, (content) => {
          Input.Root(frame, { id: "prompt" }, (root) => Input.Field(root, content.rect))
        }),
      )
    },
  })
  app.focus("temp")
  assert.equal(app.focused(), "temp/field")
  state.dialog = true
  app.frame.redraw()
  app.settle()
  state.extra = false
  state.dialog = false
  app.frame.redraw()
  app.settle()
  assert.equal(app.focused(), "editor/field")
})

test("nested dialogs restore the focus in order", () => {
  const state = { outer: false, inner: false }
  const app = createTestApp({
    columns: 30,
    rows: 8,
    view: (frame) => {
      const [behind, front] = split(frame.rect, "rows", [1, -1])
      Input.Root(frame, { id: "editor" }, (root) => Input.Field(root, behind))
      Dialog.Root(frame, { id: "outer", open: state.outer }, (outer) =>
        Dialog.Content(outer, front, (content) => {
          Input.Root(frame, { id: "outside-input" }, (root) => Input.Field(root, content.rect))
        }),
      )
      Dialog.Root(frame, { id: "inner", open: state.inner }, (inner) =>
        Dialog.Content(inner, front, (content) => {
          Input.Root(frame, { id: "inside-input" }, (root) => Input.Field(root, content.rect))
        }),
      )
    },
  })
  state.outer = true
  app.frame.redraw()
  app.settle()
  assert.equal(app.focused(), "outside-input/field")
  state.inner = true
  app.frame.redraw()
  app.settle()
  assert.equal(app.focused(), "inside-input/field")
  state.inner = false
  app.frame.redraw()
  app.settle()
  assert.equal(app.focused(), "outside-input/field")
  state.outer = false
  app.frame.redraw()
  app.settle()
  assert.equal(app.focused(), "editor/field")
})

test("a part that accepts Tab gets it; Tab still moves the focus everywhere else", () => {
  pressed.length = 0
  const app = createTestApp({
    columns: 20,
    rows: 2,
    view: (frame) => {
      const [top, bottom] = split(frame.rect, "rows", [1, -1])
      Tabber.Root(frame, { id: "tabber" }, (root) => Tabber.View(root, top))
      Input.Root(frame, { id: "input" }, (root) => Input.Field(root, bottom))
    },
  })
  assert.equal(app.focused(), "tabber/view")
  app.press("tab")
  assert.deepEqual(pressed, ["tab"])
  assert.equal(app.focused(), "tabber/view")
  app.focus("input")
  assert.equal(app.focused(), "input/field")
  app.press("tab")
  assert.equal(app.focused(), "tabber/view")
})

test("autoFocus takes the focus, and callbacks do not fire on every frame", () => {
  const events: string[] = []
  const app = createTestApp({
    columns: 20,
    rows: 2,
    view: (frame) => {
      const [top, bottom] = split(frame.rect, "rows", [1, -1])
      Input.Root(
        frame,
        {
          id: "plain",
          onFocus: (details) => events.push(`focus ${details.id}`),
          onBlur: (details) => events.push(`blur ${details.id}`),
        },
        (root) => Input.Field(root, top),
      )
      Input.Root(
        frame,
        {
          id: "chosen",
          autoFocus: true,
          onFocus: (details) => events.push(`focus ${details.id}`),
          onBlur: (details) => events.push(`blur ${details.id}`),
        },
        (root) => Input.Field(root, bottom),
      )
    },
  })
  assert.equal(app.focused(), "chosen/field")
  assert.deepEqual(events, ["focus chosen"])
  app.type("abc")
  app.press("left")
  app.frame.redraw()
  app.settle()
  app.advance(16)
  assert.deepEqual(events, ["focus chosen"])
})

test("opening and closing a dialog redraws the part that gains and loses the focus", () => {
  const state = { dialog: false }
  const app = createTestApp({
    columns: 20,
    rows: 5,
    view: (frame) => {
      const [behind, front] = split(frame.rect, "rows", [1, -1])
      Marker.Root(frame, { id: "behind" }, (root) => Marker.View(root, behind))
      Dialog.Root(frame, { id: "dialog", open: state.dialog }, (dialog) =>
        Dialog.Content(dialog, front, (content) => {
          Marker.Root(frame, { id: "inside" }, (root) => Marker.View(root, content.rect))
        }),
      )
    },
  })
  assert.equal(app.focused(), "behind/view")
  assert.deepEqual(app.find("focused"), { x: 0, y: 0 })
  assert.equal(app.frame.cursor?.y, 0)

  state.dialog = true
  app.frame.redraw()
  app.settle()
  assert.equal(app.focused(), "inside/view")
  // The part behind is drawn again as unfocused, and the new part as focused, in this frame.
  assert.deepEqual(app.find("idle"), { x: 0, y: 0 })
  assert.ok((app.find("focused")?.y ?? 0) > 0)
  assert.ok((app.frame.cursor?.y ?? 0) > 0)

  state.dialog = false
  app.frame.redraw()
  app.settle()
  assert.equal(app.focused(), "behind/view")
  assert.deepEqual(app.find("focused"), { x: 0, y: 0 })
  assert.equal(app.frame.cursor?.y, 0)
  assert.equal(app.find("idle"), null)
})

test("disabling the last eligible part clears the focus and calls onBlur", () => {
  const events: string[] = []
  const state = { disabled: false }
  const app = createTestApp({
    columns: 20,
    rows: 1,
    view: (frame) => {
      Marker.Root(
        frame,
        {
          id: "only",
          disabled: state.disabled,
          onFocus: (details) => events.push(`focus ${details.reason}`),
          onBlur: (details) => events.push(`blur ${details.reason}`),
        },
        (root) => Marker.View(root, frame.rect),
      )
    },
  })
  assert.equal(app.focused(), "only/view")
  assert.deepEqual(events, ["focus auto"])

  state.disabled = true
  app.frame.redraw()
  app.settle()
  assert.equal(app.focused(), "")
  assert.deepEqual(events, ["focus auto", "blur removed"])
  assert.deepEqual(app.screen(), ["idle"])
})

test("a click reports the click reason to both focus callbacks", () => {
  const events: string[] = []
  const app = createTestApp({
    columns: 20,
    rows: 2,
    mouse: true,
    view: (frame) => {
      const [top, bottom] = split(frame.rect, "rows", [1, -1])
      Marker.Root(
        frame,
        {
          id: "first",
          onFocus: (details) => events.push(`focus ${details.id} ${details.reason}`),
          onBlur: (details) => events.push(`blur ${details.id} ${details.reason}`),
        },
        (root) => Marker.View(root, top),
      )
      Marker.Root(
        frame,
        {
          id: "second",
          onFocus: (details) => events.push(`focus ${details.id} ${details.reason}`),
          onBlur: (details) => events.push(`blur ${details.id} ${details.reason}`),
        },
        (root) => Marker.View(root, bottom),
      )
    },
  })
  assert.equal(app.focused(), "first/view")
  events.length = 0
  app.click(0, 1)
  assert.equal(app.focused(), "second/view")
  assert.deepEqual(events, ["blur first click", "focus second click"])
})
