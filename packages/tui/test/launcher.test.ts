import assert from "node:assert/strict"
import { after, test } from "node:test"
import { createTestApp } from "../src/app/app.ts"
import { createCells, rowText, write } from "../src/cells/cells.ts"
import { createRenderer } from "../src/cells/renderer.ts"
import { createStyles } from "../src/cells/style.ts"
import { describe, listExamples } from "../src/cli/examples.ts"
import { examplesDirectory } from "../src/cli/files.ts"
import { fuzzyMatch } from "../src/cli/fuzzy.ts"
import {
  createLauncher,
  type LauncherOptions,
  type LauncherSession,
  headerFor,
  runLauncher,
} from "../src/cli/launcher.ts"
import { backgroundOf } from "../src/cli/palette.ts"
import { removeExamples } from "../src/cli/run.ts"
import { createScreen } from "../src/cli/screen.ts"

after(() => removeExamples())

function exampleList() {
  const directory = examplesDirectory()
  assert.ok(directory, "the examples directory is missing")
  return listExamples(directory)
}

function mount(columns: number, rows: number, options: LauncherOptions = {}) {
  const examples = exampleList()
  const launcher = createLauncher(examples, undefined, { colors: "truecolor", ...options })
  const app = createTestApp({
    columns,
    rows,
    view: launcher.view,
    keys: launcher.keys,
    mouse: true,
  })
  return { app, examples, launcher, screen: () => app.screen().join("\n") }
}

/** Matches the footer's count with the selection on the `place`th example, counted from 1. */
function placed(place: number) {
  return new RegExp(`(^|\\D)${place}/${exampleList().length}`)
}

/** Matches the footer's count with the selection on the example called `name`. */
function placedOn(name: string) {
  const place = exampleList().findIndex((example) => example.name === name) + 1
  assert.notEqual(place, 0, `there is no example called ${name}`)
  return placed(place)
}

/** Matches the line under the wordmark that says how many examples there are. */
function counted(before: string = "") {
  return new RegExp(`${before}v\\d+\\.\\d+\\.\\d+ · ${exampleList().length} examples`)
}

/** The row of the screen that has `text` on it. */
function rowWith(lines: readonly string[], text: string) {
  const row = lines.findIndex((line) => line.includes(text))
  assert.notEqual(row, -1, `"${text}" is not on the screen`)
  return row
}

test("the examples are listed group by group, in name order within each", () => {
  const examples = exampleList()
  assert.equal(examples[0]?.group, "Graphics")
  const groups = [...new Set(examples.map((example) => example.group))]
  assert.deepEqual(groups, [
    "Graphics",
    "Dashboards",
    "Apps",
    "Components",
    "Prompts",
    "Input",
    "Agents",
    "Games",
  ])
  for (const group of groups) {
    const names = examples.filter((example) => example.group === group).map((item) => item.name)
    assert.deepEqual(names, names.toSorted())
  }
  for (const example of examples) {
    assert.ok(example.description, `${example.name} has no line`)
    assert.ok(example.brief.length > 0 && example.brief.length <= 27, `${example.name}'s brief`)
  }
})

test("the launcher shows groups, a detail pane, and where the selection is", () => {
  const { examples, screen } = mount(120, 50)
  const shown = screen()
  assert.match(shown, /Fast terminal apps in TypeScript/)
  assert.match(shown, counted())
  assert.match(shown, /GRAPHICS/)
  assert.match(shown, /DASHBOARDS/)
  // The placeholder starts past the caret's cell, so the caret covers none of its letters.
  assert.match(shown, /^ \/ {3}Type to filter/m)
  const first = examples[0]
  assert.ok(first)
  assert.ok(shown.includes(first.description.slice(0, 30)))
  assert.ok(shown.includes(`examples/${first.name}.ts · `))
  assert.match(shown, / lines/)
  assert.ok(shown.includes(`npx tui ${first.name}`))
  assert.ok(shown.includes(`npx tui init my-app --example ${first.name}`))
  // What the example imports from the library, with what every example imports last.
  assert.match(shown, /Uses drawMeter, drawShader, drawSparkline, rgb, matchesShortcut,/)
  assert.match(shown, /↑↓ browse +enter run +esc quit/)
  assert.match(shown, placed(1))
})

