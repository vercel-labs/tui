import assert from "node:assert/strict"
import { test } from "node:test"
import {
  createCells,
  createRenderer,
  createStyles,
  createTestApp,
  runApp,
  type TerminalInput,
  type TerminalOutput,
  text,
  write,
} from "../src/index.ts"

const decode = (bytes: Uint8Array) => Buffer.from(bytes).toString("utf8")

test("inline, printed rows go above the frame, which starts again under them, drawn whole", () => {
  const renderer = createRenderer(createStyles(), { inline: true })
  const frame = createCells(10, 2)
  write(frame, 0, 0, "prompt")
  renderer.render(frame, { x: 6, y: 0 })
  const printed = createCells(10, 2)
  write(printed, 0, 0, "one")
  write(printed, 0, 1, "two")
  renderer.print(printed)
  const out = decode(renderer.render(frame))
  // Up to the frame's first row, cleared down, the rows, the line under them, then the frame.
  assert.match(out, /^\x1b\[\?2026h\x1b\[\?25l\x1b\[1G\x1b\[0m\x1b\[J/)
  const one = out.indexOf("one")
  const two = out.indexOf("two")
  const prompt = out.indexOf("prompt")
  assert.ok(one > 0 && two > one && prompt > two, out)
  assert.ok(out.slice(two, prompt).includes("\r\n\x1b[0m\x1b[J"), "the frame starts afresh")
  assert.ok(out.endsWith("\x1b[?2026l"), "in one update")
  // Printed once: the next frame draws only what changed.
  write(frame, 0, 0, "Prompt")
  assert.doesNotMatch(decode(renderer.render(frame)), /one|two/)
})

test("inline, a printed block taller than the screen goes into the scrollback whole", () => {
  const renderer = createRenderer(createStyles(), { inline: true })
  const frame = createCells(10, 2)
  write(frame, 0, 0, "prompt")
  renderer.render(frame)
  const printed = createCells(10, 30)
  for (let y = 0; y < 30; y++) {
    write(printed, 0, y, `row ${y}`)
  }
  renderer.print(printed)
  const out = decode(renderer.render(frame))
  const start = out.indexOf("row")
  // Where the frame starts afresh under the rows.
  const end = out.indexOf("\x1b[J", start)
  // Each row on a line of its own, in order, each ending in a newline that scrolls the screen;
  // nothing moves the cursor up, which would stop at the screen's top and draw over rows.
  // Style resets aside, which start and end each row.
  const lines = out.slice(start, end).replaceAll("\x1b[0m", "").split("\r\n")
  for (let y = 0; y < 30; y++) {
    assert.ok(lines[y]?.startsWith("row") && lines[y]?.endsWith(`G${y}`), `row ${y}`)
  }
  assert.doesNotMatch(out.slice(start, end), /\x1b\[\d*A/)
})

test("inline, each printed row writes its style again after the reset that ends the row above", () => {
  const styles = createStyles()
  const renderer = createRenderer(styles, { inline: true, colors: "16" })
  const frame = createCells(10, 1)
  renderer.render(frame)
  const printed = createCells(10, 2)
  const red = styles.style({ fg: 1 })
  write(printed, 0, 0, "one", red)
  write(printed, 0, 1, "two", red)
  renderer.print(printed)
  const out = decode(renderer.render(frame))
  const [first, second] = out.split("\r\n")
  const sgr = /\x1b\[[\d;]*31[\d;]*m/
  assert.match(first ?? "", sgr, "the first row is red")
  assert.match(second ?? "", sgr, "so is the second, after the reset")
})

test("full screen, the renderer has no scrollback to print into", () => {
  const renderer = createRenderer(createStyles())
  const frame = createCells(10, 1)
  renderer.render(frame)
  const printed = createCells(10, 1)
  write(printed, 0, 0, "lost")
  renderer.print(printed)
  assert.doesNotMatch(decode(renderer.render(frame)), /lost/)
})

function terminal(columns: number, rows: number, isTTY = true) {
  const written: string[] = []
  const output: TerminalOutput = {
    isTTY,
    columns,
    rows,
    write(bytes) {
      written.push(typeof bytes === "string" ? bytes : new TextDecoder().decode(bytes))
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
    isTTY: false,
    on() {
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
  return { output, input, written }
}

test("an inline app prints into the scrollback and changes its rows as it runs", () => {
  const { output, input, written } = terminal(20, 10)
  let drawn = 0
  const app = runApp({
    output,
    input,
    rows: 1,
    view: (frame) => {
      drawn = frame.rect.rows
      text(frame, 0, 0, "> ")
    },
  })
  try {
    assert.equal(
      app.print(1, (frame) => text(frame, 0, 0, "said")),
      true,
    )
    assert.equal(app.setRows(3), true)
    app.settle()
    assert.equal(drawn, 3)
    const all = written.join("")
    assert.ok(all.indexOf("said") < all.lastIndexOf(">"), all)
    assert.equal(app.setRows(50), true)
    app.settle()
    assert.equal(drawn, 10, "up to the screen's rows")
  } finally {
    app.stop()
  }
})

test("a plain app writes printed rows as text, blank ones included", () => {
  const { output, input, written } = terminal(20, 10, false)
  const app = runApp({ output, input, rows: 1, view: (frame) => text(frame, 0, 0, "> ") })
  try {
    const before = written.join("").length
    assert.equal(
      app.print(3, (frame) => {
        text(frame, 0, 0, "a")
        text(frame, 0, 2, "c")
      }),
      true,
    )
    // A blank separator is a row too.
    assert.equal(
      app.print(1, () => {}),
      true,
    )
    assert.equal(written.join("").slice(before), "a\n\nc\n\n")
  } finally {
    app.stop()
  }
})

test("a full-screen app has no scrollback and no rows to set", () => {
  const { output, input } = terminal(20, 5)
  const app = runApp({ output, input, view: () => {} })
  try {
    assert.equal(
      app.print(1, () => {}),
      false,
    )
    assert.equal(app.setRows(2), false)
  } finally {
    app.stop()
  }
})

test("a test app keeps what it prints as text", () => {
  const app = createTestApp({ columns: 12, rows: 2, view: (frame) => text(frame, 0, 0, "live") })
  app.print(2, (frame) => {
    text(frame, 0, 0, "first")
    text(frame, 0, 1, "second  ")
  })
  assert.deepEqual(app.scrollback(), ["first", "second"])
  assert.deepEqual(app.screen(), ["live", ""])
})
