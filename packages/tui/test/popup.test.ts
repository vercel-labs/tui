import assert from "node:assert/strict"
import { test } from "node:test"
import {
  Button,
  createPopup,
  createTestApp,
  definePrimitive,
  type Frame,
  type Key,
  type KeyName,
} from "../src/index.ts"

function key(name: KeyName): Key {
  return {
    name,
    text: "",
    base: name,
    event: "press",
    ctrl: false,
    alt: false,
    shift: false,
    alone: true,
  }
}

function harness(
  options: {
    open?: boolean
    modal?: boolean
    closeOnOutsidePress?: boolean
    initialFocus?: string
    finalFocus?: string
  } = {},
) {
  const state = { open: options.open ?? true }
  const changes: string[] = []
  const popup = createPopup({
    open: {
      get: () => state.open,
      set: (value, reason) => {
        changes.push(`${value}:${reason}`)
        state.open = value
        return true
      },
    },
    modal: () => options.modal !== false,
    closeOnOutsidePress: () => options.closeOnOutsidePress === true,
    initialFocus: () => options.initialFocus,
    finalFocus: () => options.finalFocus,
    placement: () => ({ side: "top", padding: 1 }),
  })
  return { popup, state, changes }
}

test("a popup opens, closes, and toggles its controllable state", () => {
  const run = harness({ open: false })
  assert.equal(run.popup.isOpen(), false)
  assert.equal(run.popup.open("trigger-press", key("enter")), true)
  assert.equal(run.state.open, true)
  assert.equal(run.popup.toggle("trigger-press"), true)
  assert.equal(run.state.open, false)
  assert.equal(run.popup.toggle("trigger-press"), true)
  assert.deepEqual(run.changes, ["true:trigger-press", "false:trigger-press", "true:trigger-press"])
})

test("placing uses the popup's preferred side and bounds", () => {
  const run = harness()
  const placed = run.popup.place(
    { x: 4, y: 5, columns: 6, rows: 1 },
    { columns: 8, rows: 2 },
    { x: 0, y: 0, columns: 30, rows: 12 },
  )
  assert.deepEqual(placed.rect, { x: 4, y: 3, columns: 8, rows: 2 })
  assert.equal(placed.side, "top")
})

test("a closed popup registers no layer", () => {
  const run = harness({ open: false })
  const frame = { layers: [] } as unknown as Frame
  assert.equal(
    run.popup.register(frame, {
      id: "popup/content",
      owner: "popup",
      rect: { x: 0, y: 0, columns: 4, rows: 2 },
    }),
    undefined,
  )
  assert.equal(frame.layers.length, 0)
})

test("a registered popup carries dismissal and focus settings", () => {
  const run = harness({ initialFocus: "inside", finalFocus: "outside" })
  const frame = { layers: [] } as unknown as Frame
  const layer = run.popup.register(frame, {
    id: "popup/content",
    owner: "popup",
    rect: { x: 0, y: 0, columns: 4, rows: 2 },
    contains: () => true,
  })
  assert.equal(layer?.modal, true)
  assert.equal(layer?.initialFocus, "inside")
  assert.equal(layer?.finalFocus, "outside")
  assert.equal(layer?.restoreFocus, true)
  assert.equal(layer?.onEscape?.(key("escape")), true)
  assert.equal(run.state.open, false)
})

test("a non-modal popup leaves the background keys and clicks working", () => {
  let open = true
  let presses = 1
  const popup = createPopup({
    open: {
      get: () => open,
      set: (value) => {
        open = value
        return true
      },
    },
    modal: () => false,
    closeOnOutsidePress: () => true,
  })
  const Custom = definePrimitive({
    name: "custom-popup",
    state: () => ({}),
    api: () => ({ popup }),
    slots: (slot, Root) => {
      const Content = slot("content", {
        present: () => open,
        trap: popup.trap(),
        draw: (part) => {
          Button.Root(
            part.frame,
            { id: "inside", label: "Inside", onPress: () => presses++ },
            (root) => Button.Content(root, part.rect),
          )
        },
      })
      return { Root, Content }
    },
  })
  const app = createTestApp({
    mouse: true,
    columns: 20,
    rows: 6,
    view: (frame) => {
      Button.Root(frame, { id: "outside", label: "Outside", onPress: () => presses++ }, (root) =>
        Button.Content(root, { x: 0, y: 5, columns: 10, rows: 1 }),
      )
      Custom.Root(frame, { id: "popup" }, (root) =>
        Custom.Content(root, { x: 0, y: 0, columns: 8, rows: 2 }),
      )
    },
  })
  assert.equal(app.focused(), "outside/content")
  app.press("enter")
  assert.equal(presses, 2, "the background takes keys while the popup is open")
  app.click(0, 5)
  app.frame.redraw()
  app.settle()
  assert.equal(open, false, "an outside press closes it")
  app.click(0, 5)
  assert.equal(presses, 3, "the next press reaches the background")
})