test("arrows, Page Down, Home and End move the selection", () => {
  const { app, examples, launcher, screen } = mount(120, 30)
  app.press("down")
  app.press("down")
  assert.match(screen(), placed(3))
  app.press("up")
  assert.match(screen(), placed(2))
  app.press("end")
  assert.match(screen(), placed(exampleList().length))
  const last = examples.at(-1)
  assert.ok(last)
  assert.ok(screen().includes(`npx tui ${last.name}`))
  app.press("home")
  app.press("pagedown")
  assert.doesNotMatch(screen(), placed(1))
  app.press("home")
  app.press("up")
  assert.match(screen(), placed(1))
  app.press("enter")
  assert.equal(launcher.result(), examples[0]?.name)
})

test("the list scrolls to keep the selection and its group's name on the screen", () => {
  const { app, screen } = mount(120, 30)
  for (let index = 0; index < 9; index++) {
    app.press("down")
  }
  const shown = screen()
  assert.match(shown, placed(10))
  assert.match(shown, /Dashboard +A live dashboard/)
  assert.match(shown, /DASHBOARDS/)
  app.press("end")
  assert.match(screen(), /GAMES/)
  assert.doesNotMatch(screen(), /GRAPHICS/)
})

test("typing filters the list, and matches letters that aren't next to each other", () => {
  const { app, launcher, screen } = mount(120, 40)
  app.type("glo")
  let shown = screen()
  assert.match(shown, /\/ glo/)
  assert.match(shown, /1 match/)
  assert.match(shown, /Globe +A globe in braille dots/)
  assert.doesNotMatch(shown, /GRAPHICS/)
  assert.doesNotMatch(shown, /Fireworks/)
  app.press("backspace")
  app.press("backspace")
  app.press("backspace")
  assert.match(screen(), /GRAPHICS/)
  app.type("agch")
  shown = screen()
  assert.match(shown, / ▌ Agent chat/)
  app.press("enter")
  assert.equal(launcher.result(), "agent-chat")
})

test("a filter puts a title's match before a match in a description", () => {
  const { app, screen } = mount(120, 40)
  app.type("chat")
  const lines = app.screen()
  assert.ok(rowWith(lines, "Chat  ") < rowWith(lines, "Hello  "))
  assert.match(screen(), /Agent chat/)
  // The letters matched in a title are drawn in the theme's primary color.
  const row = rowWith(lines, "Chat  ")
  assert.equal(app.cell(3, row).fg, 4)
})

test("a filter with no match says so, and Escape clears it before it quits", () => {
  const { app, launcher, screen } = mount(120, 40)
  app.type("zzzz")
  assert.match(screen(), /No examples match\./)
  assert.match(screen(), /0\/0/)
  assert.match(screen(), /esc clear/)
  app.press("enter")
  assert.equal(launcher.result(), undefined)
  app.press("escape")
  assert.match(screen(), /GRAPHICS/)
  assert.match(screen(), /esc quit/)
  app.press("escape")
  assert.equal(launcher.result(), null)
})

test("q quits only while the filter is empty", () => {
  const { app, launcher, screen } = mount(120, 40)
  app.type("sq")
  assert.equal(launcher.result(), undefined)
  assert.match(screen(), /\/ sq/)
  app.press("ctrl+u")
  app.press("q")
  assert.equal(launcher.result(), null)
})

test("Ctrl+C quits with a filter typed", () => {
  const { app, launcher } = mount(120, 40)
  app.type("glo")
  app.press("ctrl+c")
  assert.equal(launcher.result(), null)
})

test("a narrow terminal gets one column with no detail pane", () => {
  const { app, launcher, screen } = mount(60, 20)
  const shown = screen()
  assert.match(shown, /Earth +A lit Earth with clouds/)
  assert.doesNotMatch(shown, /npx tui/)
  assert.match(shown, /^ {2}Fast terminal apps in TypeScript,$/m)
  assert.match(shown, /^ {2}compiled to native with scriptc$/m)
  assert.match(shown, placed(1))
  app.press("down")
  app.press("enter")
  assert.equal(launcher.result(), exampleList()[1]?.name)
})

