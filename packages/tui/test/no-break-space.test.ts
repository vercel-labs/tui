import assert from "node:assert/strict"
import { test } from "node:test"
import {
  createMarkdown,
  createStyles,
  createTestApp,
  type Frame,
  Textarea,
  wrap,
} from "../src/index.ts"

function laid(source: string, columns: number) {
  const markdown = createMarkdown(createStyles())
  return markdown.lines(source, columns).map((line) => line.map((span) => span.text).join(""))
}

test("markdown keeps a no-break space inside its word", () => {
  assert.deepEqual(laid("Image 1", 8), ["Image 1"])
  assert.deepEqual(laid("Image 1", 8), ["Image 1"])
  assert.deepEqual(laid("Image⁠1", 8), ["Image⁠1"])
})

test("markdown still breaks at the next real space", () => {
  assert.deepEqual(laid("Image 1 two", 10), ["Image 1", "two"])
})

test("wrap keeps a no-break space in its word", () => {
  assert.deepEqual(wrap("Image 1", 8), ["Image 1"])
  assert.deepEqual(wrap("Image 1", 8), ["Image 1"])
  assert.deepEqual(wrap("Image⁠1", 8), ["Image⁠1"])
  assert.deepEqual(wrap("Image\u00a0", 8), ["Image\u00a0"])
  assert.deepEqual(wrap("Image\u202f", 8), ["Image\u202f"])
  assert.deepEqual(wrap("Image\u00a0 two", 9), ["Image\u00a0", "two"])
  assert.deepEqual(wrap("a   b", 3), ["a", "b"])
})

test("wrap keeps a trailing no-break space", () => {
  assert.deepEqual(wrap("ab\u00a0", 4), ["ab\u00a0"])
  assert.deepEqual(wrap("ab\u202f", 4), ["ab\u202f"])
  assert.deepEqual(wrap("Hello\u00a0", 6), ["Hello\u00a0"])
})

test("wrap drops the ASCII spaces at the end of a line", () => {
  assert.deepEqual(wrap("ab   cd", 3), ["ab", " cd"])
  assert.deepEqual(wrap("a   b", 2), ["a", " b"])
})

test("textarea keeps a no-break space in its word", () => {
  const app = createTestApp({
    columns: 8,
    rows: 2,
    view: (frame: Frame) =>
      Textarea.Root(frame, { defaultValue: "Image 1" }, (root) => Textarea.Field(root, frame.rect)),
  })
  assert.equal(app.screen()[0], "Image 1")
  assert.equal(app.screen()[1] ?? "", "")
})

test("textarea breaks at a tab", () => {
  const app = createTestApp({
    columns: 8,
    rows: 2,
    view: (frame: Frame) =>
      Textarea.Root(frame, { defaultValue: "abcd\tefgh" }, (root) =>
        Textarea.Field(root, frame.rect),
      ),
  })
  assert.deepEqual(app.screen(), ["abcd", "efgh"])
})
