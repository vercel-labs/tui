import assert from "node:assert/strict"
import { test } from "node:test"
import v8 from "node:v8"
import vm from "node:vm"
import { createFrame, type Frame } from "../src/app/frame.ts"
import { type Cells, createCells } from "../src/cells/cells.ts"
import { createRenderer } from "../src/cells/renderer.ts"
import { createStyles, type Styles } from "../src/cells/style.ts"
import {
  Button,
  CheckboxGroup,
  createTestApp,
  runApp,
  text,
  type TerminalInput,
  type TerminalOutput,
} from "../src/index.ts"

const decoder = new TextDecoder()
const bytesOf = (bytes: Uint8Array) => decoder.decode(bytes)

/** A block of cells `columns` wide, each line written at the start of a row. */
function block(styles: Styles, columns: number, lines: string[], style = 0): Cells {
  const cells = createCells(columns, lines.length)
  const frame = createFrame(cells, styles, () => {})
  for (let y = 0; y < lines.length; y++) {
    text(frame, 0, y, lines[y] ?? "", style)
  }
  return cells
}

/** A button drawn at the top left of a frame, on the surface it rests on. */
function button(frame: Frame) {
  Button.Root(frame, { id: "ok", label: "OK" }, (root) =>
    Button.Content(root, { x: 0, y: 0, columns: 10, rows: 1 }),
  )
}

/** A terminal that keeps what it was written, as an inline app needs one. */
function fakeTerminal(columns = 20, rows = 6) {
  const written: string[] = []
  const listeners: ((chunk: Uint8Array) => void)[] = []
  const output: TerminalOutput = {
    isTTY: true,
    columns,
    rows,
    write(bytes) {
      written.push(typeof bytes === "string" ? bytes : bytesOf(bytes))
      return true
    },
    on() {
      return output
    },
    off() {
      return output
    },
  }
  const input: TerminalInput = {
    isTTY: true,
    setRawMode() {
      return input
    },
    on(_event, listener) {
      listeners.push(listener)
      return input
    },
    off() {
      return input
    },
    resume() {
      return input
    },
    pause() {
      return input
    },
  }
  return {
    input,
    output,
    text: () => written.join(""),
    send: (value: string) => {
      for (const listener of listeners) {
        listener(new TextEncoder().encode(value))
      }
    },
  }
}

test("the inline renderer prints a block above the frame, inside the frame's update", () => {
  const styles = createStyles()
  const renderer = createRenderer(styles, { inline: true })
  const frame = block(styles, 12, ["frame"])
  renderer.render(frame)
  const red = styles.style({ fg: "#ff0000" })
  renderer.print(block(styles, 12, ["one", "two"], red))
  const drawn = bytesOf(renderer.render(frame))
  assert.ok(drawn.startsWith("\x1b[?2026h"), "the block is drawn in a synchronized update")
  assert.ok(drawn.endsWith("\x1b[?2026l"))
  const one = drawn.indexOf("one")
  const two = drawn.indexOf("two")
  const prompt = drawn.indexOf("frame")
  assert.ok(one >= 0, "the block's first line is drawn")
  assert.ok(two > one, "then its second")
  assert.ok(prompt > two, "and the frame after them")
  assert.ok(drawn.slice(one + 3).startsWith("\x1b[0m\r\n"), "each line ends in a newline")
  // The block is drawn once: the next frame has nothing of it.
  const after = bytesOf(renderer.render(frame))
  assert.ok(!after.includes("one"))
  assert.ok(!after.includes("two"))
})

test("a full-screen renderer has no scrollback to print into", () => {
  const styles = createStyles()
  const renderer = createRenderer(styles)
  const frame = block(styles, 12, ["full"])
  renderer.render(frame)
  renderer.print(block(styles, 12, ["gone"], styles.style({ fg: "#00ff00" })))
  const drawn = bytesOf(renderer.render(frame))
  assert.ok(!drawn.includes("gone"))
})

test("an inline app prints above its frame and draws below it", () => {
  const stream = fakeTerminal(20, 6)
  const app = runApp({
    output: stream.output,
    input: stream.input,
    rows: 2,
    view: (frame) => {
      text(frame, 0, 0, "typed")
      text(frame, 0, 1, "second")
    },
  })
  try {
    const printed = app.print(1, (frame) => text(frame, 0, 0, "printed"))
    assert.equal(printed, true)
    const written = stream.text()
    const at = written.indexOf("printed")
    assert.ok(at >= 0, "the printed line is written")
    assert.ok(written.indexOf("\x1b[0m\r\n", at) > at, "and ends in a newline")
    assert.ok(written.indexOf("typed", at) > at, "the frame is drawn under it")
    assert.ok(written.indexOf("second", at) > at)
  } finally {
    app.stop()
  }
})