test("keysFirst sees every key before the popup's parts and Escape", () => {
  let open = true
  let consumes = true
  let presses = 0
  const popup = createPopup({
    open: {
      get: () => open,
      set: (value) => {
        open = value
        return true
      },
    },
    keysFirst: (pressed) => consumes && (pressed.name === "escape" || pressed.name === "enter"),
  })
  const Custom = definePrimitive({
    name: "custom-popup",
    state: () => ({}),
    api: () => ({ popup }),
    slots: (slot, Root) => {
      const Content = slot("content", {
        present: () => open,
        trap: popup.trap(),
        draw: (part) => {
          Button.Root(
            part.frame,
            { id: "inside", label: "Inside", onPress: () => presses++ },
            (root) => Button.Content(root, part.rect),
          )
        },
      })
      return { Root, Content }
    },
  })
  const app = createTestApp({
    columns: 20,
    rows: 4,
    view: (frame) =>
      Custom.Root(frame, { id: "popup" }, (root) => Custom.Content(root, frame.rect)),
  })
  app.press("enter")
  assert.equal(presses, 0, "keysFirst consumed Enter before the button")
  app.press("escape")
  assert.equal(open, true, "the popup's own key handled Escape")
  consumes = false
  app.press("enter")
  assert.equal(presses, 1, "the button takes Enter once keysFirst leaves it")
  app.press("escape")
  assert.equal(open, false)
})

test("changing modal() after the slot is created updates the layer", () => {
  let open = true
  let modal = true
  let presses = 0
  const popup = createPopup({
    open: {
      get: () => open,
      set: (value) => {
        open = value
        return true
      },
    },
    modal: () => modal,
  })
  const Custom = definePrimitive({
    name: "custom-popup",
    state: () => ({}),
    api: () => ({ popup }),
    slots: (slot, Root) => {
      const Content = slot("content", {
        present: () => open,
        trap: popup.trap(),
        draw: (part) => {
          Button.Root(part.frame, { id: "inside", label: "Inside", onPress: () => {} }, (root) =>
            Button.Content(root, part.rect),
          )
        },
      })
      return { Root, Content }
    },
  })
  const app = createTestApp({
    columns: 20,
    rows: 6,
    view: (frame) => {
      Button.Root(frame, { id: "outside", label: "Outside", onPress: () => presses++ }, (root) =>
        Button.Content(root, { x: 0, y: 5, columns: 10, rows: 1 }),
      )
      Custom.Root(frame, { id: "popup" }, (root) =>
        Custom.Content(root, { x: 0, y: 0, columns: 8, rows: 2 }),
      )
    },
  })
  assert.equal(app.focused(), "inside/content")
  assert.equal(app.focus("outside"), false, "a modal popup keeps focus inside")
  modal = false
  app.frame.redraw()
  app.settle()
  assert.equal(app.focus("outside"), true, "a now non-modal popup allows the background")
  app.press("enter")
  assert.equal(presses, 1)
})

