import assert from "node:assert/strict"
import { test } from "node:test"
import { createAgent } from "../src/agent/agent.ts"
import { createTestApp, Tabs, text } from "../src/index.ts"

const items = [
  { value: "chat", label: "Chat" },
  { value: "files", label: "Files" },
  { value: "logs", label: "Logs" },
]

test("tabs open with Left, Right, Home and End, and the view draws the open one", () => {
  const opened: string[] = []
  const app = createTestApp({
    columns: 30,
    rows: 2,
    view: (frame) =>
      Tabs.Root(
        frame,
        { id: "tabs", items, loop: false, onValueChange: (value) => opened.push(value) },
        (root) => {
          Tabs.List(root, { x: 0, y: 0, columns: 30, rows: 1 })
          text(frame, 1, 1, `Showing ${root.api.value()}`)
        },
      ),
  })
  assert.deepEqual(app.screen(), [" Chat  Files  Logs", " Showing chat"])
  app.press("right")
  app.press("right")
  app.press("right")
  assert.equal(app.screen()[1], " Showing logs")
  app.press("home")
  app.press("left")
  assert.deepEqual(opened, ["files", "logs", "chat"])
  // The open tab takes the highlight while the list has the focus; the others are muted.
  const { cells, styles } = app.frame
  assert.equal(cells.styles[1], styles.style({ fg: 6, bold: true, underline: true, inverse: true }))
  assert.equal(cells.styles[8], styles.style({ dim: true }))
})

test("Page Up and Page Down are left to the app", () => {
  const keys: string[] = []
  let value = ""
  const app = createTestApp({
    columns: 30,
    rows: 1,
    view: (frame) =>
      Tabs.Root(frame, { id: "tabs", items, onValueChange: (next) => (value = next) }, (root) =>
        Tabs.List(root, frame.rect),
      ),
    keys: (key) => {
      keys.push(key.name)
      return false
    },
  })
  app.press("pagedown")
  app.press("pageup")
  assert.deepEqual(keys, ["pagedown", "pageup"])
  assert.equal(value, "")
})

test("in-place item changes reach keyboard navigation after a redraw", () => {
  const live = [
    { value: "a", label: "A" },
    { value: "b", label: "B" },
  ]
  let value = ""
  const app = createTestApp({
    columns: 30,
    rows: 1,
    view: (frame) =>
      Tabs.Root(
        frame,
        { id: "tabs", items: live, onValueChange: (next) => (value = next) },
        (root) => Tabs.List(root, frame.rect),
      ),
  })
  live[1] = { value: "beta", label: "Beta" }
  app.frame.redraw()
  app.settle()
  app.press("end")
  assert.equal(value, "beta")
  live.push({ value: "gamma", label: "Gamma" })
  app.frame.redraw()
  app.settle()
  app.press("end")
  assert.equal(value, "gamma")
})

test("an in-place edit in the middle of a long tab row reaches the next arrow", () => {
  const live = Array.from({ length: 2000 }, (_, index) => ({
    value: `tab-${index}`,
    label: `Tab ${index}`,
  }))
  let value = ""
  const app = createTestApp({
    columns: 30,
    rows: 1,
    view: (frame) =>
      Tabs.Root(
        frame,
        {
          id: "tabs",
          items: live,
          defaultValue: "tab-1000",
          onValueChange: (next) => (value = next),
        },
        (root) => Tabs.List(root, frame.rect),
      ),
  })
  app.press("right")
  assert.equal(value, "tab-1001")
  live[1002] = { value: "changed", label: "Changed" }
  app.frame.redraw()
  app.settle()
  app.press("right")
  assert.equal(value, "changed")
})

test("a tab row keeps its hint as tabs move, and when its owner refuses the keys", () => {
  const live = Array.from({ length: 2000 }, (_, index) => ({
    value: `tab-${index}`,
    label: `Tab ${index}`,
  }))
  const opened: string[] = []
  let open = "tab-1000"
  let state: { highlightIndex: number } | undefined
  const app = createTestApp({
    columns: 30,
    rows: 1,
    view: (frame) =>
      Tabs.Root(
        frame,
        { id: "tabs", items: live, value: open, onValueChange: (value) => opened.push(value) },
        (root) => {
          state = root.state
          Tabs.List(root, frame.rect)
        },
      ),
  })
  app.press("right")
  assert.deepEqual(opened, ["tab-1001"], "the owner hears the key and keeps the open tab")
  assert.equal(state?.highlightIndex, 1000, "the hint stays on the open tab, not the key's target")
  live.unshift({ value: "new", label: "New" })
  app.frame.redraw()
  app.settle()
  assert.equal(state?.highlightIndex, 1001, "the hint follows the open tab a prepend moved")
  live[1001] = { value: "gone", label: "Gone" }
  app.frame.redraw()
  app.settle()
  app.press("right")
  assert.deepEqual(
    opened,
    ["tab-1001", "tab-0"],
    "a gone open tab leaves the keys on the first tab",
  )
})

test("tabs wrap by default", () => {
  const opened: string[] = []
  const app = createTestApp({
    columns: 30,
    rows: 1,
    view: (frame) =>
      Tabs.Root(
        frame,
        { id: "tabs", items, onValueChange: (value) => opened.push(value) },
        (root) => Tabs.List(root, frame.rect),
      ),
  })
  app.press("left")
  app.press("right")
  assert.deepEqual(opened, ["logs", "chat"])
})

test("a click past the tabs that fit does not open an undrawn tab", () => {
  const opened: string[] = []
  const app = createTestApp({
    mouse: true,
    columns: 9,
    rows: 2,
    view: (frame) =>
      Tabs.Root(
        frame,
        {
          id: "tabs",
          items: [
            { value: "a", label: "AAAA" },
            { value: "b", label: "BBBB" },
            { value: "c", label: "CCCC" },
          ],
          defaultValue: "c",
          onValueChange: (value) => opened.push(value),
        },
        (root) => {
          Tabs.List(root, { x: 0, y: 0, columns: 9, rows: 1 })
          text(frame, 0, 1, root.api.value())
        },
      ),
  })
  assert.deepEqual(app.screen(), [" AAAA", "c"])
  app.click(7, 0)
  assert.deepEqual(opened, [])
  assert.deepEqual(app.screen(), [" AAAA", "c"])
  app.click(2, 0)
  assert.deepEqual(opened, ["a"])
  assert.deepEqual(app.screen(), [" AAAA", "a"])
})

test("an agent opens a tab", () => {
  const app = createTestApp({
    columns: 30,
    rows: 2,
    view: (frame) => Tabs.Root(frame, { id: "tabs", items }, (root) => Tabs.List(root, frame.rect)),
  })
  const agent = createAgent(app)
  assert.equal(agent.act({ steps: [{ ref: "tabs", action: "open", args: ["files"] }] }).ok, true)
  assert.equal(agent.snapshot().components[0]?.state.value, "files")
  assert.match(
    agent.act({ steps: [{ ref: "tabs", action: "open", args: ["x"] }] }).error,
    /no tab "x"/,
  )
})
