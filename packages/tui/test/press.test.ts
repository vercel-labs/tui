import assert from "node:assert/strict"
import { test } from "node:test"
import {
  createPress,
  createTestApp,
  definePrimitive,
  type Key,
  type KeyName,
  text,
} from "../src/index.ts"

function key(
  name: KeyName,
  extra: { text?: string; ctrl?: boolean; alt?: boolean; shift?: boolean; alone?: boolean } = {},
): Key {
  const textValue = extra.text ?? ""
  return {
    name,
    text: textValue,
    base: name === "char" ? textValue : name,
    event: "press",
    ctrl: extra.ctrl === true,
    alt: extra.alt === true,
    shift: extra.shift === true,
    alone: extra.alone !== false,
  }
}

function mouse(action: "press" | "release" | "drag", button: "left" | "right" = "left"): Key {
  const item = key("mouse")
  item.mouse = { action, button, x: 0, y: 0 }
  return item
}

test("Enter, Space, and a left click press a control", () => {
  const pressed: (Key | null)[] = []
  const press = createPress({ onPress: (pressedKey) => pressed.push(pressedKey) })
  assert.equal(press.keys(key("enter")), true)
  assert.equal(press.keys(key("char", { text: " " })), true)
  assert.equal(press.mouse(mouse("press")), true)
  assert.equal(press.press(), true)
  assert.equal(pressed.length, 4)
})

test("modified presses, other keys, and other mouse actions do not press", () => {
  const pressed: (Key | null)[] = []
  const press = createPress({ onPress: (pressedKey) => pressed.push(pressedKey) })
  assert.equal(press.keys(key("enter", { shift: true })), false)
  assert.equal(press.keys(key("enter", { ctrl: true })), false)
  assert.equal(press.keys(key("char", { text: " ", alt: true })), false)
  assert.equal(press.keys(key("char", { text: "a" })), false)
  assert.equal(press.keys(key("enter", { alone: false })), false)
  assert.equal(press.mouse(mouse("release")), false)
  assert.equal(press.mouse(mouse("drag")), false)
  assert.equal(press.mouse(mouse("press", "right")), false)
  assert.deepEqual(pressed, [])
})

test("space can be left to the app", () => {
  let count = 0
  const press = createPress({ space: () => false, onPress: () => count++ })
  assert.equal(press.keys(key("char", { text: " " })), false)
  assert.equal(press.keys(key("enter")), true)
  assert.equal(count, 1)
})

test("a press the control did not take lets the key bubble", () => {
  const press = createPress({ onPress: () => false })
  assert.equal(press.keys(key("enter")), false)
  assert.equal(press.keys(key("char", { text: " " })), false)
  assert.equal(press.press(), false)
  assert.equal(press.mouse(mouse("press")), true, "a click is still consumed")
})

test("a disabled control presses nothing", () => {
  let count = 0
  let disabled = true
  const press = createPress({ disabled: () => disabled, onPress: () => count++ })
  assert.equal(press.disabled(), true)
  assert.equal(press.keys(key("enter")), false)
  assert.equal(press.mouse(mouse("press")), false)
  assert.equal(press.press(), false)
  disabled = false
  assert.equal(press.press(), true)
  assert.equal(count, 1)
})

test("a primitive can wire createPress into its keys, mouse, and api", () => {
  const presses: string[] = []
  let disabled = false
  const Tap = definePrimitive({
    name: "tap",
    state: () => ({}),
    api: (context) => {
      const press = createPress({
        disabled: () => disabled,
        onPress: () => {
          presses.push("pressed")
          context.redraw()
        },
      })
      return { press }
    },
    slots: (slot, Root) => {
      const Content = slot("content", {
        focusable: true,
        keys: (pressedKey, part) => part.api.press.keys(pressedKey),
        mouse: (pressedKey, part) => part.api.press.mouse(pressedKey),
        draw: (part) => text(part.frame, part.rect.x, part.rect.y, "tap"),
      })
      return { Root, Content }
    },
  })
  const app = createTestApp({
    mouse: true,
    columns: 10,
    rows: 1,
    view: (frame) => Tap.Root(frame, { id: "tap" }, (root) => Tap.Content(root, frame.rect)),
  })
  app.press("enter")
  app.press("space")
  app.click(0, 0)
  assert.deepEqual(presses, ["pressed", "pressed", "pressed"])
  disabled = true
  app.press("enter")
  app.press("space")
  app.click(0, 0)
  assert.deepEqual(presses, ["pressed", "pressed", "pressed"])
})