test("a short terminal drops the wordmark, then the filter line and the footer", () => {
  const short = mount(100, 16)
  assert.match(short.screen(), counted("^ {2}tui +"))
  assert.doesNotMatch(short.screen(), /[▀▄█]/)
  assert.match(short.screen(), /Type to filter/)
  const tiny = mount(40, 5)
  assert.doesNotMatch(tiny.screen(), /Type to filter/)
  assert.doesNotMatch(tiny.screen(), /browse/)
  assert.match(tiny.screen(), /Earth/)
  tiny.app.type("glo")
  tiny.app.press("enter")
  assert.equal(tiny.launcher.result(), "globe")
  const none = mount(8, 2)
  assert.match(none.screen(), /Earth/)
})

test("the launcher draws at every size without leaving the screen", () => {
  for (const [columns, rows] of [
    [1, 1],
    [12, 3],
    [30, 8],
    [59, 23],
    [60, 24],
    [95, 30],
    [96, 17],
    [96, 18],
    [300, 100],
  ] as const) {
    const { app } = mount(columns, rows)
    app.type("a")
    app.press("down")
    app.press("escape")
    app.press("end")
    assert.equal(app.screen().length, rows)
  }
})

test("the selection's mark and fill move with it at once", () => {
  const { app } = mount(120, 30)
  app.input("\x1b]11;rgb:0a0a/0a0a/0a0a\x1b\\")
  const row = rowWith(app.screen(), "Earth  ")
  assert.equal(app.cell(1, row).text, "▌")
  assert.equal(app.cell(3, row).bg, "#002f62")
  app.press("down")
  // The frame the key draws has the mark on the new row and nothing left on the old one.
  assert.equal(app.cell(1, row).text, " ")
  assert.equal(app.cell(3, row).bg, "default")
  assert.equal(app.cell(1, row + 1).text, "▌")
  assert.equal(app.cell(3, row + 1).bg, "#002f62")
  for (let x = 0; x < 44; x++) {
    assert.doesNotMatch(app.cell(x, row).text, /[▁▂▃▄▅▆▇█]/)
  }
})

test("the wordmark is Geist Pixel's letters where there are rows for them", () => {
  // The left column is 45 columns beside the preview, and the whole screen without it.
  assert.equal(headerFor(45, 40).pixels?.length, 20)
  assert.equal(headerFor(45, 30).pixels?.length, 10)
  assert.equal(headerFor(80, 24).pixels?.length, 10)
  assert.equal(headerFor(60, 20).pixels?.length, 10)
  assert.equal(headerFor(40, 15).pixels, null)
  assert.deepEqual(headerFor(45, 40).tagline, [
    "Fast terminal apps in TypeScript,",
    "compiled to native with scriptc",
  ])
  // Too long for one line, it breaks at its comma, not before its last words.
  assert.deepEqual(headerFor(60, 20).tagline, headerFor(45, 40).tagline)
  assert.deepEqual(headerFor(80, 24).tagline, [
    "Fast terminal apps in TypeScript, compiled to native with scriptc",
  ])
  assert.equal(headerFor(45, 40).rows, 16)
  assert.equal(headerFor(80, 24).rows, 10)
  const { app } = mount(140, 40)
  const lines = app.screen()
  // The i's dot, the t's bar and the feet, two pixels to a cell.
  assert.equal(lines[1]?.slice(0, 34).trimEnd(), "                             ██")
  assert.equal(lines[3]?.slice(0, 34).trimEnd(), "  ▄▄██▄▄▄▄   ▄▄      ▄▄   ▄▄▄▄▄")
  assert.equal(lines[8]?.slice(0, 34).trimEnd(), "    ██       ██      ██      ██")
  assert.equal(lines[9]?.slice(0, 34).trimEnd(), "    ▀█▄▄▄▄   ▀██▄▄▄▄▀██   ▄▄▄██▄▄▄")
  assert.equal(lines[10]?.slice(0, 34).trimEnd(), "      ▀▀▀▀     ▀▀▀▀  ▀▀   ▀▀▀▀▀▀▀▀")
  // The tagline and the version are under it, starting at its left edge.
  assert.match(lines[12] ?? "", /^ {2}Fast terminal apps in TypeScript,/)
  assert.match(lines[13] ?? "", /^ {2}compiled to native with scriptc/)
  assert.match(lines[14] ?? "", counted("^ {2}"))
  // The right column starts at the top of the screen, beside the wordmark.
  assert.match(lines[1] ?? "", /██ +Earth$/)
  const small = mount(100, 30).app.screen()
  assert.equal(small[1]?.slice(0, 18).trimEnd(), "   █           ▀")
  assert.equal(small[2]?.slice(0, 18).trimEnd(), "  ▀█▀▀  █   █  ▀█")
  assert.equal(small[5]?.slice(0, 18).trimEnd(), "    ▀▀   ▀▀▀▀  ▀▀▀")
})

