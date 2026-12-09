import assert from "node:assert/strict"
import { test } from "node:test"
import { fuzzyMatch } from "../src/cli/fuzzy.ts"

test("an empty query matches with no positions; a missing character does not match", () => {
  assert.deepEqual(fuzzyMatch("Agent chat", ""), { score: 0, positions: [] })
  assert.equal(fuzzyMatch("Globe", "xyz"), null)
  assert.equal(fuzzyMatch("Globe", "globeo"), null, "a query longer than the text")
})

test("a match is a case-insensitive subsequence, at the indexes it takes", () => {
  assert.deepEqual(fuzzyMatch("Globe", "gLo")?.positions, [0, 1, 2])
  assert.deepEqual(fuzzyMatch("Agent chat", "AGCH")?.positions, [0, 1, 6, 7])
  assert.deepEqual(fuzzyMatch("a cat chat", "chat")?.positions, [6, 7, 8, 9])
})

test("word starts and consecutive characters score higher", () => {
  const start = fuzzyMatch("Shader", "sha")
  const spread = fuzzyMatch("Smooth and aligned", "sha")
  assert.ok(start && spread && start.score > spread.score, "the first word matches best")

  const word = fuzzyMatch("x chat", "chat")
  const inside = fuzzyMatch("xchat", "chat")
  assert.ok(word && inside && word.score > inside.score, "a word start scores higher")

  const together = fuzzyMatch("xx ab", "ab")
  const apart = fuzzyMatch("xx axb", "ab")
  assert.ok(
    together && apart && together.score > apart.score,
    "consecutive characters score higher",
  )
})
