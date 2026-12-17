import assert from "node:assert/strict"
import { test } from "node:test"
import {
  clear,
  type Color,
  createCells,
  createStyles,
  drawBox,
  fill,
  rowText,
  setCell,
  setCluster,
  write,
} from "../src/index.ts"
import { packedColor } from "../src/cells/style.ts"

test("writes clip to the edge, and a wide character never splits", () => {
  const cells = createCells(5, 1)
  assert.equal(write(cells, 0, 0, "ab漢字"), 5, "after the space that took the cut-off half")
  assert.equal(rowText(cells, 0), "ab漢 ")
  write(cells, 4, 0, "漢")
  assert.equal(rowText(cells, 0), "ab漢 ", "the last column can't hold half of it")
})

test("overwriting half of a wide character clears the other half", () => {
  const cells = createCells(4, 1)
  write(cells, 0, 0, "漢字")
  write(cells, 1, 0, "x")
  assert.equal(rowText(cells, 0), " x字")
  write(cells, 2, 0, "y")
  assert.equal(rowText(cells, 0), " xy ")
})

test("control characters are drawn as symbols, never sent", () => {
  const cells = createCells(6, 1)
  write(cells, 0, 0, "a\x1b[2Jb")
  assert.equal(rowText(cells, 0), "a␛[2Jb")
})

test("emoji clusters live in one cell pair", () => {
  const cells = createCells(4, 1)
  write(cells, 0, 0, "👨‍👩‍👧!")
  assert.equal(rowText(cells, 0), "👨‍👩‍👧! ")
})

test("a box draws its border and title, and gives the inside", () => {
  const cells = createCells(12, 3)
  const styles = createStyles()
  const inside = drawBox(
    cells,
    { x: 0, y: 0, columns: 12, rows: 3 },
    { title: "Chat", style: styles.style({ dim: true }) },
  )
  write(cells, inside.x, inside.y, "hi", 0, inside.x + inside.columns)
  assert.deepEqual(
    [0, 1, 2].map((row) => rowText(cells, row)),
    ["╭ Chat ────╮", "│hi        │", "╰──────────╯"],
  )
  fill(cells, inside)
  assert.equal(rowText(cells, 1), "│          │")
})

test("a box draws each border style", () => {
  const expected = {
    single: ["┌───┐", "│   │", "└───┘"],
    double: ["╔═══╗", "║   ║", "╚═══╝"],
    heavy: ["┏━━━┓", "┃   ┃", "┗━━━┛"],
    ascii: ["+---+", "|   |", "+---+"],
  } as const
  for (const border of ["single", "double", "heavy", "ascii"] as const) {
    const cells = createCells(5, 3)
    const inside = drawBox(cells, { x: 0, y: 0, columns: 5, rows: 3 }, { border })
    assert.deepEqual(inside, { x: 1, y: 1, columns: 3, rows: 1 }, border)
    assert.deepEqual(
      [0, 1, 2].map((row) => rowText(cells, row)),
      expected[border],
      border,
    )
  }
})

test("a box title is cut to fit the top edge and never covers a corner", () => {
  const cells = createCells(10, 2)
  drawBox(cells, { x: 0, y: 0, columns: 10, rows: 2 }, { border: "single", title: "Conversation" })
  assert.equal(rowText(cells, 0), "┌ Conve… ┐")
  const wide = createCells(9, 2)
  drawBox(wide, { x: 0, y: 0, columns: 9, rows: 2 }, { border: "single", title: "漢字漢字" })
  assert.equal(rowText(wide, 0), "┌ 漢字… ┐")
  const narrow = createCells(4, 2)
  drawBox(narrow, { x: 0, y: 0, columns: 4, rows: 2 }, { border: "single", title: "Chat" })
  assert.equal(rowText(narrow, 0), "┌──┐", "no room for a title")
})