test("the wordmark's light crosses it once, then the launcher draws only on a change", () => {
  const { app } = mount(140, 40)
  assert.equal(app.frame.animating, true)
  let lit = 0
  for (let frame = 0; frame < 120; frame++) {
    app.advance(16)
    for (let x = 2; x < 34; x++) {
      if (app.cell(x, 3).fg === 4) {
        lit++
      }
    }
  }
  assert.ok(lit > 0, "no cell of the wordmark was lit")
  assert.equal(app.frame.animating, false)
  assert.equal(app.cell(4, 3).text, "█")
  assert.equal(app.cell(4, 3).fg, "default")
})

test("the colors are Geist's for a dark or a light background, once the terminal says which", () => {
  assert.equal(backgroundOf("11;rgb:1010/1212/1616"), "dark")
  assert.equal(backgroundOf("11;rgb:ffff/ffff/ffff"), "light")
  assert.equal(backgroundOf("11;rgb:ff/ff/ff"), "light")
  assert.equal(backgroundOf("10;rgb:ffff/ffff/ffff"), null)
  assert.equal(backgroundOf("11;?"), null)
  const { app } = mount(120, 30)
  const row = rowWith(app.screen(), "Earth  ")
  // Until then, the terminal's own palette and attributes.
  assert.equal(app.cell(3, row).bg, "default")
  assert.equal(app.cell(3, row).fg, "default")
  assert.equal(app.cell(3, row).bold, true)
  assert.equal(app.cell(1, row).fg, 4)
  assert.equal(app.cell(3, row + 1).dim, false)
  assert.equal(app.cell(16, row + 1).dim, true)
  app.input("\x1b]11;rgb:0a0a/0a0a/0a0a\x1b\\")
  assert.equal(app.cell(3, row).bg, "#002f62")
  assert.equal(app.cell(3, row).fg, "#ededed")
  assert.equal(app.cell(1, row).fg, "#0071f6")
  assert.equal(app.cell(3, row - 1).fg, "#ff518d")
  assert.equal(app.cell(3, row + 1).fg, "#ededed")
  assert.equal(app.cell(16, row + 1).fg, "#a1a1a1")
  assert.equal(app.cell(16, row + 1).dim, false)
  app.input("\x1b]11;rgb:ffff/ffff/ffff\x1b\\")
  assert.equal(app.cell(3, row).bg, "#e0efff")
  assert.equal(app.cell(3, row).fg, "#171717")
  assert.equal(app.cell(1, row).fg, "#0070f7")
  assert.equal(app.cell(3, row - 1).fg, "#c41562")
  assert.equal(app.cell(16, row + 1).fg, "#4c4c4c")
  // A terminal with few colors keeps its own.
  const few = mount(120, 30, { colors: "16" })
  few.app.input("\x1b]11;rgb:0a0a/0a0a/0a0a\x1b\\")
  assert.equal(few.app.cell(3, row).bg, "default")
  assert.equal(few.app.cell(1, row).fg, 4)
})

