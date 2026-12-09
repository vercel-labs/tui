import assert from "node:assert/strict"
import { test } from "node:test"
import { createAgent } from "../src/agent/agent.ts"
import {
  Button,
  createTestApp,
  Dialog,
  definePrimitive,
  Input,
  inset,
  type PrimitiveContext,
  type RootProps,
} from "../src/index.ts"

test("a dialog sees every key before its parts, and leaves unhandled keys to them", () => {
  const seen: string[] = []
  const typed: string[] = []
  const appKeys: string[] = []
  const app = createTestApp({
    columns: 24,
    rows: 6,
    view: (frame) => {
      Dialog.Root(
        frame,
        {
          id: "dialog",
          title: "Name",
          defaultOpen: true,
          keys: (key) => {
            seen.push(key.name === "char" ? key.text : key.name)
            return key.name === "char" && key.text === "y"
          },
        },
        (root) =>
          Dialog.Content(root, frame.rect, (content) => {
            Input.Root(
              content.frame,
              { id: "name", onValueChange: (value) => typed.push(value) },
              (input) => Input.Field(input, inset(content.rect, [1, 1])),
            )
          }),
      )
    },
    keys: (key) => {
      appKeys.push(key.name === "char" ? key.text : key.name)
      return true
    },
  })
  assert.equal(app.focused(), "name/field")
  app.press("x")
  assert.deepEqual(typed, ["x"], "the input took the key the dialog left")
  app.press("y")
  assert.deepEqual(typed, ["x"], "the dialog took the key before the input")
  assert.deepEqual(seen, ["x", "y"])
  assert.deepEqual(appKeys, [], "nothing reaches the app through an open dialog")
})

test("Escape closes a dialog its keys left alone, and not one they handled", () => {
  const reasons: string[] = []
  let open = true
  let takesEscape = false
  const app = createTestApp({
    columns: 20,
    rows: 5,
    view: (frame) => {
      Dialog.Root(
        frame,
        {
          id: "confirm",
          open,
          onOpenChange: (next, details) => {
            open = next
            reasons.push(details.reason)
          },
          keys: (key) => takesEscape && key.name === "escape",
        },
        (root) => Dialog.Content(root, frame.rect),
      )
    },
  })
  app.press("escape")
  assert.deepEqual(reasons, ["escape-key"])
  open = true
  app.frame.redraw()
  app.settle()
  takesEscape = true
  app.press("escape")
  assert.deepEqual(reasons, ["escape-key"], "the keys handler kept it open")
  takesEscape = false
  app.press("escape")
  assert.deepEqual(reasons, ["escape-key", "escape-key"])
})

test("Tab still moves the focus inside the dialog when its keys leave Tab alone", () => {
  const seen: string[] = []
  const app = createTestApp({
    columns: 20,
    rows: 4,
    view: (frame) => {
      Dialog.Root(
        frame,
        {
          id: "dialog",
          defaultOpen: true,
          keys: (key) => {
            seen.push(key.name)
            return false
          },
        },
        (root) =>
          Dialog.Content(root, frame.rect, (content) => {
            const first = { ...content.rect, rows: 1 }
            const second = { ...first, y: first.y + 1 }
            Button.Root(content.frame, { id: "first" }, (button) => Button.Content(button, first))
            Button.Root(content.frame, { id: "second" }, (button) => Button.Content(button, second))
          }),
      )
    },
  })
  assert.equal(app.focused(), "first/content")
  app.press("tab")
  assert.equal(app.focused(), "second/content")
  assert.deepEqual(seen, ["tab"])
})

