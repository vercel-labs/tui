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
const targetOf = (lines: Line[], text: string) => styles.links[styleOf(lines, text)]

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

test("a link address keeps balanced parentheses and an angle address loses its brackets", () => {
  const one = markdown.lines("[Mercury](https://en.wikipedia.org/wiki/Mercury_(planet))", 80)
  assert.deepEqual(rows(one), ["Mercury (https://en.wikipedia.org/wiki/Mercury_(planet))"])
  assert.equal(targetOf(one, "Mercury"), "https://en.wikipedia.org/wiki/Mercury_(planet)")

  const two = markdown.lines("[a](https://x.dev/a(b(c)))", 80)
  assert.deepEqual(rows(two), ["a (https://x.dev/a(b(c)))"])
  assert.equal(targetOf(two, "a"), "https://x.dev/a(b(c))")

  const angled = markdown.lines("[a](<https://x.dev/a b>)", 80)
  assert.deepEqual(rows(angled), ["a (https://x.dev/a b)"])
  assert.equal(targetOf(angled, "a"), "https://x.dev/a b")

  const escaped = markdown.lines("[a](a\\)b) [c](a\\_d)", 80)
  assert.deepEqual(rows(escaped), ["a (a)b) c (a_d)"])
  assert.equal(targetOf(escaped, "a"), "a)b")
  assert.equal(targetOf(escaped, "c"), "a_d")
})

test("a link title in quotes or parentheses is dropped, not part of the address", () => {
  for (const title of ['"t"', "'t'", "(t)"]) {
    const lines = markdown.lines(`[a](https://x.dev ${title})`, 80)
    assert.deepEqual(rows(lines), ["a (https://x.dev)"], title)
    assert.equal(targetOf(lines, "a"), "https://x.dev", title)
  }
  // Parentheses inside a quoted title don't count toward the address's nesting.
  const quoted = markdown.lines('[a](https://x.dev "see (b") then (c) end)', 80)
  assert.deepEqual(rows(quoted), ["a (https://x.dev) then (c) end)"])
  assert.equal(targetOf(quoted, "a"), "https://x.dev")
  assert.deepEqual(render("[a](u 'x (') tail)"), ["a (u) tail)"])
  assert.deepEqual(render('[a](u "x )")'), ["a (u)"])
  const nested = markdown.lines('[a](https://x.dev/a(b) "t")', 80)
  assert.equal(targetOf(nested, "a"), "https://x.dev/a(b)")
  // A quote that never closes is not a title.
  const open = markdown.lines('[a](x "abc)', 80)
  assert.deepEqual(rows(open), ['a (x "abc)'])
})

test("an unmatched bracket still ends the address at the first close, as before", () => {
  assert.deepEqual(render("[a](x))"), ["a (x))"])
  assert.deepEqual(render("([a](https://x.dev))"), ["(a (https://x.dev))"])
  const unbalanced = markdown.lines("[a](https://x.dev/a(b) tail", 80)
  assert.deepEqual(rows(unbalanced), ["a (https://x.dev/a(b) tail"])
})

test("a link or image with no text shows its address", () => {
  const link = markdown.lines("[](https://x.dev)", 80)
  assert.deepEqual(rows(link), ["https://x.dev"])
  assert.equal(targetOf(link, "https://x.dev"), "https://x.dev")
  const image = markdown.lines("![](https://x.dev/logo.png)", 80)
  assert.deepEqual(rows(image), ["https://x.dev/logo.png"])
  assert.equal(targetOf(image, "https://x.dev/logo.png"), "https://x.dev/logo.png")
  // A fragment is shown as text, with no target.
  assert.deepEqual(render("[](#x)"), ["#x"])
})

test("an image links its alt text to the address", () => {
  const image = markdown.lines("![the logo](https://x.dev/logo.png)", 80)
  assert.deepEqual(rows(image), ["the logo (https://x.dev/logo.png)"])
  assert.equal(targetOf(image, "the logo"), "https://x.dev/logo.png")
  assert.equal(styleOf(image, " (https://x.dev/logo.png)"), styles.style({ dim: true }))
  // Without a link, a `!` is text.
  assert.deepEqual(render("\\![the logo](https://x.dev/logo.png)"), [
    "!the logo (https://x.dev/logo.png)",
  ])
  assert.deepEqual(render("![c] and ! b"), ["![c] and ! b"])
  assert.deepEqual(render("![c]"), ["![c]"])
})

test("unclosed brackets do not rescan for a label close", () => {
  const fresh = createMarkdown(styles)
  const original = String.prototype.indexOf
  let searches = 0
  // oxlint-disable-next-line no-extend-native -- counting label searches during this one layout, restored below
  String.prototype.indexOf = function (needle, at) {
    if (needle === "]") {
      searches++
    }
    return original.call(this, needle, at)
  }
  let lines: Line[] = []
  try {
    lines = fresh.lines("[".repeat(2000), 80)
  } finally {
    // oxlint-disable-next-line no-extend-native -- restoring the original search
    String.prototype.indexOf = original
  }
  assert.ok(searches <= 2, `${searches} label searches for 2000 unclosed brackets`)
  assert.equal(rows(lines).join(""), "[".repeat(2000))
})

