import assert from "node:assert/strict"
import { test } from "node:test"
import { createAgent } from "../src/agent/agent.ts"
import { CheckboxGroup, createTestApp, type Key } from "../src/index.ts"
import { multiselectPrompt } from "../src/prompt/prompt.ts"

const items = [
  { value: "lint", label: "Lint" },
  { value: "test", label: "Test" },
  { value: "build", label: "Build" },
]

test("Space checks and unchecks; the values keep the items' order; Enter submits", () => {
  const changes: (readonly string[])[] = []
  const submitted: (readonly string[])[] = []
  const app = createTestApp({
    columns: 20,
    rows: 3,
    view: (frame) =>
      CheckboxGroup.Root(
        frame,
        {
          id: "steps",
          items,
          onValueChange: (values) => changes.push(values),
          onSubmit: (values) => submitted.push(values),
        },
        (root) => CheckboxGroup.Content(root, frame.rect),
      ),
  })
  assert.deepEqual(app.screen(), ["◻ Lint", "◻ Test", "◻ Build"])
  app.press("down")
  app.press("down")
  app.press(" ")
  app.press("up")
  app.press("up")
  app.press(" ")
  assert.deepEqual(app.screen(), ["◼ Lint", "◻ Test", "◼ Build"])
  assert.deepEqual(changes, [["build"], ["lint", "build"]])
  app.press(" ")
  app.press("enter")
  assert.deepEqual(submitted, [["build"]])
  // Typeahead moves to an item by its label.
  app.press("t")
  app.press(" ")
  assert.deepEqual(app.screen()[1], "◼ Test")
})

/** Items whose reads by index are counted: how many a keystroke takes to look through them. */
function countedItems(count: number) {
  const list = Array.from({ length: count }, (_, index) => ({
    value: `check-${index}`,
    label: `Check ${index}`,
  }))
  let reads = 0
  const proxied = new Proxy(list, {
    get(target, key, receiver) {
      if (typeof key === "string" && /^[0-9]+$/.test(key)) {
        reads++
      }
      return Reflect.get(target, key, receiver)
    },
  })
  return {
    items: proxied,
    reads: () => reads,
    reset: () => {
      reads = 0
    },
  }
}

test("a typeahead keystroke reads each checkbox item a few times, not once per candidate", () => {
  const counted = countedItems(2000)
  const app = createTestApp({
    columns: 24,
    rows: 3,
    view: (frame) =>
      CheckboxGroup.Root(frame, { items: counted.items }, (root) =>
        CheckboxGroup.Content(root, frame.rect),
      ),
  })
  assert.equal(app.screen()[0], "◻ Check 0")
  counted.reset()
  app.press("z")
  assert.equal(app.screen()[0], "◻ Check 0", "nothing starts with z")
  assert.ok(counted.reads() <= 2000 * 4, `one keystroke read the items ${counted.reads()} times`)
})

test("an in-place edit in the middle of a long checkbox group reaches the next arrow", () => {
  const live = Array.from({ length: 2000 }, (_, index) => ({
    value: `check-${index}`,
    label: `Check ${index}`,
  }))
  let highlighted = ""
  const app = createTestApp({
    columns: 24,
    rows: 3,
    view: (frame) =>
      CheckboxGroup.Root(
        frame,
        {
          id: "checks",
          items: live,
          defaultHighlighted: "check-1000",
          onHighlight: (next) => (highlighted = next),
        },
        (root) => CheckboxGroup.Content(root, frame.rect),
      ),
  })
  app.press("down")
  assert.equal(highlighted, "check-1001")
  live[1002] = { value: "changed", label: "Changed" }
  app.frame.redraw()
  app.settle()
  app.press("down")
  assert.equal(highlighted, "changed")
})

