import assert from "node:assert/strict"
import { test } from "node:test"
import {
  createMultilineEditing,
  type Key,
  type KeyName,
  textIndexAt,
  textRowOf,
  wrapTextRows,
} from "../src/index.ts"

function key(
  name: KeyName,
  extra: { text?: string; ctrl?: boolean; alt?: boolean; shift?: boolean } = {},
): Key {
  return {
    name,
    text: extra.text ?? "",
    base: name === "char" ? (extra.text ?? "") : name,
    event: "press",
    ctrl: extra.ctrl === true,
    alt: extra.alt === true,
    shift: extra.shift === true,
    alone: true,
  }
}

test("wrapTextRows breaks at spaces and keeps every index on a row", () => {
  assert.deepEqual(wrapTextRows("hello world", 6), [
    { start: 0, end: 6 },
    { start: 6, end: 11 },
  ])
  assert.deepEqual(wrapTextRows("a\nb", 10), [
    { start: 0, end: 1 },
    { start: 2, end: 3 },
  ])
  assert.deepEqual(wrapTextRows("", 5), [{ start: 0, end: 0 }])
  const out = [{ start: 9, end: 9 }]
  assert.equal(wrapTextRows("abc", 10, out), out)
  assert.deepEqual(out, [{ start: 0, end: 3 }])
})

test("textRowOf and textIndexAt map between cursors and rows", () => {
  const rows = wrapTextRows("hello world", 6)
  assert.equal(textRowOf(rows, 0), 0)
  assert.equal(textRowOf(rows, 5), 0)
  assert.equal(textRowOf(rows, 6), 1, "a wrap starts the next row")
  assert.equal(textIndexAt("hello world", rows[0] ?? { start: 0, end: 0 }, 0), 0)
  assert.equal(textIndexAt("hello world", rows[0] ?? { start: 0, end: 0 }, 4), 4)
  assert.equal(textIndexAt("hello world", rows[1] ?? { start: 6, end: 11 }, 3), 9)
})

test("multiline editing moves across rows with a sticky goal column", () => {
  const editing = createMultilineEditing()
  const text = "one\ntwo"
  const down = editing.edit({ value: text, cursor: 3, goal: -1 }, 80, key("down"))
  assert.deepEqual(down, { value: text, cursor: 7, goal: 3, reason: "cursor" })
  const up = editing.edit({ value: text, cursor: 7, goal: 3 }, 80, key("up"))
  assert.deepEqual(up, { value: text, cursor: 3, goal: 3, reason: "cursor" })
  assert.equal(editing.edit({ value: text, cursor: 0, goal: -1 }, 80, key("up")), null)
  assert.equal(editing.edit({ value: text, cursor: 7, goal: -1 }, 80, key("down")), null)
})

test("Up and Down land on the wrapped row they target, not the one after it", () => {
  const editing = createMultilineEditing()
  const text = "abcdefghijklmno"
  const up = editing.edit({ value: text, cursor: 15, goal: -1 }, 5, key("up"))
  assert.deepEqual(up, { value: text, cursor: 9, goal: 5, reason: "cursor" })
  const top = editing.edit({ value: text, cursor: 9, goal: 5 }, 5, key("up"))
  assert.deepEqual(top, { value: text, cursor: 4, goal: 5, reason: "cursor" })
  const down = editing.edit({ value: text, cursor: 4, goal: 5 }, 5, key("down"))
  assert.deepEqual(down, { value: text, cursor: 9, goal: 5, reason: "cursor" })
  const rows = wrapTextRows("hello world", 6)
  assert.equal(textIndexAt("hello world", rows[0] ?? { start: 0, end: 6 }, 6), 5)
  assert.equal(textIndexAt("hello world", rows[1] ?? { start: 6, end: 11 }, 9), 11)
  assert.equal(textIndexAt("one\ntwo", { start: 0, end: 3 }, 9), 3)
})

test("the arrows and Backspace and Delete cross a line break", () => {
  const editing = createMultilineEditing()
  const text = "one\ntwo"
  assert.equal(editing.edit({ value: text, cursor: 4, goal: -1 }, 80, key("left"))?.cursor, 3)
  assert.equal(editing.edit({ value: text, cursor: 3, goal: -1 }, 80, key("right"))?.cursor, 4)
  const joined = editing.edit({ value: text, cursor: 4, goal: -1 }, 80, key("backspace"))
  assert.equal(joined?.value, "onetwo")
  assert.equal(joined?.cursor, 3)
  const deleted = editing.edit({ value: text, cursor: 3, goal: -1 }, 80, key("delete"))
  assert.equal(deleted?.value, "onetwo")
  assert.equal(deleted?.cursor, 3)
})

test("Enter and a paste keep their line breaks", () => {
  const editing = createMultilineEditing()
  const entered = editing.edit({ value: "ab", cursor: 1, goal: -1 }, 80, key("enter"))
  assert.deepEqual(entered, {
    value: "a\nb",
    cursor: 2,
    goal: -1,
    reason: "input-change",
  })
  const pasted = editing.edit(
    { value: "", cursor: 0, goal: -1 },
    80,
    key("paste", { text: "a\r\nb\rc\td" }),
  )
  assert.equal(pasted?.value, "a\nb\nc  d")
})

test("atEdge says whether history may leave the field", () => {
  const editing = createMultilineEditing()
  assert.equal(editing.atEdge("one\ntwo", 0, 80, "up"), true)
  assert.equal(editing.atEdge("one\ntwo", 4, 80, "up"), false)
  assert.equal(editing.atEdge("one\ntwo", 4, 80, "down"), true)
  assert.equal(editing.atEdge("one\ntwo", 3, 80, "down"), false)
  const wrapped = "hello world"
  assert.equal(editing.atEdge(wrapped, 3, 6, "up"), true)
  assert.equal(editing.atEdge(wrapped, 7, 6, "up"), false)
})