test("an agent presses a key into an open dialog the same way, and its actions still run", () => {
  const seen: string[] = []
  const app = createTestApp({
    columns: 20,
    rows: 4,
    view: (frame) =>
      Dialog.Root(
        frame,
        {
          id: "confirm",
          label: "Confirm",
          defaultOpen: true,
          keys: (key) => {
            seen.push(key.name)
            return key.name === "enter"
          },
        },
        (root) => Dialog.Content(root, frame.rect),
      ),
  })
  const agent = createAgent(app)
  const pressed = agent.act({ steps: [{ ref: "", action: "press", args: ["enter"] }] })
  assert.equal(pressed.ok, true, pressed.error)
  assert.deepEqual(seen, ["enter"])
  const closed = agent.act({ steps: [{ ref: "confirm", action: "close", args: [] }] })
  assert.equal(closed.ok, true, closed.error)
  assert.deepEqual(closed.changes, [{ ref: "confirm", key: "open", value: false }])
})

test("only the topmost open dialog's keys see a key", () => {
  const back: string[] = []
  const front: string[] = []
  const typed: string[] = []
  const closes: string[] = []
  const app = createTestApp({
    columns: 24,
    rows: 8,
    view: (frame) => {
      Dialog.Root(
        frame,
        {
          id: "back",
          defaultOpen: true,
          keys: (key) => {
            back.push(key.name)
            return true
          },
        },
        (root) => Dialog.Content(root, frame.rect),
      )
      Dialog.Root(
        frame,
        {
          id: "front",
          defaultOpen: true,
          onOpenChange: (open, details) => closes.push(`${open} ${details.reason}`),
          keys: (key) => {
            front.push(key.name === "char" ? key.text : key.name)
            return false
          },
        },
        (root) =>
          Dialog.Content(root, frame.rect, (content) => {
            const first = { ...content.rect, rows: 1 }
            const second = { ...first, y: first.y + 1 }
            Input.Root(
              content.frame,
              { id: "name", onValueChange: (value) => typed.push(value) },
              (input) => Input.Field(input, first),
            )
            Button.Root(content.frame, { id: "next" }, (button) => Button.Content(button, second))
          }),
      )
    },
  })
  assert.equal(app.focused(), "name/field")
  app.press("x")
  assert.deepEqual(typed, ["x"], "the top dialog's input took the key it left alone")
  assert.deepEqual(back, [], "the dialog behind saw nothing")
  app.press("tab")
  assert.equal(app.focused(), "next/content", "Tab still moves the focus in the top dialog")
  app.press("escape")
  assert.deepEqual(closes, ["false escape-key"], "Escape still closes the top dialog")
  assert.deepEqual(front, ["x", "tab", "escape"])
  assert.deepEqual(back, [])
})

test("an agent's policy gates a dialog's own keys as well as its parts", () => {
  const seen: string[] = []
  const typed: string[] = []
  const app = createTestApp({
    columns: 24,
    rows: 6,
    view: (frame) => {
      Dialog.Root(
        frame,
        {
          id: "dialog",
          defaultOpen: true,
          keys: (key) => {
            seen.push(key.name === "char" ? key.text : key.name)
            return key.name === "char"
          },
        },
        (root) =>
          Dialog.Content(root, frame.rect, (content) => {
            Input.Root(
              content.frame,
              { id: "name", onValueChange: (value) => typed.push(value) },
              (input) => Input.Field(input, inset(content.rect, [1, 1])),
            )
          }),
      )
    },
  })
  const agent = createAgent(app, { allow: (action) => action.ref !== "dialog" })
  // The input is allowed; the dialog that sees its keys first is not.
  const typedResult = agent.act({ steps: [{ ref: "name", action: "type", args: ["x"] }] })
  assert.equal(typedResult.ok, true, typedResult.error)
  assert.deepEqual(typed, ["x"])
  assert.deepEqual(seen, [], "the denied dialog's keys did not run")
  // A press with no ref reaches the focused input without the denied dialog taking it first.
  const pressed = agent.act({ steps: [{ ref: "", action: "press", args: ["y"] }] })
  assert.equal(pressed.ok, true, pressed.error)
  assert.deepEqual(typed, ["x", "xy"])
  assert.deepEqual(seen, [])
})