test("changing initialFocus() before opening uses the new target", () => {
  let open = false
  let target = "first"
  const popup = createPopup({
    open: {
      get: () => open,
      set: (value) => {
        open = value
        return true
      },
    },
    initialFocus: () => target,
  })
  const Custom = definePrimitive({
    name: "custom-popup",
    state: () => ({}),
    api: () => ({ popup }),
    slots: (slot, Root) => {
      const Content = slot("content", {
        present: () => open,
        trap: popup.trap(),
        draw: (part) => {
          Button.Root(part.frame, { id: "first", label: "First", onPress: () => {} }, (root) =>
            Button.Content(root, { x: part.rect.x, y: part.rect.y, columns: 8, rows: 1 }),
          )
          Button.Root(part.frame, { id: "second", label: "Second", onPress: () => {} }, (root) =>
            Button.Content(root, { x: part.rect.x, y: part.rect.y + 1, columns: 8, rows: 1 }),
          )
        },
      })
      return { Root, Content }
    },
  })
  const app = createTestApp({
    columns: 20,
    rows: 6,
    view: (frame) => {
      Button.Root(frame, { id: "outside", label: "Outside", onPress: () => {} }, (root) =>
        Button.Content(root, { x: 0, y: 5, columns: 10, rows: 1 }),
      )
      Custom.Root(frame, { id: "popup" }, (root) =>
        Custom.Content(root, { x: 0, y: 0, columns: 8, rows: 2 }),
      )
    },
  })
  assert.equal(app.focused(), "outside/content")
  target = "second"
  open = true
  app.frame.redraw()
  app.settle()
  assert.equal(app.focused(), "second/content")
})

test("changing finalFocus() before closing uses the new target", () => {
  let open = true
  let target = "first"
  const popup = createPopup({
    open: {
      get: () => open,
      set: (value) => {
        open = value
        return true
      },
    },
    finalFocus: () => target,
  })
  const Custom = definePrimitive({
    name: "custom-popup",
    state: () => ({}),
    api: () => ({ popup }),
    slots: (slot, Root) => {
      const Content = slot("content", {
        present: () => open,
        trap: popup.trap(),
        draw: (part) => {
          Button.Root(part.frame, { id: "inside", label: "Inside", onPress: () => {} }, (root) =>
            Button.Content(root, part.rect),
          )
        },
      })
      return { Root, Content }
    },
  })
  const app = createTestApp({
    columns: 20,
    rows: 6,
    view: (frame) => {
      Button.Root(frame, { id: "first", label: "First", onPress: () => {} }, (root) =>
        Button.Content(root, { x: 0, y: 4, columns: 8, rows: 1 }),
      )
      Button.Root(frame, { id: "second", label: "Second", onPress: () => {} }, (root) =>
        Button.Content(root, { x: 0, y: 5, columns: 8, rows: 1 }),
      )
      Custom.Root(frame, { id: "popup" }, (root) =>
        Custom.Content(root, { x: 0, y: 0, columns: 8, rows: 2 }),
      )
    },
  })
  target = "second"
  app.frame.redraw()
  app.settle()
  app.press("escape")
  app.frame.redraw()
  app.settle()
  assert.equal(app.focused(), "second/content")
})

test("changing restoreFocus() before closing follows it", () => {
  let open = false
  let restore = true
  const popup = createPopup({
    open: {
      get: () => open,
      set: (value) => {
        open = value
        return true
      },
    },
    restoreFocus: () => restore,
  })
  const Custom = definePrimitive({
    name: "custom-popup",
    state: () => ({}),
    api: () => ({ popup }),
    slots: (slot, Root) => {
      const Content = slot("content", {
        present: () => open,
        trap: popup.trap(),
        draw: (part) => {
          Button.Root(part.frame, { id: "inside", label: "Inside", onPress: () => {} }, (root) =>
            Button.Content(root, part.rect),
          )
        },
      })
      return { Root, Content }
    },
  })
  const app = createTestApp({
    columns: 20,
    rows: 6,
    view: (frame) => {
      Button.Root(frame, { id: "a", label: "A", onPress: () => {} }, (root) =>
        Button.Content(root, { x: 0, y: 4, columns: 8, rows: 1 }),
      )
      Button.Root(frame, { id: "b", label: "B", onPress: () => {} }, (root) =>
        Button.Content(root, { x: 0, y: 5, columns: 8, rows: 1 }),
      )
      Custom.Root(frame, { id: "popup" }, (root) =>
        Custom.Content(root, { x: 0, y: 0, columns: 8, rows: 2 }),
      )
    },
  })
  app.focus("b")
  open = true
  app.frame.redraw()
  app.settle()
  restore = false
  app.frame.redraw()
  app.settle()
  app.press("escape")
  app.frame.redraw()
  app.settle()
  assert.equal(app.focused(), "a/content", "focus does not return to B")
})

