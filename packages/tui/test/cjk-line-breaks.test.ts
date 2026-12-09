import assert from "node:assert/strict"
import { test } from "node:test"
import { createMarkdown, createStyles, createTestApp, Textarea, wrap } from "../src/index.ts"

const SENTENCE = "讨论 Costco 估值：分析师和 PM 这次不再追问估值问题，而是更关注基本面分析。"
const LINES = [
  "讨论 Costco 估值：分",
  "析师和 PM 这次不再追",
  "问估值问题，而是更关",
  "注基本面分析。",
]

test("wrap breaks a run of Chinese text beside its characters", () => {
  assert.deepEqual(wrap(SENTENCE, 20), LINES)
  assert.deepEqual(wrap("こんにちは、世界", 8), ["こんにち", "は、世界"])
})

test("markdown breaks a paragraph beside Chinese characters", () => {
  const markdown = createMarkdown(createStyles())
  const lines = markdown.lines(SENTENCE, 20).map((line) => line.map((span) => span.text).join(""))
  assert.deepEqual(lines, LINES)
})

test("a textarea wraps its rows beside Chinese characters", () => {
  let rows = 0
  const app = createTestApp({
    columns: 20,
    rows: 4,
    view: (frame) =>
      Textarea.Root(frame, { id: "message", value: SENTENCE }, (root) => {
        rows = root.api.rows(20)
        Textarea.Field(root, frame.rect)
      }),
  })
  assert.deepEqual(app.screen(), LINES)
  assert.equal(rows, 4)
})

test("closing punctuation does not start a row and an opening bracket does not end one", () => {
  assert.deepEqual(wrap("一二三四，五六七", 8), ["一二三", "四，五六", "七"])
  assert.deepEqual(wrap("一二三（四五", 8), ["一二三", "（四五"])
})

test("Latin and Korean words stay whole", () => {
  assert.deepEqual(wrap("hello world", 8), ["hello", "world"])
  assert.deepEqual(wrap("가나다 라마바사", 10), ["가나다", "라마바사"])
})

test("halfwidth kana small forms, voiced marks and prolonged marks do not start a row", () => {
  assert.deepEqual(wrap("ab ｶﾞ", 4), ["ab", "ｶﾞ"])
  assert.deepEqual(wrap("ab ｱｰ", 4), ["ab", "ｱｰ"])
  assert.deepEqual(wrap("ab ｱｯ", 4), ["ab", "ｱｯ"])
})

test("no-break spaces and word joiners keep their text together", () => {
  assert.deepEqual(wrap("讨论 估值", 6), ["讨", "论 估", "值"])
  assert.deepEqual(wrap("a 讨⁠论", 4), ["a", "讨⁠论"])
})

test("ASCII closing punctuation does not start a row beside Chinese text", () => {
  assert.deepEqual(wrap("a 讨)", 4), ["a", "讨)"])
  assert.deepEqual(wrap("a 讨,", 4), ["a", "讨,"])
  assert.deepEqual(wrap("a 讨.", 4), ["a", "讨."])
  assert.deepEqual(wrap("a (讨", 4), ["a", "(讨"])
})