test("the wheel scrolls the list and leaves the selection where it is", () => {
  const { app, screen } = mount(120, 30)
  assert.match(screen(), /GRAPHICS/)
  const lines = app.screen()
  const first = rowWith(lines, "GRAPHICS")
  for (let turn = 0; turn < 3; turn++) {
    app.wheel(10, first + 4, "down")
  }
  // Three rows up: the group's name and two examples are off the top.
  assert.equal(app.screen()[first]?.trim().startsWith("Fluid"), true)
  assert.doesNotMatch(screen(), /GRAPHICS/)
  assert.match(screen(), placed(1))
  assert.ok(screen().includes("npx tui earth"))
  // It stops at the list's end, and at its start.
  for (let turn = 0; turn < 200; turn++) {
    app.wheel(10, first + 4, "down")
  }
  assert.match(screen(), /Shooter +A first-person shooter/)
  assert.equal(app.screen()[first + 1]?.includes("Shooter"), false)
  for (let turn = 0; turn < 200; turn++) {
    app.wheel(10, first + 4, "up")
  }
  assert.equal(app.screen()[first]?.trim(), lines[first]?.trim())
  // Over the preview pane, the header or the footer it does nothing.
  const before = screen()
  app.wheel(80, first + 4, "down")
  app.wheel(10, 1, "down")
  app.wheel(10, 29, "down")
  assert.equal(screen(), before)
  // A key brings the list back to the selection.
  for (let turn = 0; turn < 30; turn++) {
    app.wheel(10, first + 4, "down")
  }
  assert.doesNotMatch(screen(), /Earth +A lit Earth/)
  app.press("down")
  assert.match(screen(), placedOn("fireworks"))
  assert.match(screen(), /▌ Fireworks/)
})

test("a click selects a row, and a second click soon after runs it", () => {
  let now = 0
  const { app, launcher, screen } = mount(120, 30, { clock: () => now })
  const lines = app.screen()
  const fluid = rowWith(lines, "Fluid  ")
  app.click(20, fluid)
  assert.match(screen(), placedOn("fluid"))
  assert.match(screen(), /▌ Fluid/)
  assert.equal(launcher.result(), undefined)
  // A second click long after the first is a click of its own.
  now += 2000
  app.click(20, fluid)
  assert.equal(launcher.result(), undefined)
  // A click on another row selects it instead.
  now += 100
  app.click(5, fluid + 1)
  assert.match(screen(), /▌ Globe/)
  assert.equal(launcher.result(), undefined)
  // Clicks on a group's name, the preview pane and the footer do nothing.
  app.click(5, rowWith(lines, "GRAPHICS"))
  app.click(80, fluid)
  app.click(5, 29)
  assert.match(screen(), placedOn("globe"))
  assert.equal(launcher.result(), undefined)
  app.click(5, fluid + 1)
  now += 150
  app.click(5, fluid + 1)
  assert.equal(launcher.result(), "globe")
})

test("a click selects the row the wheel scrolled to", () => {
  const { app, screen } = mount(120, 30)
  const first = rowWith(app.screen(), "GRAPHICS")
  for (let turn = 0; turn < 12; turn++) {
    app.wheel(10, first + 2, "down")
  }
  const row = rowWith(app.screen(), "Graph  ")
  app.click(4, row)
  assert.match(screen(), /▌ Graph/)
  assert.match(screen(), placedOn("graph"))
  // The list stays where the wheel left it.
  assert.equal(rowWith(app.screen(), "Graph  "), row)
})

test("the launcher fits each size, and a resize while it runs", () => {
  const { app, screen } = mount(140, 40)
  app.press("down")
  app.press("down")
  const sizes = [
    [140, 40],
    [100, 30],
    [80, 24],
    [60, 20],
    [40, 15],
    [140, 40],
  ] as const
  for (const [columns, rows] of sizes) {
    app.resize(columns, rows)
    const lines = app.screen()
    assert.equal(lines.length, rows)
    const shown = lines.join("\n")
    // The selection is kept and on the screen, with its mark.
    assert.match(shown, /▌ Fluid +Ink in a fluid, stirred/, `${columns}x${rows}`)
    assert.match(shown, placedOn("fluid"), `${columns}x${rows}`)
    // Two panes from 96 columns, one below; the wordmark only where there are rows for it.
    assert.equal(shown.includes("npx tui fluid"), columns >= 96, `${columns}x${rows}`)
    assert.equal(/[▀▄█]/.test(lines.slice(0, 6).join("")), rows >= 20, `${columns}x${rows}`)
    assert.match(shown, /Type to filter/, `${columns}x${rows}`)
    assert.match(shown, /↑↓ browse/, `${columns}x${rows}`)
    // Nothing is drawn over anything else: each example's title starts its own row.
    for (const line of lines) {
      assert.ok(!/\S {2}▌/.test(line), `${columns}x${rows}: ${line}`)
    }
  }
  assert.match(screen(), /Fast terminal apps in TypeScript,/)
})