test("an inline app's rows change while it runs", () => {
  const stream = fakeTerminal(20, 6)
  const app = runApp({
    output: stream.output,
    input: stream.input,
    rows: 1,
    view: (frame) => {
      for (let y = 0; y < frame.rect.rows; y++) {
        text(frame, 0, y, `row ${y}`)
      }
    },
  })
  try {
    assert.equal(app.frame.rect.rows, 1)
    assert.deepEqual(app.screen(), ["row 0"])
    assert.equal(app.setRows(3), true)
    assert.equal(app.frame.rect.rows, 3)
    assert.deepEqual(app.screen(), ["row 0", "row 1", "row 2"])
    // Up to the screen's rows, never past them.
    app.setRows(50)
    assert.equal(app.frame.rect.rows, 6)
    app.setRows(1)
    assert.equal(app.frame.rect.rows, 1)
  } finally {
    app.stop()
  }
})

test("a full-screen app has no scrollback and takes the screen's rows", () => {
  const stream = fakeTerminal(20, 6)
  const app = runApp({
    output: stream.output,
    input: stream.input,
    view: (frame) => text(frame, 0, 0, "full"),
  })
  try {
    const before = stream.text().length
    assert.equal(
      app.print(1, (frame: Frame) => text(frame, 0, 0, "nope")),
      false,
    )
    assert.equal(app.setRows(2), false)
    assert.equal(stream.text().length, before)
    assert.equal(app.frame.rect.rows, 6)
  } finally {
    app.stop()
  }
})

test("a printed component draws on the app's surface, as the frame does", () => {
  const stream = fakeTerminal(24, 6)
  let showsButton = true
  const app = runApp({
    output: stream.output,
    input: stream.input,
    colors: "truecolor",
    rows: 2,
    view: (frame) => (showsButton ? button(frame) : text(frame, 0, 0, "frame")),
  })
  try {
    // The terminal says what its background is: an "auto" surface is a tint of it.
    stream.send("\x1b]11;rgb:1010/1010/1010\x1b\\")
    app.settle()
    const shades = stream.text().match(/48;2;[0-9]+;[0-9]+;[0-9]+/g) ?? []
    assert.ok(shades.length > 0, "the frame draws its surface")
    const shade = shades[shades.length - 1] ?? ""
    // The frame rests nothing on the surface now, so only the block can draw it.
    showsButton = false
    app.settle()
    const before = stream.text().length
    app.print(1, button)
    const printed = stream.text().slice(before)
    assert.ok(
      printed.includes(shade),
      `the printed block draws the frame's surface, ${shade}: ${printed}`,
    )
  } finally {
    app.stop()
  }
})

test("printing a component over and over does not keep its frames", () => {
  // The gc hook is a Node.js flag's global, not part of the typed program.
  v8.setFlagsFromString("--expose-gc")
  const collect = vm.runInNewContext("gc") as () => void
  const app = createTestApp({
    columns: 40,
    rows: 2,
    view: (frame) => text(frame, 0, 0, "> "),
  })
  const items = [
    { value: "a", label: "A" },
    { value: "b", label: "B" },
  ]
  const print = () =>
    app.print(2, (frame) => {
      CheckboxGroup.Root(frame, { items }, (root) => CheckboxGroup.Content(root, frame.rect))
      text(frame, 0, 0, "printed")
    })
  print()
  collect()
  const before = process.memoryUsage().heapUsed
  for (let count = 0; count < 2000; count++) {
    print()
  }
  collect()
  const growth = process.memoryUsage().heapUsed - before
  assert.ok(growth < 4 * 1024 * 1024, `retained ${(growth / 1024 / 1024).toFixed(1)} MiB`)
})

test("the test app keeps what it printed as its scrollback", () => {
  const app = createTestApp({
    columns: 16,
    rows: 2,
    view: (frame) => text(frame, 0, 0, "prompt"),
  })
  assert.deepEqual(app.scrollback(), [])
  app.print(2, (frame) => {
    text(frame, 0, 0, "you")
    text(frame, 0, 1, "me")
  })
  assert.deepEqual(app.scrollback(), ["you", "me"])
  assert.deepEqual(app.screen(), ["prompt", ""])
  // A block's blank rows at the end are its room, not its text.
  app.print(3, (frame) => text(frame, 0, 1, "late"))
  assert.deepEqual(app.scrollback(), ["you", "me", "", "late"])
})
