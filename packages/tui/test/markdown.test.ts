import assert from "node:assert/strict"
import { test } from "node:test"
import {
  createMarkdown,
  createStyles,
  createTestApp,
  drawLines,
  type Line,
  ScrollArea,
} from "../src/index.ts"

const styles = createStyles()
const markdown = createMarkdown(styles)
const rows = (lines: Line[]) => lines.map((line) => line.map((span) => span.text).join(""))
const render = (source: string, columns = 40) => rows(markdown.lines(source, columns))
const styleOf = (lines: Line[], text: string) =>
  lines.flat().find((span) => span.text === text)?.style ?? -1

test("paragraphs wrap and join their lines; blocks are a row apart", () => {
  assert.deepEqual(render("One two three four five six\nseven.\n\nNext  \nline", 12), [
    "One two",
    "three four",
    "five six",
    "seven.",
    "",
    "Next",
    "line",
  ])
  assert.deepEqual(render("# Title\nText\n\n---"), ["Title", "", "Text", "", "─".repeat(40)])
})

test("inline code, strong, emphasis, strikethrough, links, and escapes", () => {
  const lines = markdown.lines(
    "Run `pnpm test` **now**, _please_, ~~not~~ [docs](https://example.com) \\*a\\* snake_case_name",
    80,
  )
  assert.deepEqual(rows(lines), [
    "Run pnpm test now, please, not docs (https://example.com) *a* snake_case_name",
  ])
  assert.equal(styleOf(lines, "pnpm test"), styles.style({ fg: 3 }))
  assert.equal(styleOf(lines, "now"), styles.style({ bold: true }))
  assert.equal(styleOf(lines, "please"), styles.style({ italic: true }))
  assert.equal(styleOf(lines, "not"), styles.style({ strikethrough: true }))
  // A link's text links to it, where the terminal can.
  assert.equal(
    styleOf(lines, "docs"),
    styles.style({ underline: true, fg: 4, link: "https://example.com" }),
  )
  assert.equal(styles.links[styleOf(lines, "docs")], "https://example.com")
  assert.equal(styleOf(lines, " (https://example.com)"), styles.style({ dim: true }))
  assert.deepEqual(render("a * b and `open"), ["a * b and `open"])
})

test("a link's address keeps its balanced parentheses and drops its title", () => {
  const wiki = "https://en.wikipedia.org/wiki/Mercury_(planet)"
  const lines = markdown.lines(`See [Mercury](${wiki}) now.`, 80)
  assert.deepEqual(rows(lines), [`See Mercury (${wiki}) now.`])
  assert.equal(styles.links[styleOf(lines, "Mercury")], wiki)
  assert.deepEqual(render("[a](https://x.dev/f((g))) b", 80), ["a (https://x.dev/f((g))) b"])
  assert.deepEqual(render("[a](<https://x.dev/a b>) c", 80), ["a (https://x.dev/a b) c"])
  assert.deepEqual(
    render(`[a](https://x.dev "t") [b](https://y.dev 't') [c](https://z.dev (t))`, 80),
    ["a (https://x.dev) b (https://y.dev) c (https://z.dev)"],
  )
  // What doesn't balance still ends at the first `)`, as before.
  assert.deepEqual(render("[a](https://x.dev/(b) c", 80), ["a (https://x.dev/(b) c"])
  assert.deepEqual(render("(see [a](https://x.dev))", 80), ["(see a (https://x.dev))"])
})

test("parentheses inside a quoted link title don't count", () => {
  const lines = markdown.lines(`[a](https://x.dev "see (b") then (c) end)`, 80)
  assert.deepEqual(rows(lines), ["a (https://x.dev) then (c) end)"])
  assert.equal(styles.links[styleOf(lines, "a")], "https://x.dev")
  assert.deepEqual(render(`[a](https://x.dev 'x (') tail)`, 80), ["a (https://x.dev) tail)"])
  assert.deepEqual(render(`[a](https://x.dev "x )") tail`, 80), ["a (https://x.dev) tail"])
  assert.deepEqual(render(`[a](https://x.dev/f(g) "t (") z)`, 80), ["a (https://x.dev/f(g)) z)"])
  // A quote that never closes is not a title, so the address ends at the first `)`, as before.
  assert.deepEqual(render(`[a](https://x.dev "(b) c`, 80), [`a (https://x.dev "(b) c`])
})

test("an angled address needs a closing bracket inside its own link", () => {
  assert.deepEqual(render("[a](<b>c)", 80), ["a (<b>c)"])
  assert.deepEqual(render("[a](<a>b>)", 80), ["a (<a>b>)"])
  assert.deepEqual(render("[a](<b>)", 80), ["a (b)"])
  assert.deepEqual(render(`[a](<b> "t")`, 80), ["a (b)"])
  assert.deepEqual(render("[a](<b) and 5 > 3 then)", 80), ["a (<b) and 5 > 3 then)"])
})