test("an agent's policy keeps a denied dialog open on Escape", () => {
  const closes: string[] = []
  let open = true
  const app = createTestApp({
    columns: 24,
    rows: 6,
    view: (frame) => {
      Dialog.Root(
        frame,
        {
          id: "dialog",
          open,
          onOpenChange: (next, details) => {
            open = next
            closes.push(`${next} ${details.reason}`)
          },
          keys: () => false,
        },
        (root) =>
          Dialog.Content(root, frame.rect, (content) => {
            Input.Root(content.frame, { id: "name" }, (input) =>
              Input.Field(input, inset(content.rect, [1, 1])),
            )
          }),
      )
    },
  })
  const agent = createAgent(app, { allow: (action) => action.ref !== "dialog" })
  // Escape reaches the allowed input; the denied dialog's own dismiss stays closed to the step.
  const pressed = agent.act({ steps: [{ ref: "", action: "press", args: ["escape"] }] })
  assert.equal(pressed.ok, true, pressed.error)
  assert.deepEqual(closes, [])
  const dialog = agent.snapshot().components.find((component) => component.ref === "dialog")
  assert.equal(dialog?.state.open, true)
})

test("a keys handler can't forward a key onto a part the step doesn't allow", () => {
  const allowed: string[] = []
  const denied: string[] = []
  const app = createTestApp({
    columns: 24,
    rows: 8,
    view: (frame) => {
      Dialog.Root(
        frame,
        {
          id: "dialog",
          defaultOpen: true,
          keys: (key) => {
            if (key.name === "char" && key.text === "x") {
              frame.focus("denied")
            }
            return false
          },
        },
        (root) =>
          Dialog.Content(root, frame.rect, (content) => {
            const first = inset(content.rect, [1, 1])
            Input.Root(
              content.frame,
              { id: "allowed", onValueChange: (value) => allowed.push(value) },
              (input) => Input.Field(input, first),
            )
            Input.Root(
              content.frame,
              { id: "denied", onValueChange: (value) => denied.push(value) },
              (input) => Input.Field(input, { ...first, y: first.y + 2 }),
            )
          }),
      )
    },
  })
  const agent = createAgent(app, { allow: (action) => action.ref !== "denied" })
  // The dialog is allowed and moves the focus to the denied input while forwarding the key.
  const result = agent.act({ steps: [{ ref: "allowed", action: "type", args: ["x"] }] })
  assert.deepEqual(denied, [], "the denied input did not take the forwarded key")
  assert.deepEqual(allowed, [])
  assert.equal(result.ok, false, "the step is refused rather than leaving focus on the denied part")
  assert.equal(app.focused(), "allowed/field")
})

interface LayerProps extends RootProps {
  open?: boolean
  onDismiss?: () => void
}

// A layer drawn over the app, with nothing inside it unless a body draws it.
function makeLayer(name: string, modal: boolean) {
  return definePrimitive({
    name,
    state: (_context: PrimitiveContext<LayerProps>) => ({}),
    api: () => ({}),
    slots: (slot, Root) => {
      const Content = slot("content", {
        trap: {
          modal,
          escape: (key, content) => {
            if (key.name !== "escape") {
              return false
            }
            content.props.onDismiss?.()
            return true
          },
        },
        present: (content) => content.props.open === true,
        draw: () => {},
      })
      return { Root, Content }
    },
  })
}

const Menu = makeLayer("menu", false)
const Sheet = makeLayer("sheet", true)

test("only the topmost layer hears Escape", () => {
  const state = { back: true, front: true }
  const closed: string[] = []
  const app = createTestApp({
    columns: 10,
    rows: 2,
    view: (frame) => {
      Menu.Root(
        frame,
        {
          id: "back",
          open: state.back,
          onDismiss: () => {
            state.back = false
            closed.push("back")
          },
        },
        (root) => Menu.Content(root, frame.rect),
      )
      Menu.Root(
        frame,
        {
          id: "front",
          open: state.front,
          onDismiss: () => {
            state.front = false
            closed.push("front")
          },
        },
        (root) => Menu.Content(root, frame.rect),
      )
    },
  })
  app.press("escape")
  assert.deepEqual(closed, ["front"], "the layer behind saw nothing")
  app.press("escape")
  assert.deepEqual(closed, ["front", "back"])
})

