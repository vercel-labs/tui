import assert from "node:assert/strict"
import { mock, test } from "node:test"
import {
  bindTerminal,
  definePrimitive,
  runApp,
  text,
  type TerminalInput,
  type TerminalOutput,
  capturePointer,
} from "../src/index.ts"

function fakeTerminal(columns = 40, rows = 6) {
  const written: string[] = []
  const listeners: ((chunk: Uint8Array) => void)[] = []
  const resizes: (() => void)[] = []
  let raw = false
  let width = columns
  let height = rows
  const output: TerminalOutput = {
    isTTY: true,
    get columns() {
      return width
    },
    get rows() {
      return height
    },
    write(bytes) {
      written.push(typeof bytes === "string" ? bytes : new TextDecoder().decode(bytes))
      return true
    },
    on(event, listener) {
      if (event === "resize") {
        resizes.push(listener)
      }
      return output
    },
    off() {
      return output
    },
  }
  const input: TerminalInput = {
    isTTY: true,
    setRawMode(mode) {
      raw = mode
      return input
    },
    on(event, listener) {
      if (event === "data") {
        listeners.push(listener)
      }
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
    raw: () => raw,
    text: () => written.join(""),
    send: (value: string) => {
      for (const listener of listeners) {
        listener(new TextEncoder().encode(value))
      }
    },
    setSize: (nextColumns: number, nextRows: number) => {
      width = nextColumns
      height = nextRows
    },
    resize: () => {
      for (const listener of resizes) {
        listener()
      }
    },
  }
}

test("an app draws on the stream it's given, such as stderr", () => {
  const stream = fakeTerminal(37, 5)
  const keys: string[] = []
  let width = 0
  const app = runApp({
    output: stream.output,
    input: stream.input,
    view: (frame) => {
      width = frame.rect.columns
      text(frame, 0, 0, "hello")
    },
    keys: (key) => {
      keys.push(key.text)
      return true
    },
  })
  assert.equal(width, 37, "the size comes from the stream")
  assert.equal(stream.raw(), true, "the input stream is put in raw mode")
  stream.send("x")
  app.stop()
  assert.deepEqual(keys, ["x"], "keys come from the given input stream")
  assert.equal(stream.raw(), false, "raw mode is given back")
  const drawn = stream.text()
  assert.match(drawn, /hello/)
  assert.match(drawn, /\x1b\[\?1049h/, "the alternate screen is taken")
  assert.match(drawn, /\x1b\[\?1049l/, "and given back")
})

test("a crash puts the terminal back and prints the thrown value", () => {
  const printed: string[] = []
  const exits: (number | undefined)[] = []
  const write = mock.method(process.stderr, "write", (text: string) => {
    printed.push(text)
    return true
  })
  const exit = mock.method(process, "exit", (code?: number) => {
    exits.push(code)
  })
  try {
    for (const [thrown, expected] of [
      [new Error("boom"), /Error: boom/],
      ["plain", /^plain\n$/],
      [null, /^null\n$/],
    ] as const) {
      const stream = fakeTerminal()
      const before = new Set(process.listeners("uncaughtException"))
      const terminal = bindTerminal({
        input: stream.input,
        output: stream.output,
        plain: true,
        onKey: () => {},
      })
      const crash = process
        .listeners("uncaughtException")
        .find((listener) => !before.has(listener))
      assert.ok(crash, "the terminal listens for a crash")
      try {
        crash(thrown)
      } finally {
        terminal.restore()
      }
      assert.equal(stream.raw(), false, "raw mode is given back")
      assert.match(printed.at(-1) ?? "", expected)
    }
  } finally {
    write.mock.restore()
    exit.mock.restore()
  }
  assert.deepEqual(exits, [1, 1, 1])
})

test("a lone Esc reaches the app when its deadline passes", () => {
  mock.timers.enable({ apis: ["setTimeout"] })
  const stream = fakeTerminal()
  const keys: string[] = []
  const terminal = bindTerminal({
    input: stream.input,
    output: stream.output,
    plain: true,
    onKey: (key) => keys.push(key.name),
  })
  try {
    stream.send("\x1b")
    assert.deepEqual(keys, [], "a lone Esc waits for its sequence")
    mock.timers.tick(25)
    assert.deepEqual(keys, ["escape"])
  } finally {
    terminal.restore()
    mock.timers.reset()
  }
})

test("a read that completes the sequence cancels the lone Esc deadline", () => {
  mock.timers.enable({ apis: ["setTimeout"] })
  const stream = fakeTerminal()
  const keys: string[] = []
  const terminal = bindTerminal({
    input: stream.input,
    output: stream.output,
    plain: true,
    onKey: (key) => keys.push(key.name),
  })
  try {
    stream.send("\x1b")
    mock.timers.tick(10)
    stream.send("[A")
    mock.timers.tick(20)
    assert.deepEqual(keys, ["up"])
  } finally {
    terminal.restore()
    mock.timers.reset()
  }
})

test("an app's cursor shape goes back when it stops", () => {
  const stream = fakeTerminal()
  const app = runApp({
    output: stream.output,
    input: stream.input,
    view: (frame) => {
      text(frame, 0, 0, "hi")
      frame.cursor = { x: 1, y: 0, shape: "bar" }
    },
  })
  const drawn = stream.text()
  assert.match(drawn, /\x1b\[5 q/, "the shape is written with the frame")
  app.stop()
  assert.match(stream.text().slice(drawn.length), /\x1b\[0 q/, "and given back as it stops")
})

test("a terminal focus report reaches the app's onFocusChange", () => {
  const stream = fakeTerminal()
  const seen: boolean[] = []
  const app = runApp({
    output: stream.output,
    input: stream.input,
    mouse: true,
    view: () => {},
    onFocusChange: (focused) => seen.push(focused),
  })
  stream.send("\x1b[I")
  stream.send("\x1b[I\x1b[O")
  app.stop()
  assert.deepEqual(seen, [true, true, false], "focus and blur, in order")
})

test("an escapeDelay of zero delivers a lone Esc without a timer", () => {
  mock.timers.enable({ apis: ["setTimeout"] })
  const stream = fakeTerminal()
  const names: string[] = []
  const app = runApp({
    output: stream.output,
    input: stream.input,
    view: () => {},
    keyDelays: { escapeDelay: 0 },
    keys: (key) => {
      names.push(key.alt ? `alt+${key.name}` : key.name)
      return true
    },
  })
  try {
    stream.send("\x1b")
    assert.deepEqual(names, ["escape"], "delivered with its read, before any timer")
    stream.send("a")
    assert.deepEqual(names, ["escape", "char"], "and the next key isn't Alt-held")
  } finally {
    app.stop()
    mock.timers.reset()
  }
})

test("keyDelays reaches the reader runApp makes", () => {
  mock.timers.enable({ apis: ["setTimeout"] })
  const stream = fakeTerminal()
  const names: string[] = []
  const app = runApp({
    output: stream.output,
    input: stream.input,
    view: () => {},
    keyDelays: { escapeDelay: 5, sequenceDelay: 10 },
    keys: (key) => {
      names.push(key.name)
      return true
    },
  })
  try {
    stream.send("\x1b")
    mock.timers.tick(1)
    assert.deepEqual(names, [], "a lone Esc waits for its escapeDelay")
    mock.timers.tick(4)
    assert.deepEqual(names, ["escape"])
    stream.send("\x1b[")
    mock.timers.tick(10)
    stream.send("A")
    assert.deepEqual(names, ["escape", "char"], "the CSI was released at its sequenceDelay")
  } finally {
    app.stop()
    mock.timers.reset()
  }
})

test("done settles when the app stops, so cleanup runs after the terminal is back", async () => {
  const stream = fakeTerminal()
  const app = runApp({
    output: stream.output,
    input: stream.input,
    view: (frame) => text(frame, 0, 0, "hello"),
  })
  const done = app.done()
  app.stop()
  assert.equal(await done, 0)
  assert.equal(stream.raw(), false, "raw mode is given back before the promise settles")
})

test("an app that awaits done handles an unhandled Ctrl+C", async () => {
  const stream = fakeTerminal()
  const app = runApp({
    output: stream.output,
    input: stream.input,
    view: (frame) => text(frame, 0, 0, "hello"),
  })
  const done = app.done()
  const previous = process.exitCode
  try {
    stream.send("\x03")
    assert.equal(await done, 130)
    assert.equal(process.exitCode, 130)
  } finally {
    process.exitCode = previous
  }
  assert.equal(stream.raw(), false, "raw mode is given back")
  assert.match(stream.text(), /\x1b\[\?1049l/, "the alternate screen is given back")
})

test("giving back a stream with the mouse and key events puts every mode back", () => {
  const stream = fakeTerminal()
  const app = runApp({
    output: stream.output,
    input: stream.input,
    mouse: true,
    heldKeys: true,
    view: (frame) => text(frame, 0, 0, "hello"),
  })
  app.stop()
  const drawn = stream.text()
  for (const sequence of [
    "\x1b[?2026l",
    "\x1b[?1004l",
    "\x1b[?1006l",
    "\x1b[?1003l",
    "\x1b[?1000l",
    "\x1b[?25h",
    "\x1b[<u",
    "\x1b[?2004l",
    "\x1b[?1049l",
  ]) {
    assert.ok(drawn.includes(sequence), JSON.stringify(sequence))
  }
})

test("the mouse follows motion by default, or reports clicks and the wheel only", () => {
  const full = fakeTerminal()
  const moved = bindTerminal({
    input: full.input,
    output: full.output,
    mouse: true,
    onKey: () => {},
  })
  assert.match(full.text(), /\x1b\[\?1003h/, "motion is tracked by default")
  assert.doesNotMatch(full.text(), /\x1b\[\?1000h/)
  moved.restore()
  assert.match(full.text(), /\x1b\[\?1003l/, "every mode is given back")
  assert.match(full.text(), /\x1b\[\?1000l/)

  const clicks = fakeTerminal()
  const still = bindTerminal({
    input: clicks.input,
    output: clicks.output,
    mouse: { motion: false },
    onKey: () => {},
  })
  const drawn = clicks.text()
  assert.match(drawn, /\x1b\[\?1000h/, "clicks and the wheel are reported")
  assert.match(drawn, /\x1b\[\?1006h/, "in the SGR form")
  assert.doesNotMatch(drawn, /\x1b\[\?1003h/, "motion is not tracked")
  still.restore()
  assert.match(clicks.text(), /\x1b\[\?1000l/, "clicks are given back")
})

test("the mouse off keeps alternate scroll on, and gives it back", () => {
  const stream = fakeTerminal()
  const terminal = bindTerminal({
    input: stream.input,
    output: stream.output,
    mouse: false,
    onKey: () => {},
  })
  const drawn = stream.text()
  assert.match(drawn, /\x1b\[\?1007h/, "the wheel arrives as arrow keys")
  assert.doesNotMatch(drawn, /\x1b\[\?100[0-3]h/, "no button reports are asked for")
  const mark = drawn.length
  terminal.restore()
  const restored = stream.text().slice(mark)
  assert.match(restored, /\x1b\[\?1007l/, "alternate scroll is given back")
  assert.doesNotMatch(restored, /\x1b\[\?100[0-3]h/)
})

test("a mouse app asks for focus reports, so a blur ends a capture", () => {
  const stream = fakeTerminal()
  let canceled = 0
  const Capture = definePrimitive({
    name: "capture",
    state: () => ({}),
    api: () => ({}),
    slots: (slot, Root) => {
      const Content = slot("content", {
        mouse: (key, part) => {
          if (key.mouse?.action !== "press") {
            return false
          }
          capturePointer(part.frame, () => true, { onCancel: () => canceled++ })
          return true
        },
      })
      return { Root, Content }
    },
  })
  const app = runApp({
    output: stream.output,
    input: stream.input,
    mouse: true,
    view: (frame) =>
      Capture.Root(frame, {}, (root) => Capture.Content(root, { x: 0, y: 0, columns: 4, rows: 1 })),
  })
  assert.match(stream.text(), /\x1b\[\?1004h/, "focus reports are asked for")
  stream.send("\x1b[<0;1;1M")
  stream.send("\x1b[O")
  assert.equal(canceled, 1, "the blur ends the capture")
  const mark = stream.text().length
  app.stop()
  assert.match(stream.text().slice(mark), /\x1b\[\?1004l/, "focus reports are given back")
})

test("focus reports follow the mouse and key events", () => {
  const idle = fakeTerminal()
  const none = bindTerminal({ input: idle.input, output: idle.output, onKey: () => {} })
  assert.doesNotMatch(idle.text(), /\x1b\[\?1004[hl]/, "focus reports are off by default")
  none.restore()
  assert.doesNotMatch(idle.text(), /\x1b\[\?1004[hl]/)

  const mouse = fakeTerminal()
  const captured = bindTerminal({
    input: mouse.input,
    output: mouse.output,
    mouse: true,
    onKey: () => {},
  })
  assert.match(mouse.text(), /\x1b\[\?1004h/, "a mouse app asks for them")
  const mark = mouse.text().length
  captured.restore()
  assert.match(mouse.text().slice(mark), /\x1b\[\?1004l/, "and gives them back")

  const keys = fakeTerminal()
  const events = bindTerminal({
    input: keys.input,
    output: keys.output,
    keyEvents: true,
    onKey: () => {},
  })
  assert.match(keys.text(), /\x1b\[\?1004h/, "key events ask for them")
  const keyMark = keys.text().length
  events.restore()
  assert.match(keys.text().slice(keyMark), /\x1b\[\?1004l/)
})

test("focus reports follow a mouse capture changed while the app runs", () => {
  const stream = fakeTerminal()
  const terminal = bindTerminal({ input: stream.input, output: stream.output, onKey: () => {} })
  assert.doesNotMatch(stream.text(), /\x1b\[\?1004h/)
  let mark = stream.text().length
  terminal.setMouse(true)
  assert.match(stream.text().slice(mark), /\x1b\[\?1004h/, "turning the mouse on asks for them")
  mark = stream.text().length
  terminal.setMouse(false)
  assert.match(stream.text().slice(mark), /\x1b\[\?1004l/, "turning it off gives them back")
  terminal.restore()
})

test("either capture mode turns alternate scroll off, and gives it back", () => {
  for (const setting of [true, { motion: false }] as const) {
    const stream = fakeTerminal()
    const terminal = bindTerminal({
      input: stream.input,
      output: stream.output,
      mouse: setting,
      onKey: () => {},
    })
    assert.match(stream.text(), /\x1b\[\?1007l/, "the wheel is a mouse report")
    const mark = stream.text().length
    terminal.restore()
    assert.match(stream.text().slice(mark), /\x1b\[\?1007l/, "alternate scroll is given back")
  }
})

test("alternate scroll is given back on suspend and taken again on resume", async () => {
  const stream = fakeTerminal()
  const original = process.kill
  process.kill = (pid, signal) => {
    if (signal === "SIGTSTP") {
      return true
    }
    return original.call(process, pid, signal)
  }
  try {
    const terminal = bindTerminal({
      input: stream.input,
      output: stream.output,
      mouse: false,
      onKey: () => {},
    })
    let mark = stream.text().length
    terminal.suspend()
    const suspended = stream.text().slice(mark)
    assert.match(suspended, /\x1b\[\?1007l/, "alternate scroll is given back")
    assert.doesNotMatch(suspended, /\x1b\[\?100[0-3]h/, "no capture is asked for")
    mark = stream.text().length
    original.call(process, process.pid, "SIGCONT")
    await new Promise((resolve) => setTimeout(resolve, 50))
    const resumed = stream.text().slice(mark)
    assert.match(resumed, /\x1b\[\?1007h/, "and taken again")
    assert.doesNotMatch(resumed, /\x1b\[\?100[0-3]h/, "still no capture")
    terminal.restore()
  } finally {
    process.kill = original
  }
})

test("a clicks-only mouse is given back on suspend and taken again on resume", async () => {
  const stream = fakeTerminal()
  const original = process.kill
  process.kill = (pid, signal) => {
    if (signal === "SIGTSTP") {
      return true
    }
    return original.call(process, pid, signal)
  }
  try {
    const terminal = bindTerminal({
      input: stream.input,
      output: stream.output,
      mouse: { motion: false },
      onKey: () => {},
    })
    terminal.suspend()
    assert.match(stream.text(), /\x1b\[\?1000l/, "the click mode is given back")
    original.call(process, process.pid, "SIGCONT")
    await new Promise((resolve) => setTimeout(resolve, 50))
    const drawn = stream.text()
    assert.match(drawn, /\x1b\[\?1000h/, "the click mode is taken again")
    assert.doesNotMatch(drawn, /\x1b\[\?1003h/)
    terminal.restore()
  } finally {
    process.kill = original
  }
})

test("mouse capture can change while the app runs, and suspend keeps the change", async () => {
  const stream = fakeTerminal()
  const original = process.kill
  process.kill = (pid, signal) => {
    if (signal === "SIGTSTP") {
      return true
    }
    return original.call(process, pid, signal)
  }
  try {
    const terminal = bindTerminal({
      input: stream.input,
      output: stream.output,
      mouse: true,
      onKey: () => {},
    })
    assert.match(stream.text(), /\x1b\[\?1003h/, "capture starts on")
    let mark = stream.text().length
    terminal.setMouse(false)
    assert.match(stream.text().slice(mark), /\x1b\[\?1003l/, "capture turns off")
    assert.match(stream.text().slice(mark), /\x1b\[\?1007h/, "alternate scroll comes back")
    mark = stream.text().length
    terminal.setMouse({ motion: false })
    assert.match(stream.text().slice(mark), /\x1b\[\?1000h/, "clicks and the wheel only")
    assert.match(stream.text().slice(mark), /\x1b\[\?1007l/, "alternate scroll turns off")
    assert.doesNotMatch(stream.text().slice(mark), /\x1b\[\?1003h/)
    terminal.suspend()
    assert.match(stream.text().slice(mark), /\x1b\[\?1000l/, "the current capture is given back")
    mark = stream.text().length
    original.call(process, process.pid, "SIGCONT")
    await new Promise((resolve) => setTimeout(resolve, 50))
    assert.match(stream.text().slice(mark), /\x1b\[\?1000h/, "and taken again")
    terminal.setMouse(false)
    mark = stream.text().length
    terminal.suspend()
    assert.doesNotMatch(stream.text().slice(mark), /\x1b\[\?100[0-3]h/, "off stays off")
    terminal.restore()
  } finally {
    process.kill = original
  }
})

test("a view can switch mouse capture while the app runs", () => {
  const stream = fakeTerminal()
  const state = { mouse: true }
  const app = runApp({
    output: stream.output,
    input: stream.input,
    mouse: true,
    view: (frame) => {
      frame.mouse = state.mouse
      text(frame, 0, 0, "hello")
    },
  })
  assert.match(stream.text(), /\x1b\[\?1003h/, "capture starts on")
  let mark = stream.text().length
  state.mouse = false
  app.redraw()
  app.settle()
  assert.match(stream.text().slice(mark), /\x1b\[\?1003l/, "the view turns capture off")
  mark = stream.text().length
  state.mouse = true
  app.redraw()
  app.settle()
  assert.match(stream.text().slice(mark), /\x1b\[\?1003h/, "and on again")
  app.stop()
})

test("a read's keys arrive together when the terminal gives them, and one at a time otherwise", () => {
  const stream = fakeTerminal()
  const batched: string[][] = []
  const single: string[] = []
  const terminal = bindTerminal({
    input: stream.input,
    output: stream.output,
    onKey: (key) => single.push(key.name),
    onKeys: (keys) => batched.push(keys.map((key) => key.name)),
  })
  stream.send("\x1b[A\x1b[B\x1b[B")
  assert.deepEqual(batched, [["up", "down", "down"]])
  assert.deepEqual(single, [])
  terminal.restore()

  const fallback = fakeTerminal()
  const received: string[] = []
  const plain = bindTerminal({
    input: fallback.input,
    output: fallback.output,
    onKey: (key) => received.push(key.name),
  })
  fallback.send("\x1b[A\x1b[B\x1b[B")
  assert.deepEqual(received, ["up", "down", "down"])
  plain.restore()
})

test("a suspended app puts the stream back, and takes it again on resume", async () => {
  const stream = fakeTerminal()
  const original = process.kill
  let resumed = 0
  process.kill = (pid, signal) => {
    if (signal === "SIGTSTP") {
      return true
    }
    return original.call(process, pid, signal)
  }
  try {
    const terminal = bindTerminal({
      input: stream.input,
      output: stream.output,
      mouse: true,
      onKey: () => {},
      onResume: () => {
        resumed++
      },
    })
    terminal.suspend()
    const suspended = stream.text()
    assert.ok(suspended.includes("\x1b[?1049l"), "the alternate screen is given back")
    assert.ok(suspended.includes("\x1b[?1003l"), "the mouse is given back")
    assert.equal(stream.raw(), false)
    original.call(process, process.pid, "SIGCONT")
    await new Promise((resolve) => setTimeout(resolve, 50))
    const drawn = stream.text()
    assert.ok(drawn.includes("\x1b[?1049h"), "the alternate screen is taken again")
    assert.equal(resumed, 1)
    assert.equal(stream.raw(), true)
    terminal.restore()
  } finally {
    process.kill = original
  }
})

test("the terminal's pixel-size answers reach the frame and never the keys", () => {
  const stream = fakeTerminal(40, 6)
  const keys: string[] = []
  const app = runApp({
    output: stream.output,
    input: stream.input,
    view: (frame) => text(frame, 0, 0, "hello"),
    keys: (key) => {
      keys.push(key.name)
      return true
    },
  })
  try {
    assert.match(stream.text(), /\x1b\[14t\x1b\[16t/, "the terminal is asked for pixels")
    // `CSI 6 ; height ; width t`: one cell, 20 by 20 pixels.
    stream.send("\x1b[6;20;20t")
    assert.deepEqual(app.frame.cellSize, { width: 20, height: 20 })
    assert.deepEqual(app.frame.pixelSize, { width: 800, height: 120 })
    // `CSI 4 ; height ; width t`: the screen, in pixels.
    stream.send("\x1b[4;120;800t")
    assert.deepEqual(app.frame.pixelSize, { width: 800, height: 120 })
    assert.deepEqual(keys, [], "the reports are the terminal's, not the app's keys")
    // A resize drops the screen's report and works the new one out from the cell's.
    stream.setSize(50, 10)
    stream.resize()
    assert.deepEqual(app.frame.cellSize, { width: 20, height: 20 })
    assert.deepEqual(app.frame.pixelSize, { width: 1000, height: 200 })
    assert.match(stream.text(), /\x1b\[14t\x1b\[16t.*\x1b\[14t\x1b\[16t/s)
  } finally {
    app.stop()
  }
})

test("a terminal that doesn't answer leaves the pixel size unknown", () => {
  const stream = fakeTerminal()
  const app = runApp({
    output: stream.output,
    input: stream.input,
    view: (frame) => text(frame, 0, 0, "hello"),
  })
  try {
    assert.equal(app.frame.cellSize, null)
    assert.equal(app.frame.pixelSize, null)
  } finally {
    app.stop()
  }
})

test("a suspend whose stop is ignored takes the terminal back", async () => {
  const stream = fakeTerminal()
  const original = process.kill
  process.kill = (pid, signal) => {
    // A process in an orphaned process group: the stop is discarded and no SIGCONT comes.
    if (signal === "SIGTSTP") {
      return true
    }
    return original.call(process, pid, signal)
  }
  try {
    let resumed = 0
    const terminal = bindTerminal({
      input: stream.input,
      output: stream.output,
      onKey: () => {},
      onResume: () => {
        resumed++
      },
    })
    try {
      const mark = stream.text().length
      terminal.suspend()
      assert.match(stream.text().slice(mark), /\x1b\[\?1049l/, "the alternate screen is given back")
      assert.equal(stream.raw(), false)
      await new Promise((resolve) => setTimeout(resolve, 150))
      assert.match(stream.text().slice(mark), /\x1b\[\?1049h/, "and taken again without a SIGCONT")
      assert.equal(stream.raw(), true)
      assert.equal(resumed, 1)
    } finally {
      // If no restart came, continue the app and give the terminal back so the run ends. A
      // signal reaches the process asynchronously, so let it arrive before the next test.
      original.call(process, process.pid, "SIGCONT")
      await new Promise((resolve) => setTimeout(resolve, 20))
      terminal.restore()
    }
  } finally {
    process.kill = original
  }
})

test("a SIGCONT after a restore does not take the terminal back", async () => {
  const stream = fakeTerminal()
  const original = process.kill
  let resumed = 0
  process.kill = (pid, signal) => {
    if (signal === "SIGTSTP") {
      return true
    }
    return original.call(process, pid, signal)
  }
  try {
    const terminal = bindTerminal({
      input: stream.input,
      output: stream.output,
      mouse: true,
      onKey: () => {},
      onResume: () => {
        resumed++
      },
    })
    terminal.suspend()
    assert.equal(stream.raw(), false, "the suspend gives the stream back")
    terminal.restore()
    const mark = stream.text().length
    original.call(process, process.pid, "SIGCONT")
    await new Promise((resolve) => setTimeout(resolve, 50))
    assert.doesNotMatch(
      stream.text().slice(mark),
      /\x1b\[\?1049h/,
      "the alternate screen stays given back",
    )
    assert.equal(stream.raw(), false)
    assert.equal(resumed, 0, "the app is not resumed after it stopped")
  } finally {
    process.kill = original
  }
})

test("a restore during an ignored suspend does not restart the app", async () => {
  const stream = fakeTerminal()
  const original = process.kill
  process.kill = (pid, signal) => {
    if (signal === "SIGTSTP") {
      return true
    }
    return original.call(process, pid, signal)
  }
  try {
    const terminal = bindTerminal({ input: stream.input, output: stream.output, onKey: () => {} })
    try {
      terminal.suspend()
      const mark = stream.text().length
      terminal.restore()
      await new Promise((resolve) => setTimeout(resolve, 150))
      assert.doesNotMatch(stream.text().slice(mark), /\x1b\[\?1049h/, "no restart after restore")
      assert.equal(stream.raw(), false)
    } finally {
      original.call(process, process.pid, "SIGCONT")
      await new Promise((resolve) => setTimeout(resolve, 20))
      terminal.restore()
    }
  } finally {
    process.kill = original
  }
})
