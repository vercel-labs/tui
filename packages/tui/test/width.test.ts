import assert from "node:assert/strict"
import { test } from "node:test"
import { codePointWidth, isPictographic, unicodeVersion } from "../src/index.ts"
import { isRegionalIndicator } from "../src/text/width.ts"

test("a code point is narrow, wide or zero columns", () => {
  assert.equal(codePointWidth(0x41), 1, "a")
  assert.equal(codePointWidth(0x6f22), 2, "漢")
  assert.equal(codePointWidth(0x1f600), 2, "an astral emoji")
  assert.equal(codePointWidth(0x200b), 0, "a zero width space")
  assert.equal(codePointWidth(0x0301), 0, "a combining acute accent")
  assert.equal(codePointWidth(0x1b), 1, "a control character is drawn as one symbol")
})

test("ambiguous code points take the width asked for, one by default", () => {
  assert.equal(codePointWidth(0x00b1), 1, "± is ambiguous")
  assert.equal(codePointWidth(0x00b1, 2), 2)
  assert.equal(codePointWidth(0x6f22, 2), 2, "a wide character stays wide")
})

test("pictographic and regional indicator checks", () => {
  assert.ok(isPictographic(0x2764), "a heart is pictographic")
  assert.ok(isPictographic(0x1f600), "a grinning face is pictographic")
  assert.ok(!isPictographic(0x41), "a letter is not")
  assert.ok(isRegionalIndicator(0x1f1ef))
  assert.ok(isRegionalIndicator(0x1f1f5))
  assert.ok(!isRegionalIndicator(0x41))
  assert.ok(!isRegionalIndicator(0x1f600))
})

test("the width tables say which Unicode version they were built from", () => {
  assert.match(unicodeVersion, /^\d+\.\d+\.\d+$/)
})