test("the launcher comes back where it was left", async () => {
  const session: LauncherSession = { selected: "", query: "", shown: 0 }
  const first = mount(120, 40, { session })
  first.app.type("glo")
  first.app.press("enter")
  assert.equal(first.launcher.result(), "globe")
  assert.deepEqual(session, { selected: "globe", query: "glo", shown: 1 })
  const second = mount(120, 40, { session })
  assert.match(second.screen(), /\/ glo/)
  assert.match(second.screen(), /1\/1/)
  // The wordmark's light is for the first showing only.
  assert.equal(second.app.frame.animating, false)
  const kept: LauncherSession = { selected: "hello", query: "", shown: 1 }
  const third = mount(120, 40, { session: kept })
  third.app.press("enter")
  assert.equal(third.launcher.result(), "hello")

  const seen: string[] = []
  let mounts = 0
  await runLauncher(
    exampleList(),
    async (_examples, shared) => {
      seen.push(`${shared.selected}|${shared.shown}`)
      shared.selected = "table"
      shared.shown++
      return mounts++ === 0 ? "table" : null
    },
    async () => {},
  )
  assert.deepEqual(seen, ["|0", "table|1"])
})

test("a fuzzy match takes letters in order and scores close ones higher", () => {
  assert.equal(fuzzyMatch("Globe", "xyz"), null)
  assert.equal(fuzzyMatch("Globe", "eb"), null)
  assert.deepEqual(fuzzyMatch("Agent chat", "agch")?.positions, [0, 1, 6, 7])
  assert.deepEqual(fuzzyMatch("Globe", "GLO")?.positions, [0, 1, 2])
  assert.deepEqual(fuzzyMatch("anything", "")?.positions, [])
  const start = fuzzyMatch("Shader", "sha")
  const spread = fuzzyMatch("Smooth and aligned", "sha")
  assert.ok(start && spread && start.score > spread.score)
  // The best place to start isn't always the first.
  assert.deepEqual(fuzzyMatch("a cat chat", "chat")?.positions, [6, 7, 8, 9])
})

test("an example's header rows come from the manifest", () => {
  // One row unless the manifest says otherwise; none where the first row is content.
  assert.equal(describe("dashboard").header, 1)
  assert.equal(describe("logs").header, 2)
  assert.equal(describe("table").header, 0)
  assert.equal(describe("not-in-the-manifest").header, 1)
})

test("a screen counts as painted once something shows on it", () => {
  const screen = createScreen(10, 3)
  // Switching screens, clearing and moving the cursor show nothing yet.
  screen.write("\x1b[?1049h\x1b[2J\x1b[H\x1b[?25l   ")
  assert.ok(screen.writes > 0)
  assert.equal(screen.painted, false)
  screen.write("\x1b[44m\x1b[2J")
  assert.equal(screen.painted, true)
  const text = createScreen(10, 3)
  text.write("\x1b[2Jhi")
  assert.equal(text.painted, true)
})

