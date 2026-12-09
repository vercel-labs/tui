import assert from "node:assert/strict"
import { test } from "node:test"
import { createMarkdown, createStyles, type Line, widthOf } from "../src/index.ts"

const styles = createStyles()
const rows = (lines: Line[]) => lines.map((line) => line.map((span) => span.text).join(""))

function bars(line: string) {
  const out: number[] = []
  let column = 0
  for (const char of line) {
    if (char === "│") {
      out.push(column)
    }
    column += widthOf(char)
  }
  return out
}

const example = `| Fix | Status |
|---|---|
| Closure adapter and record keys | waiting on a re-check |
| Typed input | done |`

test("a table is boxed by default, with a rule between body rows and wrapped cells", () => {
  const lines = rows(createMarkdown(styles).lines(example, 40))
  assert.deepEqual(lines, [
    "┌──────────────────┬───────────────────┐",
    "│ Fix              │ Status            │",
    "├──────────────────┼───────────────────┤",
    "│ Closure adapter  │ waiting on a      │",
    "│ and record keys  │ re-check          │",
    "├──────────────────┼───────────────────┤",
    "│ Typed input      │ done              │",
    "└──────────────────┴───────────────────┘",
  ])
  assert.ok(
    lines.every((line) => line.length <= 40),
    "the box fits the width",
  )
})

test("the open table style keeps the header rule and no border", () => {
  const open = createMarkdown(styles, undefined, { tables: { border: "open" } })
  assert.deepEqual(rows(open.lines(example, 40)), [
    "Fix                │ Status",
    "───────────────────┼────────────────────",
    "Closure adapter    │ waiting on a",
    "and record keys    │ re-check",
    "Typed input        │ done",
  ])
})

test("a boxed table still breaks inside a word wider than its column", () => {
  const lines = rows(createMarkdown(styles).lines("| a | b |\n|---|---|\n| x | abcdefghij |", 12))
  assert.deepEqual(lines, [
    "┌───┬──────┐",
    "│ a │ b    │",
    "├───┼──────┤",
    "│ x │ abcd │",
    "│   │ efgh │",
    "│   │ ij   │",
    "└───┴──────┘",
  ])
  assert.ok(lines.every((line) => line.length <= 12))
})

test("a narrow boxed table keeps wide characters aligned", () => {
  const source = "| 中 | 文 | 字 |\n|---|---|---|\n| 甲 | 乙 | 丙 |"
  // Nine columns cannot hold three two-column characters and the border (the minimum is ten),
  // so the table is as narrow as it can be; every row still has the same width and borders.
  const lines = rows(createMarkdown(styles).lines(source, 9))
  assert.equal(widthOf(lines[0] ?? ""), 10)
  assert.ok(
    lines.every((line) => widthOf(line) === 10),
    `every row has the table's width\n${lines.join("\n")}`,
  )
  const expected = bars(lines[1] ?? "")
  for (const row of lines.filter((line) => line.startsWith("│"))) {
    assert.deepEqual(bars(row), expected, `borders line up\n${lines.join("\n")}`)
  }

  const wide = rows(createMarkdown(styles).lines(source, 10))
  assert.ok(
    wide.every((line) => widthOf(line) === 10),
    wide.join("\n"),
  )
})

test("a table with 200k columns fits its width in linear time", () => {
  const markdown = createMarkdown(styles)
  const wide = `|${"aa|".repeat(200_000)}\n|${"---|".repeat(200_000)}\n`
  const wideStart = performance.now()
  markdown.lines(wide, 40)
  const wideMs = performance.now() - wideStart
  assert.ok(wideMs < 3000, `200k two-cell columns took ${Math.round(wideMs)}ms`)

  const headers = Array.from({ length: 200_000 }, (_, index) => `h${index}`).join("|")
  const varied = `|${headers}|\n|${"---|".repeat(200_000)}\n`
  const variedStart = performance.now()
  markdown.lines(varied, 40)
  const variedMs = performance.now() - variedStart
  assert.ok(variedMs < 3000, `200k varied headers took ${Math.round(variedMs)}ms`)
})