test("an agent's policy keeps a denied layer's Escape from running", () => {
  let open = true
  const closes: string[] = []
  const app = createTestApp({
    columns: 20,
    rows: 4,
    view: (frame) => {
      Sheet.Root(
        frame,
        {
          id: "sheet",
          open,
          onDismiss: () => {
            open = false
            closes.push("sheet")
          },
        },
        (root) =>
          Sheet.Content(root, frame.rect, (content) => {
            Input.Root(frame, { id: "inside" }, (input) =>
              Input.Field(input, { ...content.rect, rows: 1 }),
            )
          }),
      )
    },
  })
  assert.equal(app.focused(), "inside/field")
  const agent = createAgent(app, { allow: (action) => action.ref !== "sheet" })
  const pressed = agent.act({ steps: [{ ref: "", action: "press", args: ["escape"] }] })
  assert.equal(pressed.ok, true, pressed.error)
  assert.deepEqual(closes, [], "the denied layer's Escape did not run")
  assert.equal(open, true)
})

// A non-modal layer with no keys of its own: drawn inside a part that takes keys, it carries
// that part's handler.
const Drawer = definePrimitive({
  name: "drawer",
  state: (_context: PrimitiveContext<LayerProps>) => ({}),
  api: () => ({}),
  slots: (slot, Root) => {
    const Content = slot("content", {
      trap: { modal: false },
      present: (content) => content.props.open === true,
      draw: () => {},
    })
    return { Root, Content }
  },
})

test("a nested layer can't run a denied ancestor's keys for an agent", () => {
  let open = true
  const app = createTestApp({
    columns: 24,
    rows: 6,
    view: (frame) => {
      Dialog.Root(
        frame,
        {
          id: "outer",
          open,
          onOpenChange: (next) => {
            open = next
          },
        },
        (root) =>
          Dialog.Content(root, frame.rect, (content) => {
            Drawer.Root(frame, { id: "drawer", open: true }, (drawer) =>
              Drawer.Content(drawer, content.rect, (inside) =>
                Input.Root(frame, { id: "inside" }, (input) =>
                  Input.Field(input, { ...inside.rect, rows: 1 }),
                ),
              ),
            )
          }),
      )
    },
  })
  assert.equal(app.focused(), "inside/field")
  const agent = createAgent(app, { allow: (action) => action.ref !== "outer" })
  const pressed = agent.act({ steps: [{ ref: "", action: "press", args: ["escape"] }] })
  assert.equal(pressed.ok, true, pressed.error)
  assert.equal(open, true, "the denied outer dialog's Escape did not run")
})

test("nested dialogs keep each dialog's own policy", () => {
  const state = { outer: true, inner: true }
  const app = createTestApp({
    columns: 26,
    rows: 8,
    view: (frame) => {
      Dialog.Root(
        frame,
        {
          id: "outer",
          open: state.outer,
          onOpenChange: (next) => {
            state.outer = next
          },
        },
        (root) =>
          Dialog.Content(root, frame.rect, (content) => {
            Dialog.Root(
              frame,
              {
                id: "inner",
                open: state.inner,
                onOpenChange: (next) => {
                  state.inner = next
                },
              },
              (inner) =>
                Dialog.Content(inner, content.rect, (inside) => {
                  Input.Root(frame, { id: "inside" }, (input) =>
                    Input.Field(input, { ...inside.rect, rows: 1 }),
                  )
                }),
            )
          }),
      )
    },
  })
  assert.equal(app.focused(), "inside/field")
  const agent = createAgent(app, { allow: (action) => action.ref !== "outer" })
  const pressed = agent.act({ steps: [{ ref: "", action: "press", args: ["escape"] }] })
  assert.equal(pressed.ok, true, pressed.error)
  assert.equal(state.inner, false, "the allowed inner dialog closed")
  assert.equal(state.outer, true, "the denied outer dialog stayed open")
})
