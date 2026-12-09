import assert from "node:assert/strict"
import { test } from "node:test"
import { createInputHistory, type Key, type KeyName } from "../src/index.ts"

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

test("reset forgets the position and keeps a new draft", () => {
  const run = harness()
  run.history.keys(key("up"))
  run.history.keys(key("up"))
  run.history.reset()
  run.history.keys(key("up"))
  assert.equal(run.value, "third", "Up starts again at the newest entry")
})
