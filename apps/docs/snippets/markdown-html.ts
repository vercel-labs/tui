import assert from "node:assert/strict"
import { createMarkdown, createStyles } from "tui"

const markdown = createMarkdown(createStyles())

function text(source: string) {
  return markdown.lines(source, 40).map((line) => line.map((span) => span.text).join(""))
}

assert.deepEqual(text('<p align="center">Centered</p>'), ["Centered"])
assert.deepEqual(text("Hello <b>world</b>"), ["Hello world"])
assert.deepEqual(text("one<br>two"), ["one", "two"])
console.log(text("<div>\nfirst\nsecond\n</div>").join("\n"))