test("a screen keeps what a renderer writes to a terminal", () => {
  const styles = createStyles()
  const cells = createCells(24, 4)
  const bold = styles.style({ fg: "#3366cc", bg: 4, bold: true, underline: true })
  write(cells, 0, 0, "Plain text", 0)
  write(cells, 2, 1, "bold 日本 👩‍💻", bold)
  write(cells, 0, 3, "▀", styles.rgb(0xff0000, 0x0000ff))
  const renderer = createRenderer(styles, { colors: "truecolor" })
  const screen = createScreen(24, 4)
  assert.equal(screen.writes, 0)
  const bytes = renderer.render(cells, null).slice()
  // In pieces, as a pipe delivers them: a sequence or a character can be cut anywhere.
  for (let at = 0; at < bytes.length; at += 7) {
    screen.write(bytes.subarray(at, at + 7))
  }
  assert.ok(screen.writes > 0)
  assert.ok(screen.painted)
  assert.equal(screen.row(0), "Plain text")
  assert.equal(screen.row(1), "  bold 日本 👩‍💻")
  assert.equal(screen.row(3), "▀")

  const app = createTestApp({
    columns: 30,
    rows: 6,
    view: (frame) => screen.draw(frame.cells, frame.styles, { x: 3, y: 1, columns: 24, rows: 4 }),
  })
  assert.equal(app.screen()[1], "   Plain text")
  assert.equal(app.screen()[2], "     bold 日本 👩‍💻")
  const cell = app.cell(5, 2)
  assert.deepEqual(
    [cell.text, cell.fg, cell.bg, cell.bold, cell.underline, cell.dim],
    ["b", "#3366cc", 4, true, true, false],
  )
  assert.equal(app.cell(3, 4).fg, "#ff0000")
  assert.equal(app.cell(3, 4).bg, "#0000ff")

  // Drawn from its second row, the screen's first row is left out.
  const below = createTestApp({
    columns: 30,
    rows: 6,
    view: (frame) =>
      screen.draw(frame.cells, frame.styles, { x: 3, y: 1, columns: 24, rows: 3 }, 1),
  })
  assert.equal(below.screen()[1], "     bold 日本 👩‍💻")
  assert.equal(below.cell(3, 3).fg, "#ff0000")
  assert.equal(below.screen()[4], "")

  // The next frame changes two cells: the screen takes the difference.
  write(cells, 0, 0, "Plane", 0)
  screen.write(renderer.render(cells, null))
  assert.equal(screen.row(0), "Plane text")
})

/** A ten-column screen that took `first` and then `second`, a cluster at either end whole. */
function screenWritten(first: string, second: string) {
  const screen = createScreen(10, 2)
  screen.write(first)
  screen.write(second)
  screen.end()
  return screen
}

test("a screen takes both halves of a wide character it writes over", () => {
  // Writing over either half of 中 leaves a space where the other half was.
  assert.equal(screenWritten("中B", "\x1b[1GA").row(0), "A B")
  assert.equal(screenWritten("中B", "\x1b[1;2HA").row(0), " AB")
  // Its cluster goes with it when the wide character is one of several code points.
  assert.equal(screenWritten("👩‍💻B", "\x1b[1GA").row(0), "A B")
  assert.equal(screenWritten("👩‍💻B", "\x1b[1;2HA").row(0), " AB")
  // A wide character written over another's left half clears the right half too.
  assert.equal(screenWritten("A中Z", "\x1b[1G中").row(0), "中 Z")

  // Erasing one half erases the other: what's left never keeps half a character.
  assert.equal(screenWritten("中B", "\x1b[1;2H\x1b[1X").row(0), "  B")
  assert.equal(screenWritten("A中B", "\x1b[1;2H\x1b[1X").row(0), "A  B")
  assert.equal(screenWritten("中中B", "\x1b[1;3H\x1b[1K").row(0), "    B")
  assert.equal(screenWritten("中B", "\x1b[1;2H\x1b[K").row(0), "")

  // The cells it draws to keep each character's width: a lone half leaves stale cells behind.
  const cells = createCells(10, 2)
  write(cells, 0, 0, "XXXXXXXXXX", 0)
  screenWritten("中B", "\x1b[1;2HA").draw(cells, createStyles(), {
    x: 0,
    y: 0,
    columns: 10,
    rows: 2,
  })
  assert.deepEqual(
    [rowText(cells, 0), Array.from(cells.widths.slice(0, 3))],
    [" AB       ", [1, 1, 1]],
  )
})

/** 中 in bold red, then `second`, drawn onto a row of unstyled cells: a style left behind shows. */
function erasedInto(second: string) {
  const cells = createCells(10, 2)
  write(cells, 0, 0, "XXXXXXXXXX", 0)
  screenWritten("\x1b[1;41m中\x1b[0mB", second).draw(cells, createStyles(), {
    x: 0,
    y: 0,
    columns: 10,
    rows: 2,
  })
  return { row: rowText(cells, 0), styles: Array.from(cells.styles.slice(0, 2)) }
}

test("a screen erases the styles of both halves of a wide character", () => {
  // Either half erased is both: the half not named loses its bold red background with its text.
  assert.deepEqual(erasedInto("\x1b[1;2H\x1b[1X"), { row: "  B       ", styles: [0, 0] })
  assert.deepEqual(erasedInto("\x1b[1;1H\x1b[1X"), { row: "  B       ", styles: [0, 0] })

  // The background the erasing happens in covers both cells, as it covers any other cell.
  const blue = erasedInto("\x1b[1;2H\x1b[44m\x1b[1X")
  assert.notEqual(blue.styles[0], 0, "the erase's own background is drawn")
  assert.equal(blue.styles[1], blue.styles[0], "both halves are erased into it")
})