test("a multiselect prompt waits for one when it's required, and leaves the labels", () => {
  const given: (readonly string[] | null)[] = []
  const app = createTestApp({
    columns: 40,
    ...multiselectPrompt({ message: "Run", items, required: true }, (values) => given.push(values)),
  })
  assert.deepEqual(app.screen()[0], "? Run space checks · enter submits")
  app.press("enter")
  assert.deepEqual(app.screen()[0], "? Run check one at least")
  assert.deepEqual(given, [])
  app.press(" ")
  app.press("end")
  app.press(" ")
  app.press("enter")
  assert.deepEqual(given, [["lint", "build"]])
  assert.deepEqual(app.screen(), ["✔ Run Lint, Build", "", "", ""])
})

type CheckboxApi = {
  toggle: (value: string, key: Key | null) => boolean
  submit: () => boolean
  navigate: (key: Key) => boolean
}

const right: Key = {
  name: "right",
  text: "",
  base: "right",
  event: "press",
  ctrl: false,
  alt: false,
  shift: false,
  alone: true,
}

test("a disabled checkbox group's api takes no toggle, submit or navigation", () => {
  const changes: (readonly string[])[] = []
  const submitted: (readonly string[])[] = []
  let api: CheckboxApi | undefined
  const app = createTestApp({
    mouse: true,
    columns: 20,
    rows: 3,
    view: (frame) =>
      CheckboxGroup.Root(
        frame,
        {
          id: "steps",
          items,
          disabled: true,
          onValueChange: (values) => changes.push(values),
          onSubmit: (values) => submitted.push(values),
        },
        (root) => {
          api = root.api
          return CheckboxGroup.Content(root, frame.rect)
        },
      ),
  })
  app.click(2, 0)
  app.press("down")
  app.press("space")
  app.press("enter")
  assert.deepEqual(app.screen(), ["◻ Lint", "◻ Test", "◻ Build"])
  assert.deepEqual(changes, [])
  assert.deepEqual(submitted, [])
  assert.ok(api)
  assert.equal(api.toggle("test", null), false)
  assert.equal(api.submit(), false)
  assert.equal(api.navigate(right), false)
  assert.deepEqual(changes, [])
  assert.deepEqual(submitted, [])
})

test("an agent cannot toggle or submit a disabled checkbox group", () => {
  const changes: (readonly string[])[] = []
  const submitted: (readonly string[])[] = []
  const app = createTestApp({
    columns: 20,
    rows: 3,
    view: (frame) =>
      CheckboxGroup.Root(
        frame,
        {
          id: "steps",
          items,
          disabled: true,
          onValueChange: (values) => changes.push(values),
          onSubmit: (values) => submitted.push(values),
        },
        (root) => CheckboxGroup.Content(root, frame.rect),
      ),
  })
  const agent = createAgent(app)
  const component = agent.snapshot().components.find((entry) => entry.ref === "steps")
  assert.equal(component?.state.disabled, true)
  assert.equal(
    agent.act({ steps: [{ ref: "steps", action: "toggle", args: ["test"] }] }).error,
    "steps toggle: it is disabled",
  )
  assert.equal(
    agent.act({ steps: [{ ref: "steps", action: "submit", args: [] }] }).error,
    "steps submit: it is disabled",
  )
  assert.deepEqual(changes, [])
  assert.deepEqual(submitted, [])
  const after = agent.snapshot().components.find((entry) => entry.ref === "steps")
  assert.deepEqual(after?.state.value, [])
})

test("an agent checks items and submits", () => {
  const submitted: (readonly string[])[] = []
  const app = createTestApp({
    columns: 20,
    rows: 3,
    view: (frame) =>
      CheckboxGroup.Root(
        frame,
        { id: "steps", items, onSubmit: (values) => submitted.push(values) },
        (root) => CheckboxGroup.Content(root, frame.rect),
      ),
  })
  const agent = createAgent(app)
  const result = agent.act({
    steps: [
      { ref: "steps", action: "toggle", args: ["test"] },
      { ref: "steps", action: "submit", args: [] },
    ],
  })
  assert.equal(result.ok, true, result.error)
  assert.deepEqual(submitted, [["test"]])
  assert.deepEqual(result.snapshot.components[0]?.state.value, ["test"])
  assert.match(
    agent.act({ steps: [{ ref: "steps", action: "toggle", args: ["x"] }] }).error,
    /no item "x"/,
  )
})
