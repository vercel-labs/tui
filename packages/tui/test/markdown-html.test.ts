import assert from "node:assert/strict"
import { test } from "node:test"
import { createMarkdown, createStyles } from "../src/index.ts"

function laid(source: string, columns = 40) {
  const markdown = createMarkdown(createStyles())
  return markdown.lines(source, columns).map((line) => line.map((span) => span.text).join(""))
}

test("an HTML block shows its text without the tags", () => {
  assert.deepEqual(laid('<p align="center">Centered</p>'), ["Centered"])
  assert.deepEqual(laid("<div>\nline one\nline two\n</div>"), ["line one line two"])
  assert.deepEqual(laid("<section><h2>Title</h2><p>Body</p></section>"), ["TitleBody"])
})

test("inline HTML drops its tags and keeps the text around it", () => {
  assert.deepEqual(laid("Hello <b>world</b>"), ["Hello world"])
  assert.deepEqual(laid('A <a href="https://example.com">link</a> here'), ["A link here"])
  assert.deepEqual(laid("a<span>b</span>c"), ["abc"])
})

test("a <br> starts a new line", () => {
  assert.deepEqual(laid("one<br>two"), ["one", "two"])
  assert.deepEqual(laid("one<br/>two<br />three"), ["one", "two", "three"])
  assert.deepEqual(laid("one <br> two"), ["one", "two"])
})

test("an HTML block that holds no text takes no rows", () => {
  assert.deepEqual(laid("<!-- a note -->"), [])
  assert.deepEqual(laid("<hr>"), [])
})

test("a complete tag on its own line does not interrupt a paragraph", () => {
  assert.deepEqual(laid("text\n<span>\nmore"), ["text <span> more"])
  assert.deepEqual(laid("text\n<div>x</div>"), ["text", "", "x"])
})

test("quoted angle brackets stay inside the tag and literal comparisons stay visible", () => {
  assert.deepEqual(laid('<a title="a>b">link</a>'), ["link"])
  assert.deepEqual(laid("<div>a < b > c</div>"), ["a < b > c"])
  assert.deepEqual(laid("x < y > z"), ["x < y > z"])
})

test("an HTML block keeps its Markdown characters literally", () => {
  assert.deepEqual(laid("<div>Use *this* and [a](https://x)</div>"), [
    "Use *this* and [a](https://x)",
  ])
})

test("adversarial tags and huge HTML blocks parse in linear time", () => {
  const markdown = createMarkdown(createStyles())
  const tagStart = performance.now()
  markdown.lines(`<custom ${" ".repeat(50_000)}x`, 40)
  const tag = performance.now() - tagStart
  assert.ok(tag < 2000, `malformed tag took ${Math.round(tag)}ms`)

  const blockStart = performance.now()
  markdown.lines(`<pre>\n${"\n".repeat(100_000)}</pre>`, 40)
  const block = performance.now() - blockStart
  assert.ok(block < 2000, `100k-line block took ${Math.round(block)}ms`)
})

test("an unpaired tag is a literal comparison", () => {
  assert.deepEqual(laid("a<b>c"), ["a<b>c"])
  assert.deepEqual(laid("x<y>z"), ["x<y>z"])
  assert.deepEqual(laid("a <b> c"), ["a <b> c"])
  assert.deepEqual(laid("<div>a<b>c</div>"), ["a<b>c"])
  assert.deepEqual(laid("<b>bold</b>"), ["bold"])
})

test("an autolink keeps an apostrophe in its URL", () => {
  assert.deepEqual(laid("<https://example.com/it's>"), ["https://example.com/it's"])
})

test("whitespace around an attribute's equals still starts an HTML block", () => {
  assert.deepEqual(laid('<my-tag class = "x" data-y = "1">\n*text*\n</my-tag>'), ["*text*"])
})

test("a long run of < is scanned once in a paragraph and an HTML block", () => {
  const markdown = createMarkdown(createStyles())
  const run = `a${"<".repeat(64_000)}b`
  const paragraph = performance.now()
  markdown.lines(run, 80)
  const paragraphMs = performance.now() - paragraph
  assert.ok(paragraphMs < 2500, `paragraph took ${Math.round(paragraphMs)}ms`)
  const block = performance.now()
  markdown.lines(`<pre>\n${run}\n</pre>`, 80)
  const blockMs = performance.now() - block
  assert.ok(blockMs < 2500, `HTML block took ${Math.round(blockMs)}ms`)
})

test("unmatched quotes and tag prefixes are scanned once in paragraphs and blocks", () => {
  const markdown = createMarkdown(createStyles())
  const shapes = [
    `a${"<a".repeat(32_000)}">b`,
    "<!".repeat(32_000),
    "</a".repeat(32_000),
    // Matched quote pairs then one unmatched quote: every `<` used to walk them all again.
    `${"<a".repeat(24_000)}${'""'.repeat(24_000)}">`,
  ]
  for (const shape of shapes) {
    const paragraph = performance.now()
    markdown.lines(shape, 80)
    const paragraphMs = performance.now() - paragraph
    assert.ok(paragraphMs < 2500, `paragraph took ${Math.round(paragraphMs)}ms`)
    const block = performance.now()
    markdown.lines(`<pre>\n${shape}\n</pre>`, 80)
    const blockMs = performance.now() - block
    assert.ok(blockMs < 2500, `HTML block took ${Math.round(blockMs)}ms`)
  }
})

test("an unmatched quote only blocks its own fragment", () => {
  assert.deepEqual(laid('<a " <b>bold</b> <https://x>'), ['<a " bold https://x'])
})

test("quoted-only closes, unterminated comments and later tags stay linear at 2k to 64k", () => {
  const markdown = createMarkdown(createStyles())
  const shapes = [
    (n: number) => `${"<a".repeat(n)}${'">"'.repeat(n)}`,
    (n: number) => `a${"<!--".repeat(n)}`,
    (n: number) => '<a " <b>x</b> <https://x> '.repeat(n),
  ]
  for (const shape of shapes) {
    for (const size of [2_000, 8_000, 32_000, 64_000]) {
      const source = shape(size)
      const paragraph = performance.now()
      markdown.lines(source, 80)
      const paragraphMs = performance.now() - paragraph
      assert.ok(paragraphMs < 2500, `paragraph ${size} took ${Math.round(paragraphMs)}ms`)
      const block = performance.now()
      markdown.lines(`<pre>\n${source}\n</pre>`, 80)
      const blockMs = performance.now() - block
      assert.ok(blockMs < 2500, `HTML block ${size} took ${Math.round(blockMs)}ms`)
    }
  }
})
