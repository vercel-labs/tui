import assert from "node:assert/strict"
import { test } from "node:test"
import {
  createTestApp,
  type Frame,
  Input,
  type InputProps,
  type StyleInput,
  Textarea,
  text,
  type TextMark,
} from "../src/index.ts"

const input = (frame: Frame, props: InputProps, rect = frame.rect) =>
  Input.Root(frame, props, (root) => Input.Field(root, rect))

const area = (frame: Frame, props: InputProps, rect = frame.rect) =>
  Textarea.Root(frame, props, (root) => Textarea.Field(root, rect))

const mark = (start: number, end: number, fg = 6): TextMark => ({ start, end, style: { fg } })

/** What each cell of a row draws, from column 0: its color, and whether it is bold. */
function row(app: ReturnType<typeof createTestApp>, columns: number, y = 0) {
  return Array.from({ length: columns }, (_, x) => {
    const cell = app.cell(x, y)
    return cell.bold ? `${String(cell.fg)}!` : cell.fg
  })
}

test("a mark draws its own color over the field's and keeps what its style leaves out", () => {
  const app = createTestApp({
    columns: 10,
    rows: 1,
    view: (frame) =>
      input(frame, { defaultValue: "abcdef", style: { fg: 2, bg: 4 }, marks: [mark(2, 4)] }),
  })
  assert.deepEqual(row(app, 6), [2, 2, 6, 6, 2, 2])
  for (const x of [0, 1, 4, 5]) {
    assert.equal(app.cell(x, 0).bg, 4, "the field's background stays behind a mark")
  }
  for (const x of [2, 3]) {
    assert.deepEqual({ fg: app.cell(x, 0).fg, bg: app.cell(x, 0).bg }, { fg: 6, bg: 4 })
  }
  app.press("end")
  app.type("x")
  assert.deepEqual(app.screen(), ["abcdefx"])
  assert.deepEqual(row(app, 7), [2, 2, 6, 6, 2, 2, 2], "typing after a mark leaves it where it was")
})

test("a mark over a style of its own, such as a truecolor one, keeps that style", () => {
  const app = createTestApp({
    columns: 8,
    rows: 1,
    view: (frame) =>
      input(frame, {
        defaultValue: "abcd",
        style: { fg: "#ff8800", bg: "#101010", italic: true },
        marks: [{ start: 1, end: 2, style: { bold: true } }, mark(2, 3, 3)],
      }),
  })
  assert.deepEqual(row(app, 4), ["#ff8800", "#ff8800!", 3, "#ff8800"])
  assert.deepEqual(
    [0, 1, 2].map((x) => [app.cell(x, 0).bg, app.cell(x, 0).italic]),
    [
      ["#101010", true],
      ["#101010", true],
      ["#101010", true],
    ],
  )
})

test("a mark covers whole characters, and one that starts inside a character starts after it", () => {
  const wide = "a界b👍🏽c"
  const app = createTestApp({
    columns: 10,
    rows: 1,
    view: (frame) =>
      input(frame, {
        defaultValue: wide,
        marks: [mark(1, 2), mark(3, 7, 3), { start: 4, end: 8, style: { fg: 4 } }],
      }),
  })
  assert.deepEqual(app.screen(), [wide])
  assert.deepEqual(
    row(app, 7),
    ["default", 6, 6, "default", 3, 3, 4],
    "the emoji keeps its two columns as one character, and the mark from inside it starts after",
  )
})

test("a wrapped textarea carries each mark across its rows, and scrolling moves it", () => {
  const marks = [mark(3, 8)]
  const app = createTestApp({
    columns: 6,
    rows: 3,
    view: (frame) => area(frame, { defaultValue: "hello world", marks }),
  })
  assert.deepEqual(app.screen(), ["hello", "world", ""])
  assert.deepEqual(row(app, 6), ["default", "default", "default", 6, 6, 6])
  assert.deepEqual(row(app, 6, 1), [6, 6, "default", "default", "default", "default"])
  const lines = createTestApp({
    columns: 6,
    rows: 3,
    view: (frame) => area(frame, { defaultValue: "ab\ncd", marks: [mark(1, 4)] }),
  })
  assert.deepEqual(row(lines, 2), ["default", 6])
  assert.deepEqual(row(lines, 2, 1), [6, "default"])
  const scrolled = createTestApp({
    columns: 6,
    rows: 2,
    view: (frame) => area(frame, { defaultValue: "aa\nbb\ncc\ndd", marks: [mark(3, 5)] }),
  })
  assert.deepEqual(scrolled.screen(), ["cc", "dd"])
  assert.deepEqual(row(scrolled, 6), Array(6).fill("default"))
  scrolled.press("up")
  scrolled.press("up")
  assert.deepEqual(scrolled.screen(), ["bb", "cc"])
  assert.deepEqual(row(scrolled, 6), [6, 6, "default", "default", "default", "default"])
})

