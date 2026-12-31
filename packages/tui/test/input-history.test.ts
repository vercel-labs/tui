import assert from "node:assert/strict"
import { test } from "node:test"
import {
  createInputHistory,
  createTestApp,
  Input,
  type Key,
  type KeyName,
  Textarea,
} from "../src/index.ts"

function key(
  name: KeyName,
  extra: { ctrl?: boolean; alt?: boolean; shift?: boolean; alone?: boolean } = {},
): Key {
  return {
    name,
    text: "",
    base: name,
    event: "press",
    ctrl: extra.ctrl === true,
    alt: extra.alt === true,
    shift: extra.shift === true,
    alone: extra.alone !== false,
  }
}

function harness(entries: string[] = ["first", "second", "third"]) {
  let value = "draft"
  const writes: string[] = []
  const edge: ("up" | "down")[] = []
  let atEdge = true
  let refuse = false
  const history = createInputHistory({
    entries: () => entries,
    read: () => value,
    write: (next) => {
      if (refuse) {
        return false
      }
      value = next
      writes.push(next)
      return true
    },
    atEdge: (direction) => {
      edge.push(direction)
      return atEdge
    },
  })
  return {
    history,
    writes,
    edge,
    get value() {
      return value
    },
    set atEdge(next: boolean) {
      atEdge = next
    },
    set refuse(next: boolean) {
      refuse = next
    },
  }
}

test("Up walks back through the entries and Down walks forward to the draft", () => {
  const run = harness()
  assert.equal(run.history.keys(key("up")), true)
  assert.equal(run.value, "third")
  run.history.keys(key("up"))
  assert.equal(run.value, "second")
  run.history.keys(key("up"))
  assert.equal(run.value, "first")
  assert.equal(run.history.keys(key("up")), false, "the oldest entry stays")
  run.history.keys(key("down"))
  assert.equal(run.value, "second")
  run.history.keys(key("down"))
  assert.equal(run.value, "third")
  run.history.keys(key("down"))
  assert.equal(run.value, "draft")
  assert.equal(run.history.keys(key("down")), false, "the draft stays")
  assert.deepEqual(run.writes, ["third", "second", "first", "second", "third", "draft"])
})

test("it only takes a plain Up or Down", () => {
  const run = harness()
  assert.equal(run.history.keys(key("up", { ctrl: true })), false)
  assert.equal(run.history.keys(key("down", { alt: true })), false)
  assert.equal(run.history.keys(key("up", { shift: true })), false)
  assert.equal(run.history.keys(key("up", { alone: false })), false)
  assert.equal(run.history.keys(key("enter")), false)
  assert.equal(run.value, "draft")
})

test("it leaves the key to a multiline field that is not at the edge", () => {
  const run = harness()
  run.atEdge = false
  assert.equal(run.history.keys(key("up")), false)
  assert.deepEqual(run.edge, ["up"])
  run.atEdge = true
  assert.equal(run.history.keys(key("up")), true)
})

test("an empty history and a refused write take nothing", () => {
  const empty = harness([])
  assert.equal(empty.history.keys(key("up")), false)
  const refused = harness()
  refused.refuse = true
  assert.equal(refused.history.keys(key("up")), false)
  assert.equal(refused.value, "draft")
  refused.refuse = false
  assert.equal(refused.history.keys(key("up")), true, "the position did not move")
  assert.equal(refused.value, "third")
})

test("Down can restore the draft after history is cleared during recall", () => {
  const entries = ["one", "two"]
  const run = harness(entries)
  run.history.keys(key("up"))
  entries.length = 0
  assert.equal(run.history.keys(key("up")), false)
  run.refuse = true
  assert.equal(run.history.keys(key("down")), false)
  assert.equal(run.value, "two")
  run.refuse = false
  assert.equal(run.history.keys(key("down")), true)
  assert.equal(run.value, "draft")
  assert.equal(run.history.keys(key("down")), false)
  entries.push("new")
  assert.equal(run.history.keys(key("up")), true)
  assert.equal(run.value, "new")
})

test("reset forgets the position and keeps a new draft", () => {
  const run = harness()
  run.history.keys(key("up"))
  run.history.keys(key("up"))
  run.history.reset()
  run.history.keys(key("up"))
  assert.equal(run.value, "third", "Up starts again at the newest entry")
})

