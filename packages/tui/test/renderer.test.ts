import assert from "node:assert/strict"
import { test } from "node:test"
import {
  clear,
  colorDepthOf,
  createCamera,
  createCells,
  createMarkdown,
  createRenderer,
  createSprite,
  createStyles,
  createTilemap,
  drawSprite,
  drawTilemap,
  fill,
  type Frame,
  rowText,
  setCell,
  setCluster,
  write,
} from "../src/index.ts"
import { CLUSTER } from "../src/cells/cells.ts"
import { createScreen } from "../src/cli/screen.ts"

const text = (bytes: Uint8Array) => Buffer.from(bytes).toString("utf8")

test("the first frame draws everything; the next only what changed", () => {
  const styles = createStyles()
  const renderer = createRenderer(styles)
  const cells = createCells(20, 3)
  write(cells, 0, 0, "hello")
  const first = text(renderer.render(cells))
  assert.match(first, /\x1b\[2J/)
  assert.match(first, /hello/)
  write(cells, 0, 0, "jello")
  const second = text(renderer.render(cells))
  assert.doesNotMatch(second, /\x1b\[2J/)
  assert.match(second, /\x1b\[1;1H/)
  assert.ok(second.includes("j") && !second.includes("ello"), second)
  assert.equal(text(renderer.render(cells)), "\x1b[?2026h\x1b[?25l\x1b[?2026l", "nothing changed")
})

test("a short gap in another style is skipped when the same style resumes", () => {
  const styles = createStyles()
  const accent = styles.style({ fg: "#3291ff" })
  const cells = createCells(5, 1)
  const renderer = createRenderer(styles)
  write(cells, 0, 0, "1   2")
  write(cells, 1, 0, " | ", accent)
  renderer.render(cells)
  write(cells, 0, 0, "3")
  write(cells, 4, 0, "4")
  const update = text(renderer.render(cells))
  assert.ok(update.includes("3\x1b[1;5H4"), update)
})

test("the cursor's shape is written when it changes, and given back on leave", () => {
  const renderer = createRenderer(createStyles())
  const cells = createCells(10, 3)
  write(cells, 0, 0, "hi")
  const cursor = { x: 2, y: 0, shape: "bar" as const }
  assert.match(text(renderer.shapeBytes(cursor)), /\x1b\[5 q/, "a bar is DECSCUSR 5")
  assert.equal(text(renderer.shapeBytes(cursor)), "", "an unchanged shape writes nothing")
  assert.match(
    text(renderer.shapeBytes({ x: 2, y: 0, shape: "block", blink: false })),
    /\x1b\[2 q/,
    "a steady block is DECSCUSR 2",
  )
  assert.match(
    text(renderer.shapeBytes({ x: 2, y: 0 })),
    /\x1b\[0 q/,
    "a shape the view stopped asking for goes back",
  )
  assert.match(
    text(renderer.shapeBytes({ x: 2, y: 0, shape: "underline" })),
    /\x1b\[3 q/,
    "an underline is DECSCUSR 3",
  )
  assert.doesNotMatch(
    text(renderer.render(cells, { x: 2, y: 0, shape: "underline" })),
    /\x1b\[[0-9]+ q/,
    "a frame's own bytes carry no shape",
  )
  assert.match(text(renderer.leave()), /\x1b\[0 q/, "leaving gives the shape back")
})

test("the shape's bytes are intact after the frame that follows them", () => {
  const renderer = createRenderer(createStyles())
  const cells = createCells(10, 3)
  write(cells, 0, 0, "hi")
  const cursor = { x: 2, y: 0, shape: "bar" as const }
  const shape = renderer.shapeBytes(cursor)
  renderer.render(cells, cursor)
  assert.equal(text(shape), "\x1b[5 q", "a frame reuses its own buffer, never the shape's")
  const first = renderer.shapeBytes({ x: 2, y: 0, shape: "underline" })
  renderer.shapeBytes({ x: 2, y: 0, shape: "block" })
  assert.equal(text(first), "\x1b[3 q", "a later change leaves the bytes before it alone")
})

test("a hidden cursor keeps its shape for when it shows again", () => {
  const renderer = createRenderer(createStyles())
  const cells = createCells(10, 3)
  write(cells, 0, 0, "hi")
  assert.match(text(renderer.shapeBytes({ x: 2, y: 0, shape: "bar" })), /\x1b\[5 q/)
  assert.equal(text(renderer.shapeBytes(null)), "", "a hidden cursor writes no shape")
  assert.equal(
    text(renderer.shapeBytes({ x: 2, y: 0, shape: "bar" })),
    "",
    "the bar is still the shape it wrote",
  )
})

test("a renderer that never set a shape writes none on leave", () => {
  const renderer = createRenderer(createStyles())
  const cells = createCells(10, 2)
  write(cells, 0, 0, "hi")
  renderer.shapeBytes({ x: 0, y: 0 })
  renderer.render(cells, { x: 0, y: 0 })
  assert.doesNotMatch(text(renderer.leave()), /\x1b\[[0-9]+ q/)
})

test("styles are written where they change, in the depth the terminal has", () => {
  const styles = createStyles()
  const accent = styles.style({ fg: "#ff0000", bold: true })
  assert.equal(styles.style({ fg: "#ff0000", bold: true }), accent, "a style is kept once")
  const cells = createCells(6, 1)
  write(cells, 0, 0, "ab", accent)
  write(cells, 2, 0, "cd")
  assert.match(text(createRenderer(styles).render(cells)), /\x1b\[0;1;38;2;255;0;0mab\x1b\[0mcd/)
  assert.match(
    text(createRenderer(styles, { colors: "256" }).render(cells)),
    /\x1b\[0;1;38;5;196mab/,
  )
  assert.match(text(createRenderer(styles, { colors: "16" }).render(cells)), /\x1b\[0;1;91mab/)
  assert.match(text(createRenderer(styles, { colors: "none" }).render(cells)), /\x1b\[0;1mab/)
  assert.equal(colorDepthOf({ NO_COLOR: "1", COLORTERM: "truecolor" }), "none")
  assert.equal(colorDepthOf({ TERM: "xterm-256color" }), "256")
})

test("a changed wide character is drawn whole, and the cursor goes where asked", () => {
  const renderer = createRenderer(createStyles())
  const cells = createCells(6, 2)
  write(cells, 0, 0, "漢字")
  renderer.render(cells)
  // Over the second half of 漢 and the first of 字: both are broken, and the row is redrawn.
  write(cells, 1, 0, "字")
  const output = text(renderer.render(cells, { x: 3, y: 1 }))
  // The space after 字 gets a move of its own: the terminal's width for a wide cell isn't
  // trusted.
  assert.match(output, /\x1b\[1;1H 字\x1b\[1;4H /)
  assert.match(output, /\x1b\[2;4H\x1b\[\?25h/)
})

test("a cell after a wide one or a cluster is placed with a move, not after it", () => {
  const renderer = createRenderer(createStyles())
  const before = createCells(14, 1)
  write(before, 0, 0, "xx|before")
  renderer.render(before)
  // A terminal may draw a wide cell or a cluster in another width than tui measured, so what
  // follows it is placed by its column instead of after it.
  const wide = createCells(14, 1)
  write(wide, 0, 0, "漢|x")
  assert.match(text(renderer.render(wide)), /\x1b\[1;1H漢\x1b\[1;3H\|x/)
  renderer.render(before)
  const joined = createCells(14, 1)
  write(joined, 0, 0, "\u{1F468}\u200D\u{1F469}\u200D\u{1F467}|third")
  assert.match(
    text(renderer.render(joined)),
    /\x1b\[1;1H\u{1F468}\u200D\u{1F469}\u200D\u{1F467}\x1b\[1;3H\|third/u,
  )
})

test("inline, a frame that ends on a wide cell counts the lines it wrapped", () => {
  const renderer = createRenderer(createStyles(), { inline: true })
  const cells = createCells(12, 2)
  write(cells, 0, 0, "abc")
  write(cells, 0, 1, "abcdef漢")
  renderer.render(cells)
  // The cursor is after 漢, 8 columns into the second row. At 6 columns that row takes two lines,
  // so the frame starts two rows up: counting from a lost column would start it one row up.
  renderer.resize(6)
  const next = createCells(6, 2)
  write(next, 0, 0, "new")
  assert.match(
    text(renderer.render(next)),
    /^\x1b\[\?2026h\x1b\[\?25l\x1b\[2A\x1b\[1G\x1b\[0m\x1b\[J/,
  )
})

test("inline, a frame moves only relative to where it starts, and leaves its lines when it ends", () => {
  const styles = createStyles()
  const renderer = createRenderer(styles, { inline: true })
  const cells = createCells(10, 3)
  write(cells, 0, 0, "one")
  write(cells, 0, 1, "two")
  const first = text(renderer.render(cells))
  assert.doesNotMatch(first, /\x1b\[2J|\x1b\[\d+;\d+H/, "no screen clear or absolute moves")
  assert.ok(first.includes("\x1b[1G\x1b[0m\x1b[J\n\n\x1b[2A"), "makes room for its rows")
  // A cleared screen's blank cells are left as they are, so the cursor is after "two".
  write(cells, 0, 0, "ONE")
  assert.match(text(renderer.render(cells)), /\x1b\[1A\x1b\[1GONE/)
  write(cells, 0, 2, "six")
  assert.match(text(renderer.render(cells)), /\x1b\[2B\x1b\[1Gsix/)
  write(cells, 0, 2, "   ")
  // The last row is blank again: the cursor ends under "two", and below it is cleared.
  renderer.render(cells)
  const end = text(renderer.leave())
  assert.match(end, /\x1b\[1A\x1b\[1G\x1b\[0m\r\n\x1b\[0m\x1b\[J\x1b\[\?25h$/)
})

test("characters of several code points are drawn as text, and redrawn when they change", () => {
  const styles = createStyles()
  const renderer = createRenderer(styles)
  const cells = createCells(10, 1)
  const draw = (line: string) => {
    cells.clusters.length = 0
    cells.chars.fill(0x20)
    cells.widths.fill(1)
    write(cells, 0, 0, line)
    return text(renderer.render(cells))
  }
  const first = draw("👍🏽 é")
  assert.ok(first.includes("👍🏽") && first.includes("e\u0301"), JSON.stringify(first))
  // The same cluster indexes, holding each other's text now.
  const swapped = draw("é 👍🏽")
  assert.ok(swapped.includes("é") && swapped.includes("👍🏽"), JSON.stringify(swapped))
  assert.doesNotMatch(swapped, /[\x00-\x08]/)
})

test("inline, a narrower terminal's rewrapped lines are counted to find where the frame starts", () => {
  const renderer = createRenderer(createStyles(), { inline: true })
  const cells = createCells(10, 3)
  write(cells, 0, 0, "0123456789")
  write(cells, 0, 1, "abc")
  write(cells, 0, 2, "xyz")
  renderer.render(cells)
  // The cursor is after "xyz", two rows under the first. At 4 columns, the first row takes
  // three rows, so the frame starts four rows up.
  renderer.resize(4)
  const next = createCells(4, 3)
  write(next, 0, 0, "new")
  assert.match(
    text(renderer.render(next)),
    /^\x1b\[\?2026h\x1b\[\?25l\x1b\[4A\x1b\[1G\x1b\[0m\x1b\[J/,
  )
})

test("a link opens where its style starts and ends where it stops, and at the frame's end", () => {
  const styles = createStyles()
  const renderer = createRenderer(styles)
  const cells = createCells(12, 2)
  const linked = styles.style({ underline: true, link: "https://example.com/\x1b]bad\x07" })
  write(cells, 0, 0, "see ")
  write(cells, 4, 0, "docs", linked)
  write(cells, 8, 0, " ok")
  write(cells, 0, 1, "more", linked)
  const output = new TextDecoder().decode(renderer.render(cells))
  // Control characters in the URL are left out, so they can't end its sequence early.
  assert.ok(output.includes("\x1b]8;;https://example.com/]bad\x1b\\docs"))
  assert.ok(output.includes("docs\x1b[1;10H\x1b[0m\x1b]8;;\x1b\\ok"))
  assert.ok(output.endsWith("more\x1b]8;;\x1b\\\x1b[?2026l"))
  // The next frame opens it again where it's drawn.
  write(cells, 0, 1, "MORE", linked)
  assert.ok(
    new TextDecoder()
      .decode(renderer.render(cells))
      .includes("\x1b]8;;https://example.com/]bad\x1b\\"),
  )
})

test("control codes in cells, sprites, and tilemaps never reach the terminal", () => {
  const styles = createStyles()
  const cells = createCells(12, 3)
  // What a terminal reads as a clipboard write (OSC 52), from untrusted art and map data.
  const attack = "\x1b]52;c;aGk=\x07"
  for (const [x, char] of Array.from(attack).entries()) {
    setCell(cells, x, 0, char.codePointAt(0) ?? 0)
  }
  setCluster(cells, 0, 1, "a\x1b")
  const sprite = createSprite([attack.slice(0, 6)])
  const map = createTilemap([attack.slice(0, 6)], {})
  const frame = { cells, styles, rect: { x: 0, y: 0, columns: 12, rows: 3 } } as unknown as Frame
  drawSprite(frame, sprite, 6, 1)
  drawTilemap(frame, map, { x: 0, y: 2, columns: 6, rows: 1 }, createCamera())
  const drawn = text(createRenderer(styles).render(cells))
  // The renderer's own sequences are all CSI (ESC [); no other ESC, and no BEL or C1 code, is left.
  assert.doesNotMatch(drawn.replace(/\x1b\[[0-9;?]*[A-Za-z]/g, ""), /[\x00-\x08\x0b-\x1f\x7f-\x9f]/)
  assert.equal(rowText(cells, 0).slice(0, 2), "␛]")
  assert.equal(rowText(cells, 1)[0], "�")
})

test("a cursor off the screen is clamped, never written as a broken move", () => {
  const styles = createStyles()
  const cells = createCells(8, 3)
  write(cells, 0, 0, "one")
  write(cells, 0, 2, "two")
  const renderer = createRenderer(styles)
  renderer.render(cells)
  const moves = [
    { x: -1, y: 0 },
    { x: -4, y: -2 },
    { x: 3, y: -9 },
  ]
  for (const cursor of moves) {
    const output = text(renderer.render(cells, cursor))
    for (const sequence of output.match(/\x1b\[[^A-Za-z]*[A-Za-z]/g) ?? []) {
      assert.match(sequence, /^\x1b\[[0-9;?]*[A-Za-z]$/, `${JSON.stringify(cursor)} ${sequence}`)
    }
  }
  assert.match(text(renderer.render(cells, { x: -2, y: -2 })), /\x1b\[1;1H\x1b\[\?25h/)
  const inline = createRenderer(styles, { inline: true })
  inline.render(cells)
  const moved = text(inline.render(cells, { x: -2, y: -2 }))
  assert.match(moved, /\x1b\[1G\x1b\[\?25h/)
  for (const sequence of moved.match(/\x1b\[[^A-Za-z]*[A-Za-z]/g) ?? []) {
    assert.match(sequence, /^\x1b\[[0-9;?]*[A-Za-z]$/, sequence)
  }
  const wrapped = { x: -2147483649, y: -2147483649 }
  assert.equal(text(renderer.render(cells, wrapped)), "\x1b[?2026h\x1b[?25l\x1b[?25h\x1b[?2026l")
  assert.equal(text(inline.render(cells, wrapped)), "\x1b[?2026h\x1b[?25l\x1b[?25h\x1b[?2026l")
  write(cells, 0, 0, "two")
  assert.equal(text(renderer.render(cells)), "\x1b[?2026h\x1b[?25ltwo\x1b[?2026l")
  assert.equal(text(inline.render(cells)), "\x1b[?2026h\x1b[?25ltwo\x1b[?2026l")
})

test("a lone surrogate is one replacement character wide, so what follows stays put", () => {
  const renderer = createRenderer(createStyles())
  const cells = createCells(6, 2)
  setCell(cells, 0, 0, 0xd800)
  setCell(cells, 1, 0, 0x62)
  setCell(cells, 2, 0, 0xc9)
  setCluster(cells, 0, 1, "\ud83d")
  setCell(cells, 1, 1, 0x79)
  const bytes = renderer.render(cells)
  assert.equal(Buffer.from(bytes).includes(0xed), false, "no encoded surrogate")
  assert.equal(Buffer.from(bytes).toString("utf8").includes("\ud83d"), false, "no lone surrogate")
  const screen = createScreen(6, 2)
  screen.write(bytes)
  assert.equal(screen.row(0), "\ufffdb\u00c9")
  assert.equal(screen.row(1), "\ufffdy")
})

test("a change at each end of a row leaves out the unchanged middle", () => {
  const renderer = createRenderer(createStyles())
  const cells = createCells(18, 1)
  write(cells, 0, 0, "a".repeat(18))
  renderer.render(cells)
  setCell(cells, 0, 0, 0x62)
  setCell(cells, 17, 0, 0x63)
  const output = text(renderer.render(cells))
  assert.match(output, /\x1b\[1;1Hb/)
  assert.match(output, /\x1b\[1;18Hc/)
  assert.equal(output.includes("a"), false, "the middle is skipped, not drawn again")
})

test("a cluster that moved in the cells' list but reads the same is not drawn again", () => {
  const renderer = createRenderer(createStyles())
  const cells = createCells(10, 1)
  write(cells, 0, 0, "👍🏽 x")
  renderer.render(cells)
  write(cells, 0, 0, "👍🏽 x")
  assert.ok(cells.clusters.length > 1, "the same text, kept twice")
  assert.equal(text(renderer.render(cells)), "\x1b[?2026h\x1b[?25l\x1b[?2026l", "nothing drawn")
})

function createRandom(seed: number) {
  let state = seed >>> 0
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0
    return state / 4294967296
  }
}

test("a cell with nothing drawable in it draws one replacement character", () => {
  const styles = createStyles()
  const cells = createCells(6, 2)
  setCell(cells, 0, 0, Number.NaN)
  setCell(cells, 1, 0, 0x62)
  cells.chars[2] = 0x07
  setCell(cells, 3, 0, 0x63)
  setCell(cells, 4, 0, 0)
  setCell(cells, 0, 1, 0x61)
  setCell(cells, 1, 1, 0x79)
  const renderer = createRenderer(styles)
  const screen = createScreen(6, 2)
  const first = renderer.render(cells)
  for (const byte of [0x00, 0x07, 0x9b]) {
    assert.equal(Buffer.from(first).includes(byte), false, `no ${byte} byte on the first frame`)
  }
  screen.write(first)
  assert.equal(screen.row(0), "\ufffdb\ufffdc␀")
  assert.equal(screen.row(1), "ay")
  setCell(cells, 0, 1, Number.NaN)
  cells.chars[6 + 2] = 0x9b
  const next = renderer.render(cells)
  for (const byte of [0x00, 0x07, 0x9b]) {
    assert.equal(Buffer.from(next).includes(byte), false, `no ${byte} byte when only cells change`)
  }
  screen.write(next)
  assert.equal(screen.row(1), "\ufffdy\ufffd")
})

test("a cluster index with nothing behind it draws one replacement character", () => {
  const styles = createStyles()
  const cells = createCells(4, 1)
  setCell(cells, 0, 0, 0x61)
  cells.chars[1] = (CLUSTER | 900) >>> 0
  cells.widths[1] = 1
  setCell(cells, 2, 0, 0x62)
  const renderer = createRenderer(styles)
  const screen = createScreen(4, 1)
  const first = renderer.render(cells)
  assert.equal(Buffer.from(first).includes(0x00), false)
  screen.write(first)
  assert.equal(screen.row(0), "a\ufffdb")
  setCell(cells, 1, 0, 0x63)
  screen.write(renderer.render(cells))
  assert.equal(screen.row(0), "acb")
})

test("a hole in the cluster list draws U+FFFD on the full, diff, and plain paths", () => {
  const styles = createStyles()
  const cells = createCells(4, 1)
  setCluster(cells, 0, 0, "e\u0301")
  setCell(cells, 1, 0, 0x62)
  const renderer = createRenderer(styles)
  const plain = createRenderer(styles, { plain: true })
  const screen = createScreen(4, 1)
  screen.write(renderer.render(cells))
  delete cells.clusters[0]
  screen.write(renderer.render(cells))
  assert.equal(screen.row(0), "\ufffdb", "the diff frame draws U+FFFD")
  assert.equal(
    text(renderer.render(cells)),
    "\x1b[?2026h\x1b[?25l\x1b[?2026l",
    "a hole that stays a hole is not drawn again",
  )
  assert.equal(text(plain.render(cells)), "\ufffdb\n", "the plain frame draws U+FFFD")
  const full = createScreen(4, 1)
  full.write(createRenderer(styles).render(cells))
  assert.equal(full.row(0), "\ufffdb", "the full frame draws U+FFFD")
})

test("randomized frames leave the screen the cells describe, at every color depth", () => {
  const lines = ["hello", "世界", "👍🏽", "e\u0301 x", "漢字 and words", "═►", "abc"]
  const clusters = ["e\u0301", "x", "n\u0303"]
  const depths = ["truecolor", "256", "16", "none"] as const
  const random = createRandom(0x5eed1e55)
  const columns = 20
  const rows = 5
  let frames = 0
  for (const colors of depths) {
    const styles = createStyles()
    const renderer = createRenderer(styles, { colors })
    const cells = createCells(columns, rows)
    const screen = createScreen(columns, rows)
    const palette = [
      0,
      styles.style({ fg: "#ff5500", bold: true }),
      styles.style({ underline: true, link: "https://example.com/x" }),
      styles.style({ bg: "#203040", inverse: true }),
    ]
    const pick = <T>(values: readonly T[]) => values[Math.floor(random() * values.length)] as T
    for (let frame = 0; frame < 60; frame++) {
      const moves = 1 + Math.floor(random() * 3)
      for (let move = 0; move < moves; move++) {
        const kind = Math.floor(random() * 8)
        const x = Math.floor(random() * (columns + 4)) - 2
        const y = Math.floor(random() * rows)
        const style = pick(palette)
        if (kind === 0) {
          write(cells, x, y, pick(lines), style)
        } else if (kind === 1) {
          setCell(cells, x, y, pick([0x61, 0x7a, 0xe9, 0x3bb, 0x430]), style)
        } else if (kind === 2) {
          setCluster(cells, x, y, pick(clusters), style)
        } else if (kind === 3) {
          fill(cells, { x, y, columns: 1 + Math.floor(random() * 6), rows: 1 }, style)
        } else if (kind === 4) {
          write(cells, 0, y, " ".repeat(columns), 0)
        } else if (kind === 5) {
          clear(cells)
        } else if (kind === 6) {
          write(cells, 0, y, "世界👍🏽 e\u0301", style)
        }
      }
      const cursor =
        random() < 0.4
          ? { x: Math.floor(random() * columns), y: Math.floor(random() * rows) }
          : null
      screen.write(renderer.render(cells, cursor))
      for (let y = 0; y < rows; y++) {
        assert.equal(
          screen.row(y),
          rowText(cells, y).trimEnd(),
          `${colors} frame ${frame} row ${y}`,
        )
      }
      frames++
    }
  }
  assert.ok(frames >= 200, `${frames} frames`)
})

test("a style table that fills leaves the caches of styles asking again", () => {
  const styles = createStyles()
  const markdown = createMarkdown(styles)
  const sprite = createSprite(["x"], { x: { char: "\u2588", fg: "#ff0000" } })
  const cells = createCells(8, 1)
  const frame = { cells, styles, rect: { x: 0, y: 0, columns: 8, rows: 1 } } as unknown as Frame
  const draw = () => {
    const lines = markdown.lines("**bold** and `code`", 20)
    drawSprite(frame, sprite, 0, 0)
    return { bold: lines[0]?.[0]?.style ?? -1, sprite: cells.styles[0] ?? 0 }
  }
  const first = draw()
  assert.equal(first.bold, styles.style({ bold: true }))
  assert.equal(first.sprite, styles.style({ fg: "#ff0000" }))
  const started = styles.generation()
  // Fill the tables so every id from before them is gone.
  for (let index = 0; index < 1_000_000 && styles.generation() === started; index++) {
    styles.style({ fg: `#${(index & 0xffffff).toString(16).padStart(6, "0")}`, italic: true })
  }
  assert.ok(styles.generation() > started, "it starts a new generation when it fills")
  const again = draw()
  assert.equal(again.bold, styles.style({ bold: true }), "the markdown asks again")
  assert.equal(again.sprite, styles.style({ fg: "#ff0000" }), "the sprite asks again")
})

test("a style table that fills starts over, and the next frame is drawn whole", () => {
  const styles = createStyles()
  const renderer = createRenderer(styles)
  const cells = createCells(12, 1)
  const red = styles.style({ fg: "#ff0000", bold: true })
  write(cells, 0, 0, "hello", red)
  renderer.render(cells)
  const started = styles.generation()
  assert.equal(started, 0)
  // An app that draws content in ever-new colors: the table keeps only what it can hold.
  for (let index = 0; index < 1_000_000 && styles.generation() === started; index++) {
    styles.style({ fg: `#${(index & 0xffffff).toString(16).padStart(6, "0")}`, bold: true })
  }
  assert.ok(styles.generation() > started, "it starts a new generation when it fills")
  assert.ok(styles.foregrounds.length < 200_000, "and holds only what it fits")
  // The cells hold ids of the table before the one that's there now: no cell is read, and the
  // whole screen is drawn.
  assert.match(text(renderer.render(cells)), /\x1b\[2J/)
  // A style asked for again is still the same style.
  const again = styles.style({ fg: "#ff0000", bold: true })
  assert.equal(styles.style({ fg: "#ff0000", bold: true }), again)
  assert.notEqual(styles.style({ fg: "#0000ff", bold: true }), again)
  assert.equal(again, styles.style({ fg: "#ff0000", bold: true }))
})