test("changing dismissible() before Escape follows it", () => {
  let open = true
  let dismissible = false
  const popup = createPopup({
    open: {
      get: () => open,
      set: (value) => {
        open = value
        return true
      },
    },
    dismissible: () => dismissible,
  })
  const Custom = definePrimitive({
    name: "custom-popup",
    state: () => ({}),
    api: () => ({ popup }),
    slots: (slot, Root) => {
      const Content = slot("content", {
        present: () => open,
        trap: popup.trap(),
        draw: (part) => {
          Button.Root(part.frame, { id: "inside", label: "Inside", onPress: () => {} }, (root) =>
            Button.Content(root, part.rect),
          )
        },
      })
      return { Root, Content }
    },
  })
  const app = createTestApp({
    columns: 20,
    rows: 4,
    view: (frame) =>
      Custom.Root(frame, { id: "popup" }, (root) => Custom.Content(root, frame.rect)),
  })
  app.press("escape")
  assert.equal(open, true)
  dismissible = true
  app.press("escape")
  assert.equal(open, false)
})

test("changing closeOnOutsidePress() follows it", () => {
  let open = true
  let closes = false
  const popup = createPopup({
    open: {
      get: () => open,
      set: (value) => {
        open = value
        return true
      },
    },
    closeOnOutsidePress: () => closes,
  })
  const Custom = definePrimitive({
    name: "custom-popup",
    state: () => ({}),
    api: () => ({ popup }),
    slots: (slot, Root) => {
      const Content = slot("content", {
        present: () => open,
        trap: popup.trap(),
        draw: (part) => {
          Button.Root(part.frame, { id: "inside", label: "Inside", onPress: () => {} }, (root) =>
            Button.Content(root, part.rect),
          )
        },
      })
      return { Root, Content }
    },
  })
  const app = createTestApp({
    mouse: true,
    columns: 20,
    rows: 5,
    view: (frame) =>
      Custom.Root(frame, { id: "popup" }, (root) =>
        Custom.Content(root, { x: 0, y: 0, columns: 8, rows: 2 }),
      ),
  })
  app.click(15, 4)
  assert.equal(open, true)
  closes = true
  app.click(15, 4)
  assert.equal(open, false)
})

test("Escape and an outside press close an app's popup and restore focus", () => {
  let open = true
  const popup = createPopup({
    open: {
      get: () => open,
      set: (value) => {
        open = value
        return true
      },
    },
    closeOnOutsidePress: () => true,
    initialFocus: () => "inside",
    finalFocus: () => "outside",
  })
  const Custom = definePrimitive({
    name: "custom-popup",
    state: () => ({}),
    api: () => ({ popup }),
    slots: (slot, Root) => {
      const Content = slot("content", {
        present: () => open,
        trap: popup.trap(),
        draw: (part) => {
          Button.Root(part.frame, { id: "inside", label: "Inside", onPress: () => {} }, (root) =>
            Button.Content(root, part.rect),
          )
        },
      })
      return { Root, Content }
    },
  })
  const app = createTestApp({
    mouse: true,
    columns: 20,
    rows: 6,
    view: (frame) => {
      Button.Root(frame, { id: "outside", label: "Outside", onPress: () => {} }, (root) =>
        Button.Content(root, { x: 0, y: 5, columns: 10, rows: 1 }),
      )
      Custom.Root(frame, { id: "popup" }, (root) =>
        Custom.Content(root, { x: 0, y: 0, columns: 8, rows: 2 }),
      )
    },
  })
  assert.equal(app.focused(), "inside/content")
  app.press("escape")
  app.frame.redraw()
  app.settle()
  assert.equal(open, false)
  assert.equal(app.focused(), "outside/content")
  open = true
  app.frame.redraw()
  app.settle()
  app.click(15, 5)
  app.frame.redraw()
  app.settle()
  assert.equal(open, false)
})