test("a wide character on a one-column screen keeps the cluster below it", () => {
  // One column wide, a wide character always wraps, so it writes over the row below its own:
  // the row after that keeps what it had.
  const screen = createScreen(1, 3)
  screen.write("\x1b[3;1He\u0301")
  screen.end()
  assert.equal(screen.row(2), "e\u0301", "the cluster is on the last row")
  screen.write("\x1b[1;1H中")
  screen.end()
  assert.deepEqual(
    [0, 1, 2].map((row) => screen.row(row)),
    ["", "中", "e\u0301"],
  )
})

test("a screen moves, erases, wraps and scrolls as a terminal does", () => {
  const screen = createScreen(10, 3)
  screen.write("one\ntwo\r\nthree")
  assert.deepEqual([screen.row(0), screen.row(1), screen.row(2)], ["one", "two", "three"])
  screen.write("\nfour")
  assert.deepEqual([screen.row(0), screen.row(1), screen.row(2)], ["two", "three", "four"])
  screen.write("\x1b[1;1H\x1b[K\x1b[2;3H\x1b[1K\x1b[3;1Hab\x1b[5Gcd\x1b[A!")
  assert.deepEqual([screen.row(0), screen.row(1), screen.row(2)], ["", "   ee !", "aburcd"])
  screen.write("\x1b[2J\x1b[H0123456789ab")
  assert.deepEqual([screen.row(0), screen.row(1)], ["0123456789", "ab"])
  // Modes, titles, links and the clipboard are left out, with what follows kept.
  screen.write(
    "\x1b[?1049h\x1b[?25l\x1b]0;title\x07\x1b]8;;https://tui-sdk.dev\x1b\\link\x1b]8;;\x1b\\",
  )
  screen.write("\x1b[>1u\x1b[?2026h\x1b_Gpayload\x1b\\!")
  assert.equal(screen.row(0), "link!")
  // A sequence that never ends is dropped when the app does.
  screen.write("\x1b[2;1Hend\x1b[38;2;1")
  screen.end()
  assert.equal(screen.row(1), "end")
})

test("the preview pane shows the selected example running", async () => {
  const { app, launcher, screen } = mount(120, 40, { preview: true })
  try {
    app.type("table")
    // The pane has the example's name and nothing about whether it runs yet.
    assert.match(screen(), /╭─ Table ─+╮/)
    const deadline = Date.now() + 20000
    while (!/unit tests +failed/.test(screen()) && Date.now() < deadline) {
      // oxlint-disable-next-line no-await-in-loop
      await new Promise((resolve) => setTimeout(resolve, 50))
    }
    const shown = screen()
    assert.match(shown, /│Step +Status +Took/)
    assert.match(shown, /unit tests +failed/)
    assert.match(shown, /╭─ Table ─+╮/)
    assert.doesNotMatch(shown, /live|starting/)
    assert.ok(shown.includes("npx tui init my-app --example table"))
    // An example's header row is left out: the pane starts with the row under it.
    app.press("escape")
    app.type("trace")
    // Until the next example draws, the pane keeps the last frame of the one before, with its
    // name: the name and the picture change together.
    assert.match(screen(), /╭─ Table ─+╮/)
    assert.match(screen(), /unit tests +failed/)
    while (!/│ edge +█/.test(screen()) && Date.now() < deadline) {
      // oxlint-disable-next-line no-await-in-loop
      await new Promise((resolve) => setTimeout(resolve, 50))
    }
    assert.match(screen(), /│ edge +█/)
    assert.match(screen(), /╭─ Trace ─+╮/)
    assert.doesNotMatch(screen(), /│ trace GET/)
  } finally {
    launcher.close()
  }
  // Closed, it starts no example again, whatever is drawn after.
  app.press("down")
  await new Promise((resolve) => setTimeout(resolve, 400))
  assert.doesNotMatch(screen(), /╭─/)
  assert.match(screen(), /Uses /)
})
