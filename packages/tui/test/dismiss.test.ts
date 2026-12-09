import assert from "node:assert/strict"
import { test } from "node:test"
import {
  Button,
  createDismiss,
  createTestApp,
  type Frame,
  type Key,
  type KeyName,
} from "../src/index.ts"

function key(name: KeyName, extra: { text?: string; alt?: boolean } = {}): Key {
  const text = extra.text ?? ""
  return {
    name,
    text,
    base: name === "char" ? text : name,
    event: "press",
    ctrl: false,
    alt: extra.alt === true,
    shift: false,
    alone: true,
  }
}

const escape = key("escape")

function frame() {
  return { layers: [] } as unknown as Frame
}

test("Escape closes an open layer and leaves other keys alone", () => {
  const closed: string[] = []
  let open = true
  const dismiss = createDismiss({
    open: () => open,
    close: (reason) => {
      closed.push(reason)
      open = false
      return true
    },
  })
  assert.equal(dismiss.escape(key("enter")), false)
  assert.equal(dismiss.escape(escape), true)
  assert.deepEqual(closed, ["escape-key"])
  assert.equal(dismiss.escape(escape), false, "a closed layer takes nothing")
})

test("a layer that refuses dismissal hears the attempt", () => {
  const attempts: string[] = []
  let closed = 0
  const dismiss = createDismiss({
    open: () => true,
    dismissible: () => false,
    close: () => {
      closed++
      return true
    },
    onDismissAttempt: (details) => attempts.push(details.reason),
  })
  assert.equal(dismiss.escape(escape), false)
  assert.deepEqual(attempts, ["escape-key"])
  assert.equal(closed, 0)
})

test("register adds the open layer, with its keys-first handler and outside press", () => {
  const closed: string[] = []
  const first = [false]
  const dismiss = createDismiss({
    open: () => true,
    close: (reason, pressed) => {
      closed.push(`${reason}:${pressed?.name ?? ""}`)
      return true
    },
    closeOnOutsidePress: () => true,
    keysFirst: () => {
      first[0] = true
      return false
    },
  })
  const layers = frame()
  dismiss.register(layers, {
    id: "menu/content",
    owner: "menu",
    rect: { x: 2, y: 1, columns: 4, rows: 2 },
    modal: false,
    contains: (x, y) => x === 2 && y === 1,
    initialFocus: "menu/first",
    finalFocus: "menu/trigger",
    restoreFocus: false,
  })
  assert.equal(layers.layers.length, 1)
  const layer = layers.layers[0]
  assert.equal(layer?.id, "menu/content")
  assert.equal(layer?.owner, "menu")
  assert.equal(layer?.modal, false)
  assert.equal(layer?.keysFirstOwner, "menu")
  assert.equal(layer?.onEscapeOwner, "menu")
  assert.equal(layer?.onOutsidePressOwner, "menu")
  assert.equal(layer?.contains?.(2, 1), true)
  assert.equal(layer?.keysFirst?.(key("escape")), false)
  assert.equal(first[0], true)
  assert.equal(layer?.onEscape?.(escape), true)
  assert.equal(layer?.onOutsidePress?.(key("mouse")), true)
  assert.equal(layer?.initialFocus, "menu/first")
  assert.equal(layer?.finalFocus, "menu/trigger")
  assert.equal(layer?.restoreFocus, false)
  assert.deepEqual(closed, ["escape-key:escape", "outside-press:mouse"])
})

test("a closed layer registers nothing", () => {
  const dismiss = createDismiss({ open: () => false, close: () => true })
  const layers = frame()
  assert.equal(
    dismiss.register(layers, {
      id: "menu/content",
      owner: "menu",
      rect: { x: 0, y: 0, columns: 1, rows: 1 },
      modal: false,
    }),
    undefined,
  )
  assert.equal(layers.layers.length, 0)
})

test("an outside press reports a refusal only when it was asked to stay open", () => {
  const attempts: string[] = []
  const dismiss = createDismiss({
    open: () => true,
    closeOnOutsidePress: () => false,
    close: () => true,
    onDismissAttempt: (details) => attempts.push(details.reason),
  })
  const layers = frame()
  dismiss.register(layers, {
    id: "popup/content",
    owner: "popup",
    rect: { x: 0, y: 0, columns: 2, rows: 2 },
    modal: false,
  })
  assert.equal(layers.layers[0]?.onOutsidePress?.(key("mouse")), false)
  assert.deepEqual(attempts, ["outside-press"])
})

test("an app routes Escape and outside presses to the top layer", () => {
  let open = true
  const closes: string[] = []
  const appKeys: string[] = []
  const app = createTestApp({
    mouse: true,
    columns: 20,
    rows: 5,
    view: (viewFrame) => {
      Button.Root(viewFrame, { id: "behind", label: "Behind", onPress: () => {} }, (root) =>
        Button.Content(root, { x: 0, y: 4, columns: 10, rows: 1 }),
      )
      const dismiss = createDismiss({
        open: () => open,
        close: (reason) => {
          closes.push(reason)
          open = false
          return true
        },
        closeOnOutsidePress: () => true,
      })
      dismiss.register(viewFrame, {
        id: "layer/content",
        owner: "layer",
        rect: { x: 2, y: 1, columns: 8, rows: 2 },
        modal: false,
      })
    },
    keys: (pressed) => {
      appKeys.push(pressed.name)
      return false
    },
  })
  app.click(0, 4)
  assert.deepEqual(closes, ["outside-press"])
  open = true
  app.frame.redraw()
  app.settle()
  app.press("escape")
  assert.deepEqual(closes, ["outside-press", "escape-key"])
  assert.equal(appKeys.includes("escape"), false)
})