test("a backslash escape in an address is removed", () => {
  assert.deepEqual(render("[a](a\\)b)", 80), ["a (a)b)"])
  assert.deepEqual(render("[a](a\\_b\\x)", 80), ["a (a_b\\x)"])
})

test("an image shows its alt text and address, and a bare `!` stays", () => {
  const lines = markdown.lines("Logo: ![the logo](https://x.dev/logo.png) done", 80)
  assert.deepEqual(rows(lines), ["Logo: the logo (https://x.dev/logo.png) done"])
  assert.equal(styles.links[styleOf(lines, "the logo")], "https://x.dev/logo.png")
  assert.deepEqual(render("![](https://x.dev/a.png)", 80), ["https://x.dev/a.png"])
  assert.deepEqual(render("Wow! [a](https://x.dev) \\![b](https://y.dev) ![c]", 80), [
    "Wow! a (https://x.dev) !b (https://y.dev) ![c]",
  ])
})

test("hostile link openers lay out in time", () => {
  const started = performance.now()
  render(`[a](${"(".repeat(20_000)}`, 80)
  render("[a](".repeat(5_000), 80)
  render("[](<a ".repeat(5_000), 80)
  render('[a](x "('.repeat(5_000), 80)
  render(`[a](x '${"(".repeat(20_000)}`, 80)
  render(`![${"![a](".repeat(5_000)}`, 80)
  assert.ok(performance.now() - started < 2_000)
})

test("lists nest and hang their lines; tasks show their state; quotes have a bar", () => {
  assert.deepEqual(
    render(
      "- one that wraps here\n  - inner\n- two\n\n1. first\n2. [x] done\n\n> quoted\n> text",
      14,
    ),
    [
      "• one that",
      "  wraps here",
      "  ◦ inner",
      "• two",
      "",
      "1. first",
      "☑ done",
      "",
      "│ quoted text",
    ],
  )
})

test("code blocks keep their spaces and break anywhere; tables fit their width", () => {
  assert.deepEqual(render("```ts\nif (a) {\n    b()\n}\n```", 12), [
    "  if (a) {",
    "      b()",
    "  }",
  ])
  assert.deepEqual(render("| A | B |\n|---|:-:|\n| x | a long cell |", 14), [
    "┌───┬────────┐",
    "│ A │ B      │",
    "├───┼────────┤",
    "│ x │ a long │",
    "│   │ cell   │",
    "└───┴────────┘",
  ])
  const open = createMarkdown(styles, undefined, { tables: { border: "open" } })
  assert.deepEqual(rows(open.lines("| A | B |\n|---|:-:|\n| x | a long cell |", 14)), [
    "A │ B",
    "──┼───────────",
    "x │ a long",
    "  │ cell",
  ])
})

test("a table too large for a spread lays out without a RangeError", () => {
  const manyRows = `| a | b |\n|---|---|\n${"| x | y |\n".repeat(150_000)}`
  assert.doesNotThrow(() => markdown.lines(manyRows, 40), "150,000 rows")
  const manyCells = `|${"a|".repeat(200_000)}\n|---|\n`
  assert.doesNotThrow(() => markdown.lines(manyCells, 40), "200,000 cells in a row")
})

test("deeply nested quotes and lists lay their words out instead of overflowing", () => {
  for (const marker of ["> ", "- "]) {
    const lines = markdown.lines(marker.repeat(5000) + "hello", 80)
    assert.ok(rows(lines).join(" ").includes("hello"), JSON.stringify(marker))
  }
})

test("a source is laid out once for each width", () => {
  const source = "Some **text**"
  assert.equal(markdown.lines(source, 30), markdown.lines(source, 30))
  assert.notEqual(markdown.lines(source, 30), markdown.lines(source, 31))
})

test("a following scroll area keeps the end in view until it's scrolled up", () => {
  const state = { lines: ["1", "2", "3"] }
  const app = createTestApp({
    columns: 10,
    rows: 2,
    view: (frame) =>
      ScrollArea.Root(frame, { id: "log", total: state.lines.length, stickToEnd: true }, (root) =>
        ScrollArea.Viewport(root, frame.rect, (viewport) =>
          drawLines(
            frame,
            viewport.rect,
            state.lines.map((line) => [{ text: line, style: 0 }]),
            viewport.api.offset(),
          ),
        ),
      ),
  })
  assert.deepEqual(
    app.screen().map((line) => line[0]),
    ["2", "3"],
  )
  state.lines.push("4")
  app.frame.redraw()
  assert.deepEqual(
    app.screen().map((line) => line[0]),
    ["3", "4"],
    "it follows",
  )
  app.press("up")
  state.lines.push("5")
  app.frame.redraw()
  assert.deepEqual(
    app.screen().map((line) => line[0]),
    ["2", "3"],
    "scrolled up, it stays",
  )
  app.press("end")
  state.lines.push("6")
  app.frame.redraw()
  assert.deepEqual(
    app.screen().map((line) => line[0]),
    ["5", "6"],
    "back at the end, it follows",
  )
})