test("an input walks its history with Up and Down, and keeps the draft after the newest", () => {
  const app = createTestApp({
    columns: 20,
    rows: 1,
    view: (frame) =>
      Input.Root(frame, { id: "cmd", history: ["one", "two", "three"] }, (root) =>
        Input.Field(root, frame.rect),
      ),
  })
  app.type("draft")
  app.press("up")
  assert.equal(app.screen()[0].trimEnd(), "three")
  app.press("up")
  assert.equal(app.screen()[0].trimEnd(), "two")
  app.press("up")
  app.press("up")
  assert.equal(app.screen()[0].trimEnd(), "one", "the oldest entry stays")
  app.press("down")
  assert.equal(app.screen()[0].trimEnd(), "two")
  app.press("down")
  app.press("down")
  assert.equal(app.screen()[0].trimEnd(), "draft", "past the newest, the draft comes back")
})

test("a textarea takes Up for its own rows and recalls only at the first one", () => {
  let value = ""
  const app = createTestApp({
    columns: 10,
    rows: 3,
    view: (frame) =>
      Textarea.Root(
        frame,
        { id: "note", history: ["alpha", "beta"], onValueChange: (next) => (value = next) },
        (root) => Textarea.Field(root, frame.rect),
      ),
  })
  app.type("ab")
  app.press("enter")
  app.type("cd")
  assert.deepEqual(app.screen(), ["ab", "cd", ""])
  app.press("up")
  assert.equal(value, "ab\ncd", "up moves the caret while a row is above it")
  app.press("up")
  assert.equal(value, "beta", "up at the first row recalls the newest entry")
  assert.deepEqual(app.screen(), ["beta", "", ""])
})

test("a range selected in the field keeps Up and Down, and Enter starts the walk over", () => {
  const submitted: string[] = []
  const app = createTestApp({
    columns: 20,
    rows: 1,
    view: (frame) =>
      Input.Root(
        frame,
        {
          id: "cmd",
          selectable: true,
          history: ["one", "two"],
          onSubmit: (value) => submitted.push(value),
        },
        (root) => Input.Field(root, frame.rect),
      ),
  })
  app.type("typed")
  app.press("shift+left")
  app.press("up")
  assert.equal(app.screen()[0].trimEnd(), "typed", "the selection kept the key")
  app.press("right")
  app.press("up")
  assert.equal(app.screen()[0].trimEnd(), "two")
  app.press("enter")
  assert.deepEqual(submitted, ["two"])
  app.press("up")
  assert.equal(app.screen()[0].trimEnd(), "two", "a submit starts the walk at the newest entry")
})

test("submitting through the api starts the next walk at the newest entry", () => {
  let api: { submit: () => boolean } | undefined
  const submitted: string[] = []
  const app = createTestApp({
    columns: 20,
    rows: 1,
    view: (frame) =>
      Input.Root(
        frame,
        { id: "cmd", history: ["one", "two"], onSubmit: (value) => submitted.push(value) },
        (root) => {
          api = root.api
          return Input.Field(root, frame.rect)
        },
      ),
  })
  app.press("up")
  app.press("up")
  assert.equal(app.screen()[0].trimEnd(), "one")
  api?.submit()
  assert.deepEqual(submitted, ["one"])
  app.press("up")
  assert.equal(app.screen()[0].trimEnd(), "two", "the walk starts over at the newest entry")
})

test("a recalled entry is cut to the field's maxLength", () => {
  const app = createTestApp({
    columns: 20,
    rows: 1,
    view: (frame) =>
      Input.Root(frame, { id: "cmd", history: ["a rather long command"], maxLength: 5 }, (root) =>
        Input.Field(root, frame.rect),
      ),
  })
  app.press("up")
  assert.equal(app.screen()[0].trimEnd(), "a rat")
})

test("a recall reports the key that asked for it", () => {
  const details: string[] = []
  const app = createTestApp({
    columns: 20,
    rows: 1,
    view: (frame) =>
      Input.Root(
        frame,
        {
          id: "cmd",
          history: ["one"],
          onValueChange: (_value, next) =>
            details.push(`${next.reason}:${next.source}:${next.key?.name ?? "none"}`),
        },
        (root) => Input.Field(root, frame.rect),
      ),
  })
  app.press("up")
  assert.deepEqual(details, ["history-recall:keyboard:up"])
})