test("a box too small for a border draws nothing and has an empty inside", () => {
  const cells = createCells(4, 3)
  for (const rect of [
    { x: 1, y: 1, columns: 1, rows: 2 },
    { x: 1, y: 1, columns: 3, rows: 1 },
    { x: 1, y: 1, columns: 0, rows: 0 },
  ]) {
    assert.deepEqual(drawBox(cells, rect, { title: "Chat" }), { x: 1, y: 1, columns: 0, rows: 0 })
  }
  assert.deepEqual(
    [0, 1, 2].map((row) => rowText(cells, row)),
    ["    ", "    ", "    "],
  )
  const smallest = drawBox(cells, { x: 1, y: 1, columns: 2, rows: 2 }, { border: "ascii" })
  assert.deepEqual(smallest, { x: 2, y: 2, columns: 0, rows: 0 })
  assert.deepEqual(
    [0, 1, 2].map((row) => rowText(cells, row)),
    ["    ", " ++ ", " ++ "],
  )
})

test("a joined BMP pictograph takes two cells", () => {
  const cells = createCells(6, 1)
  write(cells, 0, 0, "❤‍❤x")
  assert.deepEqual(Array.from(cells.widths.subarray(0, 6)), [2, 0, 1, 1, 1, 1])
})

test("links are counted in the table, and a link drawn twice is one style", () => {
  const styles = createStyles()
  const before = styles.generation()
  for (let index = 0; index < 10_000; index++) {
    styles.style({ link: `https://example.test/${index}` })
  }
  // Each link is a style of its own, so the table holds them until it fills at 65,536.
  assert.equal(styles.generation(), before, "links alone start nothing over")
  assert.equal(styles.links.length, 10_001)
  assert.equal(styles.aliases(), 0, "a URL that is its own text is kept as a link, not an alias")
  const again = styles.style({ link: "https://example.test/last" })
  assert.equal(
    styles.style({ link: "https://example.test/last" }),
    again,
    "a link still has one style",
  )
})

/** A control character, 1 to 31: what a link's URL cleaning leaves out. */
function control(value: number) {
  return String.fromCharCode(1 + (value % 31))
}

test("a flood of aliases of one link is bounded without taking a style id back", () => {
  const styles = createStyles()
  const link = "https://example.test/a"
  const one = styles.style({ link })
  const before = styles.generation()
  for (let index = 0; index < 100_000; index++) {
    const alias = `${link}${control(index)}${control(index >> 5)}${control(index >> 10)}`
    assert.equal(styles.style({ link: alias }), one, "an alias is its link")
  }
  assert.equal(styles.generation(), before, "the aliases started nothing over")
  assert.ok(styles.aliases() <= 8192, `kept ${styles.aliases()} aliases`)
  assert.equal(styles.links.length, 2, "the aliases added no link")
  // The id an app took before the flood is still that style: a span drawn with it still opens
  // the link it was drawn for.
  assert.equal(styles.links[one], link)
  assert.equal(styles.links[0], "")
  assert.equal(styles.style({ link }), one)
})

test("characters stay whole through writes, fills and clips", () => {
  let state = 7
  const next = (limit: number) => (state = (Math.imul(state, 1664525) + 1013904223) >>> 0) % limit
  const cells = createCells(11, 5)
  const pieces = ["a", "bc ", "漢字", "e\u0301", "👨‍👩‍👧", "x\x1b", "\ud800", "ｱｲｳ"]
  const clusters = ["\ud83d\ude00", "a\udc00", "x\x1b", ""]
  for (let step = 0; step < 300; step++) {
    const x = next(16) - 5
    const y = next(8) - 2
    const style = next(3)
    const op = next(5)
    if (op === 0) {
      write(cells, x, y, pieces[next(pieces.length)], style, next(19) - 5, next(8) - 2)
    } else if (op === 1) {
      fill(cells, { x, y, columns: next(15) - 4, rows: next(8) - 2 }, style)
    } else if (op === 2) {
      setCell(cells, x, y, next(0x300) - 0x80, style)
    } else if (op === 3) {
      setCluster(cells, x, y, clusters[next(clusters.length)], style)
    } else {
      clear(cells)
    }
    for (let at = 1; at < cells.widths.length; at++) {
      if (cells.widths[at] === 0) {
        assert.equal(cells.widths[at - 1], 2, `a loose half at ${at} on step ${step}`)
      } else if (cells.widths[at] === 2) {
        assert.equal(cells.widths[at + 1], 0, `a cut wide character at ${at} on step ${step}`)
      }
    }
  }
})