test("the selection draws over a mark and keeps its own style", () => {
  const app = createTestApp({
    columns: 10,
    rows: 1,
    mouse: true,
    view: (frame) =>
      input(frame, {
        defaultValue: "abcdef",
        selectable: true,
        theme: { selection: { bg: 8, fg: 7 } },
        marks: [mark(1, 5)],
      }),
  })
  app.press("home")
  app.press("shift+right")
  app.press("shift+right")
  assert.deepEqual(
    [0, 1].map((x) => [app.cell(x, 0).fg, app.cell(x, 0).bg]),
    [
      [7, 8],
      [7, 8],
    ],
  )
  assert.deepEqual(
    [2, 3, 4].map((x) => app.cell(x, 0).fg),
    [6, 6, 6],
    "the mark shows again beyond the selection",
  )
})

test("a later mark draws over an earlier one, and no mark draws outside its field", () => {
  const app = createTestApp({
    columns: 12,
    rows: 2,
    view: (frame) => {
      input(frame, { defaultValue: "abcdef" }, { x: 2, y: 0, columns: 8, rows: 1 })
      input(
        frame,
        { id: "marked", defaultValue: "abcdef", marks: [mark(0, 4), mark(2, 6, 3)] },
        { x: 2, y: 1, columns: 8, rows: 1 },
      )
    },
  })
  assert.deepEqual(app.screen(), ["  abcdef", "  abcdef"])
  assert.deepEqual(row(app, 12, 1), [
    "default",
    "default",
    6,
    6,
    3,
    3,
    3,
    3,
    "default",
    "default",
    "default",
    "default",
  ])
  assert.deepEqual(row(app, 12), Array(12).fill("default"))
})

test("a mark scrolled out of an input draws nothing, and a partly seen one draws its columns", () => {
  const marks = [mark(0, 2), mark(5, 8)]
  const app = createTestApp({
    columns: 5,
    rows: 1,
    view: (frame) => input(frame, { defaultValue: "abcdefgh", marks }),
  })
  app.press("end")
  assert.deepEqual(app.screen(), ["efgh"])
  assert.deepEqual(row(app, 5), ["default", 6, 6, 6, "default"])
  app.press("home")
  assert.deepEqual(app.screen(), ["abcde"])
  assert.deepEqual(row(app, 5), [6, 6, "default", "default", "default"])
})

test("marks that make no sense draw nothing and never break the field", () => {
  const broken: TextMark[] = [
    { start: 3, end: 1, style: { fg: 6 } },
    { start: Number.NaN, end: 4, style: { fg: 6 } },
    { start: 0, end: Number.POSITIVE_INFINITY, style: { fg: 6 } },
    { start: -100, end: -10, style: { fg: 6 } },
    { start: 0, end: 1e9, style: { fg: 6 } },
    { start: 2.5, end: 3.5, style: { fg: 3 } },
    { start: 4, end: 6 } as TextMark,
  ]
  const app = createTestApp({
    columns: 8,
    rows: 2,
    view: (frame) =>
      input(frame, { defaultValue: "abcdef", marks: broken }, { x: 0, y: 0, columns: 8, rows: 1 }),
  })
  assert.deepEqual(app.screen(), ["abcdef", ""])
  assert.deepEqual(
    row(app, 8),
    [6, 6, 6, 3, 6, 6, "default", "default"],
    "a mark to the end of the text covers it, the last one wins, and one with no style is left out",
  )
  assert.deepEqual(row(app, 8, 1), Array(8).fill("default"), "nor on another row")
})

test("a field without marks, one with none, and a disabled one draw the same", () => {
  const plain = createTestApp({
    columns: 8,
    rows: 1,
    view: (frame) => input(frame, { defaultValue: "abcdef", style: { fg: 2 } }),
  })
  const empty = createTestApp({
    columns: 8,
    rows: 1,
    view: (frame) => input(frame, { defaultValue: "abcdef", style: { fg: 2 }, marks: [] }),
  })
  assert.deepEqual(row(empty, 6), row(plain, 6))
  assert.deepEqual(row(empty, 6), [2, 2, 2, 2, 2, 2])
  const off = createTestApp({
    columns: 8,
    rows: 1,
    view: (frame) => input(frame, { defaultValue: "abcdef", disabled: true, marks: [mark(1, 3)] }),
  })
  assert.deepEqual(
    row(off, 6),
    ["default", 6, 6, "default", "default", "default"],
    "a mark over a dim field still draws its own color",
  )
  assert.deepEqual(off.cell(2, 0).dim, true, "and the field's dim stays around it")
})

test("marks rebuilt each frame with the same ranges keep their styles, and changed ones do not", () => {
  let marks = [mark(1, 3)]
  const app = createTestApp({
    columns: 8,
    rows: 1,
    view: (frame) => input(frame, { defaultValue: "abcdef", marks }),
  })
  assert.deepEqual(row(app, 6), ["default", 6, 6, "default", "default", "default"])
  marks = [mark(1, 3)]
  app.frame.redraw()
  app.settle()
  assert.deepEqual(row(app, 6), ["default", 6, 6, "default", "default", "default"])
  marks.push(mark(4, 5, 2))
  app.frame.redraw()
  app.settle()
  assert.deepEqual(row(app, 6), ["default", 6, 6, "default", 2, "default"])
  marks = [{ start: 0, end: 2, style: { fg: 4 } }]
  app.frame.redraw()
  app.settle()
  assert.deepEqual(row(app, 6), [4, 4, "default", "default", "default", "default"])
})

