import assert from "node:assert/strict"
import { test } from "node:test"
import { graphicsOf } from "../src/app/app.ts"
import {
  createImage,
  createKeyReader,
  createTestApp,
  drawImage,
  freeImage,
  runApp,
  type TerminalInput,
  type TerminalOutput,
  updateImage,
} from "../src/index.ts"

// Red and green over blue and nothing.
const pixels = new Uint8Array([255, 0, 0, 255, 0, 255, 0, 255, 0, 0, 255, 255, 0, 0, 0, 0])

test("without the graphics protocol, an image is drawn in half blocks, fit and centered", () => {
  const image = createImage(pixels, 2, 2)
  let styles: number[] = []
  const app = createTestApp({
    columns: 4,
    rows: 1,
    view: (frame) => {
      drawImage(frame, frame.rect, image)
      styles = [frame.styles.colors(0xff0000, 0x0000ff), frame.styles.colors(0x00ff00, -1)]
    },
  })
  // A 4 by 2 pixel canvas holds the 2 by 2 image in its middle.
  assert.deepEqual(app.screen(), [" ▀▀"])
  assert.equal(app.frame.cells.styles[1], styles[0])
  assert.equal(app.frame.cells.styles[2], styles[1])
})

test("with the graphics protocol, an image is sent once and placed again only at a new size", () => {
  const image = createImage(pixels, 2, 2)
  let columns = 3
  const app = createTestApp({
    graphics: true,
    columns: 4,
    rows: 2,
    view: (frame) => drawImage(frame, { x: 1, y: 0, columns, rows: 2 }, image),
  })
  const sent = app.graphics()
  assert.ok(
    sent.includes(
      `a=t,f=32,s=2,v=2,i=${image.id},q=2,m=0;${Buffer.from(pixels).toString("base64")}`,
    ),
  )
  assert.ok(sent.endsWith(`\x1b_Ga=p,U=1,i=${image.id},p=1,c=3,r=2,q=2\x1b\\`))
  // Its cells are placeholders: the row's and column's diacritics after U+10EEEE.
  const [first, second] = app.screen()
  assert.equal(first, ` \u{10eeee}̅̅\u{10eeee}̅̍\u{10eeee}̅̎`)
  assert.ok(second?.startsWith(` \u{10eeee}̍̅`))
  assert.equal(app.frame.cells.styles[1], app.frame.styles.colors(image.id, -1))
  app.frame.redraw()
  app.settle()
  assert.equal(app.graphics(), "")
  columns = 2
  app.frame.redraw()
  app.settle()
  assert.equal(app.graphics(), `\x1b_Ga=p,U=1,i=${image.id},p=1,c=2,r=2,q=2\x1b\\`)
})

test("an updated image is sent again under its id, and a freed one is deleted", () => {
  const image = createImage(pixels, 2, 2)
  const app = createTestApp({
    graphics: true,
    columns: 2,
    rows: 2,
    view: (frame) => drawImage(frame, frame.rect, image),
  })
  app.graphics()
  const next = new Uint8Array(3 * 1 * 4).fill(9)
  updateImage(image, next, 3, 1)
  app.frame.redraw()
  app.settle()
  assert.equal(
    app.graphics(),
    `\x1b_Ga=t,f=32,s=3,v=1,i=${image.id},q=2,m=0;${Buffer.from(next).toString("base64")}\x1b\\` +
      `\x1b_Ga=p,U=1,i=${image.id},p=1,c=2,r=2,q=2\x1b\\`,
  )
  // The same pixels, changed in place.
  next.fill(7)
  updateImage(image)
  app.frame.redraw()
  app.settle()
  assert.ok(app.graphics().includes(Buffer.from(next).toString("base64")))
  freeImage(app.frame, image)
  assert.equal(app.graphics(), `\x1b_Ga=d,d=I,i=${image.id},q=2\x1b\\`)
  // Freed twice, nothing more is said; drawn again, it is sent again.
  freeImage(app.frame, image)
  assert.equal(app.graphics(), "")
  app.frame.redraw()
  app.settle()
  assert.ok(app.graphics().startsWith(`\x1b_Ga=t,f=32,s=3,v=1,i=${image.id}`))
})

test("an image updated and freed before it's drawn again is still deleted in the terminal", () => {
  const image = createImage(pixels, 2, 2)
  const app = createTestApp({
    graphics: true,
    columns: 4,
    rows: 2,
    view: (frame) => drawImage(frame, frame.rect, image),
  })
  app.graphics()
  // The terminal still holds the pixels sent before the update.
  updateImage(image, new Uint8Array(2 * 2 * 4), 2, 2)
  freeImage(app.frame, image)
  assert.equal(app.graphics(), `\x1b_Ga=d,d=I,i=${image.id},q=2\x1b\\`)
  freeImage(app.frame, image)
  assert.equal(app.graphics(), "")
  // One that was never sent has nothing to delete, updated or not.
  const unsent = createImage(pixels, 2, 2)
  updateImage(unsent)
  freeImage(app.frame, unsent)
  assert.equal(app.graphics(), "")
})

test("an updated image is fitted again in half blocks, and freeing one sends nothing there", () => {
  const image = createImage(pixels, 2, 2)
  const app = createTestApp({
    columns: 4,
    rows: 1,
    view: (frame) => drawImage(frame, frame.rect, image),
  })
  assert.deepEqual(app.screen(), [" ▀▀"])
  updateImage(image, new Uint8Array(2 * 2 * 4), 2, 2)
  app.frame.redraw()
  app.settle()
  assert.deepEqual(app.screen(), [""])
  freeImage(app.frame, image)
  assert.equal(app.graphics(), "")
})