test("a size a screen can't have leaves it empty, and a fractional one rounds down", () => {
  const sizes: [number, number, number, number][] = [
    [Number.NaN, 3, 0, 3],
    [3, Number.NaN, 3, 0],
    [Number.POSITIVE_INFINITY, 2, 0, 2],
    [2, Number.NEGATIVE_INFINITY, 2, 0],
    [-2.5, 4, 0, 4],
    [2.5, 3.9, 2, 3],
    [0x80000000, 1, 0, 1],
    [4096, 4097, 0, 0],
    [0x7fffffff, 1, 0, 0],
  ]
  for (const [columns, rows, width, height] of sizes) {
    const cells = createCells(columns, rows)
    const made = [cells.columns, cells.rows, cells.chars.length]
    assert.deepEqual(made, [width, height, width * height], `${columns}x${rows}`)
  }
  const roomy = createCells(200, 60)
  assert.equal(roomy.chars.length, 12000, "a screen there is room for")
  roomy.chars[11999] = 0x41
  assert.equal(rowText(roomy, 59)[199], "A")
  for (const row of [-1, 60, Number.NaN, Number.POSITIVE_INFINITY]) {
    assert.equal(rowText(roomy, row), "", `row ${row}`)
  }
})

test("a cell is set to a code point, or to the replacement character for what isn't one", () => {
  const cells = createCells(9, 1)
  const values = [0x41, 0xd800, 0xdc00, 0x110000, -1, 0x41 + 0x100000000, 65.5, Number.NaN, 0x1b]
  values.forEach((value, column) => setCell(cells, column, 0, value))
  assert.equal(rowText(cells, 0), `A${"\ufffd".repeat(7)}␛`)
})

test("a lone surrogate is drawn as the replacement character, in a cell or a cluster", () => {
  const cells = createCells(6, 3)
  write(cells, 0, 0, "\ud800a\udc00b")
  assert.equal(rowText(cells, 0).trimEnd(), "\ufffda\ufffdb")
  write(cells, 0, 1, "\ud800\u0301")
  assert.equal(rowText(cells, 1).trimEnd(), "\ufffd\u0301", "a mark keeps the replacement")
  setCell(cells, 0, 2, 0xd800)
  setCluster(cells, 1, 2, "\ud83d\ude00")
  setCluster(cells, 2, 2, "a\udc00")
  setCluster(cells, 3, 2, "x\x1b")
  assert.equal(rowText(cells, 2).trimEnd(), "\ufffd😀\ufffd\ufffd", "a whole pair stays whole")
  assert.ok(cells.clusters.every((cluster) => cluster.isWellFormed()))
})

test("a fill mends the wide characters it cuts at either edge", () => {
  const cells = createCells(10, 2)
  for (let row = 0; row < 2; row++) {
    write(cells, 0, row, "漢字漢字漢")
    fill(cells, { x: 3, y: row, columns: 2, rows: 1 }, 7)
    assert.equal(rowText(cells, row), "漢    字漢")
    assert.deepEqual([cells.styles[3], cells.styles[4]], [7, 7])
  }
})

test("a dither threshold, a color and a link are held to what they can be", () => {
  const styles = createStyles()
  const black = styles.rgb(0, 0, 0, 0)
  assert.equal(packedColor(styles.rgb(0, 0, -100, -100), false), 0, "black stays black")
  assert.equal(packedColor(styles.rgb(0, 0, 100, 100), true), 0x080808, "a threshold above 1 is 1")
  assert.equal(styles.rgb(0, 0, Number.NaN, Number.NaN), black, "no number is none")
  assert.equal(styles.style({ fg: "0123456" as unknown as Color }), 0, "a color without its #")
  assert.equal(styles.style({ fg: "#123456" }), styles.colors(0x123456, -1))
  assert.equal(styles.style({ link: "\x1b" }), 0, "a URL of control codes alone is no link")
  const linked = styles.style({ link: "https://example.com/" })
  assert.equal(styles.style({ link: "https://example.com/\x1b" }), linked, "one link")
})
