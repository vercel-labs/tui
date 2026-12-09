import type { Frame } from "../app/frame.ts"
import { type Rect, setCluster } from "../cells/cells.ts"
import { createCanvas, drawCanvas } from "./canvas.ts"

// The kitty graphics protocol's placeholder, and the diacritics that give its row and column.
const PLACEHOLDER = "\u{10eeee}"
const DIACRITICS = [
  0x0305, 0x030d, 0x030e, 0x0310, 0x0312, 0x033d, 0x033e, 0x033f, 0x0346, 0x034a, 0x034b, 0x034c,
  0x0350, 0x0351, 0x0352, 0x0357, 0x035b, 0x0363, 0x0364, 0x0365, 0x0366, 0x0367, 0x0368, 0x0369,
  0x036a, 0x036b, 0x036c, 0x036d, 0x036e, 0x036f, 0x0483, 0x0484, 0x0485, 0x0486, 0x0487, 0x0592,
  0x0593, 0x0594, 0x0595, 0x0597, 0x0598, 0x0599, 0x059c, 0x059d, 0x059e, 0x059f, 0x05a0, 0x05a1,
  0x05a8, 0x05a9, 0x05ab, 0x05ac, 0x05af, 0x05c4, 0x0610, 0x0611, 0x0612, 0x0613, 0x0614, 0x0615,
  0x0616, 0x0617, 0x0657, 0x0658, 0x0659, 0x065a, 0x065b, 0x065d, 0x065e, 0x06d6, 0x06d7, 0x06d8,
  0x06d9, 0x06da, 0x06db, 0x06dc, 0x06df, 0x06e0, 0x06e1, 0x06e2, 0x06e4, 0x06e7, 0x06e8, 0x06eb,
  0x06ec, 0x0730, 0x0732, 0x0733, 0x0735, 0x0736, 0x073a, 0x073d, 0x073f, 0x0740, 0x0741, 0x0743,
  0x0745, 0x0747, 0x0749, 0x074a, 0x07eb, 0x07ec, 0x07ed, 0x07ee, 0x07ef, 0x07f0, 0x07f1, 0x07f3,
  0x0816, 0x0817, 0x0818, 0x0819, 0x081b, 0x081c, 0x081d, 0x081e, 0x081f, 0x0820, 0x0821, 0x0822,
  0x0823, 0x0825, 0x0826, 0x0827, 0x0829, 0x082a, 0x082b, 0x082c, 0x082d, 0x0951, 0x0953, 0x0954,
  0x0f82, 0x0f83, 0x0f86, 0x0f87, 0x135d, 0x135e, 0x135f, 0x17dd, 0x193a, 0x1a17, 0x1a75, 0x1a76,
  0x1a77, 0x1a78, 0x1a79, 0x1a7a, 0x1a7b, 0x1a7c, 0x1b6b, 0x1b6d, 0x1b6e, 0x1b6f, 0x1b70, 0x1b71,
  0x1b72, 0x1b73, 0x1cd0, 0x1cd1, 0x1cd2, 0x1cda, 0x1cdb, 0x1ce0, 0x1dc0, 0x1dc1, 0x1dc3, 0x1dc4,
  0x1dc5, 0x1dc6, 0x1dc7, 0x1dc8, 0x1dc9, 0x1dcb, 0x1dcc, 0x1dd1, 0x1dd2, 0x1dd3, 0x1dd4, 0x1dd5,
  0x1dd6, 0x1dd7, 0x1dd8, 0x1dd9, 0x1dda, 0x1ddb, 0x1ddc, 0x1ddd, 0x1dde, 0x1ddf, 0x1de0, 0x1de1,
  0x1de2, 0x1de3, 0x1de4, 0x1de5, 0x1de6, 0x1dfe, 0x20d0, 0x20d1, 0x20d4, 0x20d5, 0x20d6, 0x20d7,
  0x20db, 0x20dc, 0x20e1, 0x20e7, 0x20e9, 0x20f0, 0x2cef, 0x2cf0, 0x2cf1, 0x2de0, 0x2de1, 0x2de2,
  0x2de3, 0x2de4, 0x2de5, 0x2de6, 0x2de7, 0x2de8, 0x2de9, 0x2dea, 0x2deb, 0x2dec, 0x2ded, 0x2dee,
  0x2def, 0x2df0, 0x2df1, 0x2df2, 0x2df3, 0x2df4, 0x2df5, 0x2df6, 0x2df7, 0x2df8, 0x2df9, 0x2dfa,
  0x2dfb, 0x2dfc, 0x2dfd, 0x2dfe, 0x2dff, 0xa66f, 0xa67c, 0xa67d, 0xa6f0, 0xa6f1, 0xa8e0, 0xa8e1,
  0xa8e2, 0xa8e3, 0xa8e4, 0xa8e5, 0xa8e6, 0xa8e7, 0xa8e8, 0xa8e9, 0xa8ea, 0xa8eb, 0xa8ec, 0xa8ed,
  0xa8ee, 0xa8ef, 0xa8f0, 0xa8f1, 0xaab0, 0xaab2, 0xaab3, 0xaab7, 0xaab8, 0xaabe, 0xaabf, 0xaac1,
  0xfe20, 0xfe21, 0xfe22, 0xfe23, 0xfe24, 0xfe25, 0xfe26, 0x10a0f, 0x10a38, 0x1d185, 0x1d186,
  0x1d187, 0x1d188, 0x1d189, 0x1d1aa, 0x1d1ab, 0x1d1ac, 0x1d1ad, 0x1d242, 0x1d243, 0x1d244,
]
// The most rows or columns a placeholder can say.
const MOST = DIACRITICS.length
// Base64 in each piece an image is sent in, as the protocol asks.
const CHUNK = 4096

