import assert from "node:assert/strict"
import { test } from "node:test"
import { Button, createFocusTrap, createTestApp, definePrimitive, text } from "../src/index.ts"

test("a focus trap defaults to a modal trap that restores focus", () => {
  const trap = createFocusTrap()
  assert.deepEqual(trap.config(), {
    modal: true,
    initialFocus: "",
    finalFocus: "",
    restoreFocus: true,
  })
})

test("a focus trap reads its targets and rules each time", () => {
  let initial = "first"
  let final = ""
  let restore = true
  const trap = createFocusTrap({
    initialFocus: () => initial,
    finalFocus: () => final,
    restoreFocus: () => restore,
    modal: () => false,
  })
  assert.deepEqual(trap.config(), {
    modal: false,
    initialFocus: "first",
    finalFocus: "",
    restoreFocus: true,
  })
  initial = "second"
  final = "outside"
  restore = false
  assert.equal(trap.initialFocus(), "second")
  assert.equal(trap.finalFocus(), "outside")
  assert.deepEqual(trap.config(), {
    modal: false,
    initialFocus: "second",
    finalFocus: "outside",
    restoreFocus: false,
  })
})

test("a config object reads its options again on every access", () => {
  let initial = "first"
  const trap = createFocusTrap({ initialFocus: () => initial })
  const config = trap.config()
  assert.equal(config.initialFocus, "first")
  initial = "second"
  assert.equal(config.initialFocus, "second")
})

test("a trap moves focus to its target on open and back on close", () => {
  let open = true
  const trap = createFocusTrap({
    initialFocus: () => "second",
    finalFocus: () => "outside",
  })
  const Trap = definePrimitive({
    name: "trap",
    state: () => ({}),
    api: () => ({}),
    slots: (slot, Root) => {
      const Content = slot("content", {
        present: () => open,
        trap: trap.config(),
        decorate: (part) => part.rect,
        draw: (part) => {
          Button.Root(part.frame, { id: "first", label: "First", onPress: () => {} }, (root) =>
            Button.Content(root, { x: part.rect.x, y: part.rect.y, columns: 10, rows: 1 }),
          )
          Button.Root(part.frame, { id: "second", label: "Second", onPress: () => {} }, (root) =>
            Button.Content(root, { x: part.rect.x, y: part.rect.y + 1, columns: 10, rows: 1 }),
          )
          Button.Root(
            part.frame,
            {
              id: "close",
              label: "Close",
              onPress: () => {
                open = false
              },
            },
            (root) =>
              Button.Content(root, { x: part.rect.x, y: part.rect.y + 2, columns: 10, rows: 1 }),
          )
          text(part.frame, part.rect.x, part.rect.y, "trap", part.style, part.rect)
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
      Trap.Root(frame, { id: "trap" }, (root) =>
        Trap.Content(root, { x: 0, y: 0, columns: 12, rows: 3 }),
      )
    },
  })
  assert.equal(app.focused(), "second/content")
  app.press("tab")
  assert.equal(app.focused(), "close/content", "Tab stays inside the trap")
  app.focus("close")
  app.press("enter")
  app.frame.redraw()
  app.settle()
  assert.equal(app.focused(), "outside/content")
})