test("a style changed in place draws again, without a new marks array", () => {
  const style: StyleInput = { fg: 6 }
  const marks: TextMark[] = [{ start: 1, end: 3, style }]
  const app = createTestApp({
    columns: 8,
    rows: 1,
    view: (frame) => input(frame, { defaultValue: "abcdef", marks }),
  })
  assert.deepEqual(row(app, 6), ["default", 6, 6, "default", "default", "default"])
  style.fg = 3
  app.frame.redraw()
  app.settle()
  assert.deepEqual(row(app, 6), ["default", 3, 3, "default", "default", "default"])
  style.fg = 6
  style.bold = true
  app.frame.redraw()
  app.settle()
  assert.deepEqual(row(app, 6), ["default", "6!", "6!", "default", "default", "default"])
})

test("a field at a fractional cell draws its marks on the row it was drawn on", () => {
  const app = createTestApp({
    columns: 10,
    rows: 2,
    view: (frame) =>
      input(
        frame,
        { defaultValue: "abcdef", marks: [mark(2, 4)] },
        { x: 0.5, y: 0.5, columns: 8, rows: 1 },
      ),
  })
  assert.deepEqual(app.screen(), ["abcdef", ""])
  assert.deepEqual(row(app, 8), [
    "default",
    "default",
    6,
    6,
    "default",
    "default",
    "default",
    "default",
  ])
  assert.deepEqual(row(app, 8, 1), Array(8).fill("default"), "nothing lands on another row")
})

test("a character the writer left out at the left edge keeps its style", () => {
  const app = createTestApp({
    columns: 8,
    rows: 1,
    view: (frame) =>
      input(
        frame,
        { defaultValue: "界ab", marks: [mark(0, 1), mark(1, 2, 3)] },
        { x: -1, y: 0, columns: 6, rows: 1 },
      ),
  })
  assert.deepEqual(app.screen(), [" ab"])
  assert.deepEqual(
    row(app, 5),
    ["default", 3, "default", "default", "default"],
    "the wide character the half off-screen edge left out draws no mark, and the next one does",
  )
})

test("marks past the text add no styles, however many there are", () => {
  const marks: TextMark[] = Array.from({ length: 70_000 }, (_, index) => ({
    start: 1000 + index,
    end: 1001 + index,
    style: { fg: `#${index.toString(16).padStart(6, "0")}` as const },
  }))
  const app = createTestApp({
    columns: 8,
    rows: 1,
    view: (frame) => input(frame, { defaultValue: "abcdef", marks }),
  })
  assert.deepEqual(app.screen(), ["abcdef"])
  assert.deepEqual(row(app, 6), Array(6).fill("default"))
  assert.equal(app.frame.styles.generation(), 0, "the style table never starts over")
  assert.ok(
    app.frame.styles.foregrounds.length < 10,
    `only the field's own styles are in the table: ${app.frame.styles.foregrounds.length}`,
  )
})

test("a mark whose range is not a number draws nothing", () => {
  const app = createTestApp({
    columns: 8,
    rows: 1,
    view: (frame) =>
      input(frame, {
        defaultValue: "abcdef",
        marks: [
          { start: Number.NaN, end: 4, style: { fg: 6 } },
          { start: 0, end: Number.NaN, style: { fg: 6 } },
          { start: Number.NaN, end: Number.NaN, style: { fg: 6 } },
        ],
      }),
  })
  assert.deepEqual(app.screen(), ["abcdef"])
  assert.deepEqual(row(app, 6), Array(6).fill("default"), "none of them became a row boundary")
})

test("a field of no height paints nothing over what is behind it", () => {
  const app = createTestApp({
    columns: 10,
    rows: 2,
    view: (frame) => {
      text(frame, 0, 0, "behind", { fg: 2 })
      input(
        frame,
        { defaultValue: "abcdef", marks: [mark(0, 6)] },
        { x: 0, y: 0, columns: 8, rows: 0 },
      )
      input(
        frame,
        { id: "above", defaultValue: "abcdef", marks: [mark(0, 6)] },
        { x: 0, y: -1, columns: 8, rows: 1 },
      )
    },
  })
  assert.deepEqual(app.screen(), ["behind", ""])
  assert.deepEqual(
    row(app, 6),
    Array(6).fill(2),
    "the text behind keeps its style, and a row above the screen paints nothing",
  )
})

test("a field whose height truncates to its own row still draws its marks", () => {
  const app = createTestApp({
    columns: 10,
    rows: 2,
    view: (frame) =>
      input(
        frame,
        { defaultValue: "abcdef", marks: [mark(1, 3)] },
        { x: 0, y: 0, columns: 8, rows: 0.6 },
      ),
  })
  assert.deepEqual(app.screen(), ["abcdef", ""], "the writer draws the row it has room for")
  assert.deepEqual(row(app, 6), ["default", 6, 6, "default", "default", "default"])
})
