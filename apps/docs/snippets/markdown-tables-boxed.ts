import assert from "node:assert/strict"
import { createMarkdown, createStyles, type Line } from "tui"

const source = `| Fix | Status |
|---|---|
| Closure adapter and record keys | waiting on a re-check |
| Typed input | done |`
const text = (lines: Line[]) => lines.map((line) => line.map((span) => span.text).join(""))
const styles = createStyles()

const boxed = text(createMarkdown(styles).lines(source, 40))
assert.equal(boxed[0], "┌──────────────────┬───────────────────┐")
assert.equal(boxed[4], "│ and record keys  │ re-check          │")

const open = createMarkdown(styles, undefined, { tables: { border: "open" } })
assert.equal(text(open.lines(source, 40))[0], "Fix                │ Status")
console.log(boxed.join("\n"))