// Image ids are 24 bits, carried in a placeholder's color: started at a random one, so two apps
// in one terminal rarely share ids. The random start waits for the first image: doing it when the
// module loads is work every app would pay for, and would keep this module in every binary.
let nextId = 0

function nextImageId() {
  if (nextId === 0) {
    nextId = 1 + Math.floor(Math.random() * 0xfffff0)
  }
  return nextId++
}

// The placeholders, by row and column, made once each.
const placeholders: string[] = []

function placeholderOf(row: number, column: number) {
  const at = row * MOST + column
  let known = placeholders[at]
  if (known === undefined) {
    known =
      PLACEHOLDER +
      String.fromCodePoint(DIACRITICS[row] ?? 0x305) +
      String.fromCodePoint(DIACRITICS[column] ?? 0x305)
    placeholders[at] = known
  }
  return known
}

/**
 * An image to draw with `drawImage`, from its pixels: 4 bytes each, red, green, blue and alpha,
 * row by row from the top left. Its pixels are read when it's first drawn at a size.
 * @experimental
 */
function createImage(pixels: Uint8Array, width: number, height: number) {
  return {
    width: Math.max(0, width | 0),
    height: Math.max(0, height | 0),
    pixels,
    /** @internal Its id for the terminal. */
    id: nextImageId() & 0xffffff,
    /** @internal Whether the terminal has these pixels. */
    sent: false,
    /** @internal Whether the terminal holds a picture under its id, these pixels or older ones. */
    held: false,
    /** @internal The size of its placement in the terminal, in cells. */
    columns: 0,
    rows: 0,
    /** @internal What it's drawn with in half blocks, and the size it was fitted to. */
    canvas: createCanvas(),
    fitted: "",
  }
}

/** @experimental */
type Image = ReturnType<typeof createImage>

// The base64 alphabet as bytes, built with the first image, and the bytes around each piece.
let ALPHABET: Uint8Array | null = null
const PAD = 61
// Pixel bytes in a piece: three for every four of base64.
const PIECE = (CHUNK / 4) * 3

/** Text in the protocol's own characters, as bytes. */
function ascii(text: string) {
  const bytes = new Uint8Array(text.length)
  for (let index = 0; index < text.length; index++) {
    bytes[index] = text.charCodeAt(index)
  }
  return bytes
}

/**
 * The protocol's commands that send an image's pixels, as bytes. The base64 is written straight
 * into one buffer, a piece at a time between its escapes, so a large image costs one pass over
 * its pixels and no text.
 */
function encode(image: Image) {
  const alphabet = (ALPHABET ??= ascii(
    "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/",
  ))
  const pixels = image.pixels
  const length = Math.min(pixels.length, image.width * image.height * 4)
  const pieces = Math.max(1, Math.ceil(length / PIECE))
  const first = ascii(`\x1b_Ga=t,f=32,s=${image.width},v=${image.height},i=${image.id},q=2,m=`)
  // Each piece: its escape and keys, "0" or "1" and ";", its base64, and the closing escape.
  const out = new Uint8Array(
    first.length + (pieces - 1) * 5 + pieces * 4 + Math.ceil(length / 3) * 4,
  )
  let to = 0
  for (let piece = 0; piece < pieces; piece++) {
    if (piece === 0) {
      out.set(first, 0)
      to = first.length
    } else {
      out[to] = 27
      out[to + 1] = 95
      out[to + 2] = 71
      out[to + 3] = 109
      out[to + 4] = 61
      to += 5
    }
    out[to] = piece < pieces - 1 ? 49 : 48
    out[to + 1] = 59
    to += 2
    const end = Math.min(length, (piece + 1) * PIECE)
    let at = piece * PIECE
    for (; at + 2 < end; at += 3) {
      const group = ((pixels[at] ?? 0) << 16) | ((pixels[at + 1] ?? 0) << 8) | (pixels[at + 2] ?? 0)
      out[to] = alphabet[group >> 18] ?? 0
      out[to + 1] = alphabet[(group >> 12) & 63] ?? 0
      out[to + 2] = alphabet[(group >> 6) & 63] ?? 0
      out[to + 3] = alphabet[group & 63] ?? 0
      to += 4
    }
    if (at < end) {
      // The last one or two bytes, padded.
      const group = ((pixels[at] ?? 0) << 16) | ((at + 1 < end ? (pixels[at + 1] ?? 0) : 0) << 8)
      out[to] = alphabet[group >> 18] ?? 0
      out[to + 1] = alphabet[(group >> 12) & 63] ?? 0
      out[to + 2] = at + 1 < end ? (alphabet[(group >> 6) & 63] ?? 0) : PAD
      out[to + 3] = PAD
      to += 4
    }
    out[to] = 27
    out[to + 1] = 92
    to += 2
  }
  return out
}