test("a failed link address is not rescanned for every bracket before it", () => {
  const fresh = createMarkdown(styles)
  const original = String.prototype.indexOf
  let searches = 0
  // oxlint-disable-next-line no-extend-native -- counting address searches during this one layout, restored below
  String.prototype.indexOf = function (needle, at) {
    if (needle === ")") {
      searches++
    }
    return original.call(this, needle, at)
  }
  let lines: Line[] = []
  try {
    lines = fresh.lines(") " + "[".repeat(200) + "](" + "a".repeat(2000), 80)
  } finally {
    // oxlint-disable-next-line no-extend-native -- restoring the original search
    String.prototype.indexOf = original
  }
  assert.ok(searches <= 2, `${searches} address searches for 200 brackets sharing one address`)
  assert.ok(rows(lines).join("").includes("aaaa"))
})

test("angled addresses fall back when text or a stray `>` follows", () => {
  assert.deepEqual(render("[a](<b> c)"), ["a (<b> c)"])
  assert.deepEqual(render("[a](<b) >"), ["a (<b) >"])
  const titled = markdown.lines('[a](<https://x.dev/a b> "t")', 80)
  assert.deepEqual(rows(titled), ["a (https://x.dev/a b)"])
  assert.equal(targetOf(titled, "a"), "https://x.dev/a b")
})

test("parentheses inside an angle address are part of it", () => {
  const closed = markdown.lines("[a](<a)b>)", 80)
  assert.deepEqual(rows(closed), ["a (a)b)"])
  assert.equal(targetOf(closed, "a"), "a)b")
  const titled = markdown.lines('[a](<a)b> "t")', 80)
  assert.equal(targetOf(titled, "a"), "a)b")
  // The `)` before the `>` doesn't end the link either.
  assert.equal(targetOf(markdown.lines("[a](<b) >)", 80), "a"), "b)")
})

test("many short angle links without a close are scanned once", () => {
  const source = "[a](<x)".repeat(50_000) + "y".repeat(2_000_000)
  const start = performance.now()
  markdown.lines(source, 80)
  const took = performance.now() - start
  assert.ok(took < 2000, `took ${Math.round(took)}ms`)
})

test("hostile link openers are scanned once", () => {
  const openers = [
    "[a](" + "(".repeat(20_000),
    "[a](".repeat(5_000),
    "[](<a ".repeat(5_000),
    "[](<a ".repeat(50_000),
    "![a](".repeat(5_000),
    '[a](x "('.repeat(5_000),
    "[a](x '" + "(".repeat(20_000),
  ]
  for (const source of openers) {
    const start = performance.now()
    markdown.lines(source, 80)
    const took = performance.now() - start
    assert.ok(took < 2000, `${JSON.stringify(source.slice(0, 8))} took ${Math.round(took)}ms`)
  }
})

test("emphasis closes at the markers it always did", () => {
  const cases: [string, string[]][] = [
    ["*a", ["*a"]],
    ["a * b", ["a * b"]],
    ["*a* *b*", ["a b"]],
    ["**a*", ["**a*"]],
    ["*a**", ["a*"]],
    ["***a***", ["a"]],
    ["******", ["─".repeat(80)]],
    ["*******", ["─".repeat(80)]],
    ["*a *b *c*", ["a *b *c"]],
    ["_a_b", ["_a_b"]],
    ["snake_case_name", ["snake_case_name"]],
    ["*_a_*", ["a"]],
    ["*a **b** c*", ["a *b** c*"]],
    ["~~a", ["~~a"]],
    ["~a~", ["~a~"]],
    ["*a\\*b*", ["a\\b*"]],
    ["*a`b`*", ["ab"]],
    ["**a _b_ c**", ["a b c"]],
    ["x *a *b *c", ["x *a *b *c"]],
    ["*日本* and **😀**", ["日本 and 😀"]],
    ["*a\nb*", ["a b"]],
    ["* *a* *", ["• a *"]],
    ["a ** b ** c", ["a ** b ** c"]],
    ["__a_ _b__", ["a_ _b"]],
    ["*a ** b*", ["a * b*"]],
    ["***a** b*", ["***a** b*"]],
    ["*a* _b_ ~~c~~", ["a b c"]],
  ]
  for (const [source, expected] of cases) {
    assert.deepEqual(render(source, 80), expected, JSON.stringify(source))
  }
})

test("an opener that cannot close does not rescan the text after it", () => {
  const shapes = [
    // 48 KB of openers, none of which a closer follows.
    "*a ".repeat(16_000),
    "_a ".repeat(16_000),
    "**a ".repeat(12_000),
    // Every opener scans to the same distant closer.
    "*a ".repeat(16_000) + "b*",
  ]
  for (const source of shapes) {
    const start = performance.now()
    markdown.lines(source, 80)
    const took = performance.now() - start
    assert.ok(took < 1000, `${JSON.stringify(source.slice(0, 4))} took ${Math.round(took)}ms`)
  }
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