test("a large image is sent in pieces of 4096, and an empty one draws nothing", () => {
  const image = createImage(new Uint8Array(64 * 64 * 4).fill(200), 64, 64)
  const app = createTestApp({
    graphics: true,
    columns: 10,
    rows: 5,
    view: (frame) => {
      drawImage(frame, frame.rect, image)
      drawImage(frame, frame.rect, createImage(new Uint8Array(0), 0, 0))
      drawImage(frame, { ...frame.rect, columns: 0 }, image)
    },
  })
  const sent = app.graphics()
  const pieces = sent.split("\x1b_G").slice(1)
  // 16384 bytes are 21848 in base64: six pieces, the last of them saying it's the last.
  assert.equal(pieces.filter((piece) => piece.includes("m=1;")).length, 5)
  assert.equal(pieces.filter((piece) => piece.includes("m=0;")).length, 1)
  const fallback = createTestApp({
    columns: 3,
    rows: 1,
    view: (frame) => drawImage(frame, frame.rect, createImage(new Uint8Array(0), 0, 0)),
  })
  assert.deepEqual(fallback.screen(), [""])
})

test("the graphics protocol's replies never become keys", () => {
  const reader = createKeyReader()
  const keys = reader.read("\x1b_Gi=1;OK\x1b\\a\x1b_Gi=2;ENOENT")
  assert.deepEqual(
    keys.map((key) => `${key.name}:${key.text}`),
    ["reply:Gi=1;OK", "char:a"],
  )
  assert.deepEqual(
    reader.read(":no such\x1b\\").map((key) => key.name),
    ["reply"],
  )
})

test("images use the graphics protocol in kitty, Ghostty and Rex, and not inside tmux or another terminal", () => {
  assert.ok(graphicsOf({ TERM: "xterm-kitty" }))
  assert.ok(graphicsOf({ TERM: "xterm-ghostty" }))
  assert.ok(graphicsOf({ TERM: "xterm-rex" }), "Rex draws images with kitty graphics")
  assert.ok(!graphicsOf({ TERM: "xterm-kitty", TMUX: "/tmp/tmux-1/default,1,0" }))
  assert.ok(!graphicsOf({ TERM: "screen-256color" }))
  // A terminal started from Ghostty or Rex keeps its TERM_PROGRAM.
  assert.ok(!graphicsOf({ TERM: "xterm-256color", TERM_PROGRAM: "ghostty" }))
  assert.ok(!graphicsOf({ TERM: "xterm-256color", TERM_PROGRAM: "rex" }))
})

test("an image's bytes are its pixels in base64, padded, whatever their count", () => {
  // 4, 8 and 12 bytes end in two pads, one and none; 3,073 pixels spill into a fourth piece.
  for (const [width, height] of [
    [1, 1],
    [2, 1],
    [3, 1],
    [7, 439],
  ] as const) {
    const bytes = new Uint8Array(width * height * 4)
    for (let index = 0; index < bytes.length; index++) {
      bytes[index] = (index * 37 + 11) & 255
    }
    const image = createImage(bytes, width, height)
    const app = createTestApp({
      graphics: true,
      columns: 4,
      rows: 2,
      view: (frame) => drawImage(frame, frame.rect, image),
    })
    const sent = app.graphics()
    const data = sent
      .split("\x1b_G")
      .slice(1, -1)
      .map((piece) => piece.slice(piece.indexOf(";") + 1, -2))
    assert.equal(data.join(""), Buffer.from(bytes).toString("base64"))
    assert.ok(data.slice(0, -1).every((piece) => piece.length === 4096))
    assert.ok(sent.startsWith(`\x1b_Ga=t,f=32,s=${width},v=${height},i=${image.id},q=2,m=`))
    assert.ok(sent.endsWith(`\x1b_Ga=p,U=1,i=${image.id},p=1,c=4,r=2,q=2\x1b\\`))
  }
})

test("an image's data and placement go out in one update with the frame's cells", () => {
  const written: string[] = []
  const output: TerminalOutput = {
    isTTY: true,
    columns: 8,
    rows: 4,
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
  const before = { TERM: process.env.TERM, TMUX: process.env.TMUX }
  process.env.TERM = "xterm-kitty"
  delete process.env.TMUX
  const image = createImage(new Uint8Array(16).fill(255), 2, 2)
  let app: ReturnType<typeof runApp> | undefined
  try {
    app = runApp({
      output,
      input,
      colors: "truecolor",
      view: (frame) => drawImage(frame, { x: 0, y: 0, columns: 2, rows: 2 }, image),
    })
  } finally {
    app?.stop()
    process.env.TERM = before.TERM
    if (before.TMUX !== undefined) {
      process.env.TMUX = before.TMUX
    }
  }
  const data = written.findIndex((chunk) => chunk.startsWith("\x1b_G"))
  assert.ok(data > 0, "the image is sent")
  assert.equal(written[data - 1], "\x1b[?2026h", "the update starts before it")
  const placed = written.findIndex((chunk) => chunk.startsWith("\x1b_Ga=p"))
  assert.ok(placed > data, "then it is placed")
  const cells = written[placed + 1] ?? ""
  assert.ok(!written.slice(data - 1, placed + 1).some((chunk) => chunk.includes("\x1b[?2026l")))
  assert.ok(cells.endsWith("\x1b[?2026l"), "and the frame's cells end the update")
})