/** Sends an image, if it isn't sent yet, and places it in a size. */
function transmit(frame: Frame, image: Image, columns: number, rows: number) {
  if (!image.sent) {
    frame.graphicsOut.push(encode(image))
    image.sent = true
    image.held = true
  }
  frame.graphicsOut.push(ascii(`\x1b_Ga=p,U=1,i=${image.id},p=1,c=${columns},r=${rows},q=2\x1b\\`))
  image.columns = columns
  image.rows = rows
}

/** Fits an image into its canvas of `columns` by `rows` cells, centered, in half blocks. */
function fit(image: Image, columns: number, rows: number) {
  const canvas = image.canvas
  canvas.resize(columns, rows)
  if (!image.width || !image.height) {
    return
  }
  const scale = Math.min(canvas.width / image.width, canvas.height / image.height)
  const width = Math.max(1, Math.round(image.width * scale))
  const height = Math.max(1, Math.round(image.height * scale))
  const left = Math.floor((canvas.width - width) / 2)
  const top = Math.floor((canvas.height - height) / 2)
  const pixels = image.pixels
  for (let y = 0; y < height; y++) {
    const fromY = Math.floor((y * image.height) / height)
    const toY = Math.max(fromY + 1, Math.floor(((y + 1) * image.height) / height))
    for (let x = 0; x < width; x++) {
      const fromX = Math.floor((x * image.width) / width)
      const toX = Math.max(fromX + 1, Math.floor(((x + 1) * image.width) / width))
      // Each pixel is the average of the image's pixels it covers.
      let red = 0
      let green = 0
      let blue = 0
      let alpha = 0
      let count = 0
      for (let sourceY = fromY; sourceY < toY; sourceY++) {
        for (let sourceX = fromX; sourceX < toX; sourceX++) {
          const at = (sourceY * image.width + sourceX) * 4
          red += pixels[at] ?? 0
          green += pixels[at + 1] ?? 0
          blue += pixels[at + 2] ?? 0
          alpha += pixels[at + 3] ?? 0
          count++
        }
      }
      if (alpha / count >= 128) {
        const color =
          (Math.round(red / count) << 16) |
          (Math.round(green / count) << 8) |
          Math.round(blue / count)
        canvas.set(left + x, top + y, color)
      }
    }
  }
}

/**
 * Draws an image in `rect`, as large as fits with its shape kept. In a terminal with the kitty
 * graphics protocol's placeholders, such as kitty and Ghostty, it's the image itself, sent once:
 * its cells are text, so what's drawn over them covers it. Elsewhere it's drawn in half blocks.
 * @experimental
 */
function drawImage(frame: Frame, rect: Rect, image: Image) {
  const columns = Math.max(0, Math.min(rect.columns, MOST))
  const rows = Math.max(0, Math.min(rect.rows, MOST))
  if (!columns || !rows || !image.width || !image.height) {
    return
  }
  if (frame.graphics) {
    if (!image.sent || image.columns !== columns || image.rows !== rows) {
      transmit(frame, image, columns, rows)
    }
    const style = frame.styles.colors(image.id, -1)
    for (let row = 0; row < rows; row++) {
      for (let column = 0; column < columns; column++) {
        setCluster(frame.cells, rect.x + column, rect.y + row, placeholderOf(row, column), style)
      }
    }
    return
  }
  const size = `${columns}x${rows}`
  if (image.fitted !== size) {
    fit(image, columns, rows)
    image.fitted = size
  }
  drawCanvas(frame, { x: rect.x, y: rect.y, columns, rows }, image.canvas)
}

/**
 * Says an image's pixels changed, optionally giving it other pixels and another size. The next
 * `drawImage` sends them under the same id, so the terminal replaces the picture it has instead
 * of keeping both.
 * @experimental
 */
function updateImage(
  image: Image,
  pixels: Uint8Array = image.pixels,
  width: number = image.width,
  height: number = image.height,
) {
  image.pixels = pixels
  image.width = Math.max(0, width | 0)
  image.height = Math.max(0, height | 0)
  image.sent = false
  image.fitted = ""
}

/**
 * Frees the terminal's copy of an image that won't be drawn again, such as one for a size the
 * window no longer has. Drawing it later sends it again.
 * @experimental
 */
function freeImage(frame: Frame, image: Image) {
  if (image.held && frame.graphics) {
    frame.graphicsOut.push(ascii(`\x1b_Ga=d,d=I,i=${image.id},q=2\x1b\\`))
  }
  image.sent = false
  image.held = false
  image.columns = 0
  image.rows = 0
}

export { createImage, drawImage, freeImage, type Image, updateImage }
