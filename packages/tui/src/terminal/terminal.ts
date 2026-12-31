import { writeSync } from "node:fs"
import { createKeyReader, type Key, type KeyReaderOptions } from "./keys.ts"

/**
 * The stream an app reads keys from: stdin by default. A terminal stream sets raw mode; another
 * supplies keys as bytes.
 * @experimental
 */
interface TerminalInput {
  /** Whether the stream is a terminal: raw mode is set only when it is. */
  readonly isTTY?: boolean
  /** Turns line editing off while the app runs, when `isTTY` is true. */
  setRawMode?: (mode: boolean) => unknown
  on(event: "data", listener: (chunk: Uint8Array) => void): unknown
  off?(event: "data", listener: (chunk: Uint8Array) => void): unknown
  removeListener?(event: "data", listener: (chunk: Uint8Array) => void): unknown
  /** Writes to the terminal the stream reads from, when it is one: paste framing. */
  write?(bytes: string | Uint8Array): unknown
  resume(): unknown
  pause(): unknown
}

/**
 * The stream an app draws on: stdout by default. `write` gets every frame and control sequence;
 * `columns`, `rows` and `isTTY` describe the terminal the stream leads to.
 * @experimental
 */
interface TerminalOutput {
  /** Whether the stream leads to a terminal: an app writes control sequences only when it does. */
  readonly isTTY?: boolean
  /** The terminal's columns; 80 when it doesn't say. */
  readonly columns?: number
  /** The terminal's rows; 24 when it doesn't say. */
  readonly rows?: number
  write(bytes: Uint8Array | string): unknown
  on?(event: "resize", listener: () => void): unknown
  off?(event: "resize", listener: () => void): unknown
  removeListener?(event: "resize", listener: () => void): unknown
}

/**
 * A width and height in device pixels: a screen's, or one of its cells'.
 * @experimental
 */
interface PixelSize {
  /** The width in pixels. */
  width: number
  /** The height in pixels. */
  height: number
}

/**
 * What taking the mouse asks the terminal for.
 * @experimental
 */
interface MouseOptions {
  /**
   * Whether pointer motion and drags arrive as `mouse` keys. True unless set; false reports
   * clicks and the wheel only. The terminal still captures the mouse, so selecting text needs
   * its override key: Shift in most terminals, Option in iTerm2 and Terminal.app.
   */
  motion?: boolean
}

/** @experimental */
interface TerminalOptions {
  /**
   * Gets every key, paste, and reply, one at a time, except the answers to the terminal's
   * pixel-size questions, which `onPixels` reports.
   */
  onKey: (key: Key) => void
  /**
   * Gets every key one read from the terminal produced, in order, except the pixel-size answers:
   * an app can draw once for a read that only moved a cursor, a selection, or a viewport. When it
   * isn't given, `onKey` gets the keys one at a time instead.
   */
  onKeys?: (keys: Key[]) => void
  /** Where keys come from: stdin by default. */
  input?: TerminalInput
  /** Where frames and control sequences go: stdout by default. */
  output?: TerminalOutput
  /** The terminal changed size. */
  onResize?: (size: { columns: number; rows: number }) => void
  /**
   * The terminal reported its size in device pixels, in answer to the questions the terminal asks
   * as it takes the screen and when it resizes: `CSI 16t` for one cell and `CSI 14t` for the
   * screen. A terminal that doesn't answer never calls it, and either may be null.
   */
  onPixels?: (cell: PixelSize | null, screen: PixelSize | null) => void
  /** The terminal was taken back after a suspend: draw everything again. */
  onResume?: () => void
  /**
   * Keeps the main screen and what it shows, for an app drawn in the rows below the cursor,
   * instead of taking the alternate screen.
   */
  inline?: boolean
  /** What to write as the terminal is given back, before it's put back: an inline frame's end. */
  onRestore?: () => Uint8Array
  /**
   * Asks the terminal for every key's press, repeat and release, the modifiers as keys of their
   * own, and when the window gets and loses the focus: what a game needs to know a key is held.
   * Terminals with the kitty keyboard protocol send them; others send presses as before.
   */
  keyEvents?: boolean
  /**
   * How long the reader holds a partial escape sequence: `createKeyReader`'s `escapeDelay` for a
   * lone Esc and `sequenceDelay` for an unfinished sequence.
   */
  keyDelays?: KeyReaderOptions
  /** @internal Runs synchronously as a signal ends the app, before the terminal is put back. */
  onSignalStart?: () => void
  /**
   * Runs when SIGHUP, SIGINT, SIGQUIT or SIGTERM ends the app, after the terminal is put back:
   * its promise is awaited, up to two seconds, before the process exits with the signal's code.
   * Errors are ignored and the app exits anyway.
   */
  onSignal?: (signal: SignalName) => void | Promise<void>
  /**
   * Asks for the mouse on the alternate screen: its buttons, moves and wheel, as `mouse` keys,
   * instead of the wheel scrolling as the arrow keys do. It also asks for focus reports, so a
   * pointer capture ends when the window loses the focus. With `{ motion: false }`, only clicks
   * and the wheel are reported; the terminal still captures the mouse, so selecting text needs
   * its override key. False leaves alternate scroll on: a plain drag selects text, and the wheel
   * arrives as Up/Down (and Left/Right) arrow keys. Inline, it's never asked for.
   */
  mouse?: boolean | MouseOptions
  /**
   * Writes nothing but the frames' text: no alternate screen and no escape sequences. Keys are
   * still read from the input stream. Plain already when the output isn't a terminal, or
   * `TERM=dumb`; true asks for it anyway.
   */
  plain?: boolean
}

/**
 * Whether output has to be plain, as written to a pipe or a file and not to a terminal: no
 * terminal to draw on, or one that can't take escape sequences.
 * @internal
 */
function plainOutput(env: Record<string, string | undefined>, isTTY: boolean) {
  return !isTTY || (env.TERM ?? "").toLowerCase() === "dumb"
}

// Bracketed paste on its own, for a plain output that can't carry the sequence.
const PASTE_ON = "\x1b[?2004h"
const PASTE_OFF = "\x1b[?2004l"

// Whether the input terminal frames pastes. Plain output turns bracketed paste on there directly;
// if that fails, a confirm can't trust a lone key.
let inputFramed = true

/** Whether the input terminal says where a paste starts and ends. @internal */
function pasteFramed() {
  return inputFramed
}

// The alternate screen, bracketed paste, and the kitty keyboard protocol's first level:
// Shift+Enter and Escape arrive as keys of their own. A terminal without the protocol ignores it.
const ENTER = "\x1b[?1049h\x1b[?2004h\x1b[>1u\x1b[H\x1b[2J"
const LEAVE = "\x1b[0m\x1b[?25h\x1b[<u\x1b[?1007l\x1b[?2004l\x1b[?1049l"
// The terminal's default cursor shape, for an app that set one: DECSCUSR 0.
const CURSOR_DEFAULT = "\x1b[0 q"
// Alternate scroll mode: in the alternate screen, the wheel arrives as Up/Down (and Left/Right)
// arrow keys, so the focused part scrolls without the terminal selecting text. xterm, Ghostty and
// iTerm2 honor it; kitty and WezTerm do it themselves, and Terminal.app has a profile setting.
const ALT_SCROLL_ON = "\x1b[?1007h"
const ALT_SCROLL_OFF = "\x1b[?1007l"
// Inline, only bracketed paste and the keyboard protocol.
const ENTER_INLINE = "\x1b[?2004h\x1b[>1u"
const LEAVE_INLINE = "\x1b[0m\x1b[?25h\x1b[<u\x1b[?2004l"
// Focus reports on their own, for an app that takes the mouse: a pointer capture ends when the
// window loses the focus.
const FOCUS_ON = "\x1b[?1004h"
const FOCUS_OFF = "\x1b[?1004l"
// With `keyEvents`, the protocol's levels 1, 2, 8 and 16 instead: every key as an escape
// sequence, with its event and the text it types, and focus reports.
const EVENTS_ON = "\x1b[<u\x1b[>27u" + FOCUS_ON
const EVENTS_OFF = FOCUS_OFF
// Every button, move and wheel turn, in the SGR form, which reaches any column.
const MOUSE_ON = ALT_SCROLL_OFF + "\x1b[?1003h\x1b[?1006h"
// Clicks and the wheel only, in the same form: pointer moves and drags stay with the terminal.
const MOUSE_CLICKS_ON = ALT_SCROLL_OFF + "\x1b[?1000h\x1b[?1006h"
// Every mode either capture turns on, so one leave covers both.
const MOUSE_OFF = "\x1b[?1006l\x1b[?1003l\x1b[?1000l"

/** How much of the mouse the terminal sends: nothing, clicks and the wheel, or moves too. */
type MouseMode = "off" | "clicks" | "motion"

/** The capture a mouse setting asks for. */
function mouseMode(setting: boolean | MouseOptions | undefined): MouseMode {
  if (setting === undefined || setting === false) {
    return "off"
  }
  if (setting === true) {
    return "motion"
  }
  return setting.motion === false ? "clicks" : "motion"
}

const BASE64 = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/"

/** Text's UTF-8 bytes in base64, as the clipboard's escape sequence carries them. */
function base64(text: string) {
  return base64Bytes(new TextEncoder().encode(text))
}

/** Bytes in base64: an image's, or text's. */
function base64Bytes(bytes: Uint8Array) {
  let out = ""
  for (let at = 0; at < bytes.length; at += 3) {
    const first = bytes[at] ?? 0
    const second = bytes[at + 1] ?? 0
    const third = bytes[at + 2] ?? 0
    const group = (first << 16) | (second << 8) | third
    out += BASE64[(group >> 18) & 63] ?? ""
    out += BASE64[(group >> 12) & 63] ?? ""
    out += at + 1 < bytes.length ? (BASE64[(group >> 6) & 63] ?? "") : "="
    out += at + 2 < bytes.length ? (BASE64[group & 63] ?? "") : "="
  }
  return out
}

// `process.on` types name SIGINT and SIGTERM; the runtime watches any named POSIX signal, so the
// name is cast where the type only knows the two.
function watch(name: string, handler: () => void) {
  try {
    process.on(name as "SIGINT", handler)
  } catch {
    // Not every platform knows every signal.
  }
}

function unwatch(name: string, handler: () => void) {
  try {
    process.off(name as "SIGINT", handler)
  } catch {
    // Not every platform knows every signal.
  }
}

// The signals whose default action exits without putting the terminal back, with the code the
// shell expects.
const SIGNALS = [
  { name: "SIGHUP" as const, code: 129 },
  { name: "SIGINT" as const, code: 130 },
  { name: "SIGQUIT" as const, code: 131 },
  { name: "SIGTERM" as const, code: 143 },
]

// How long the app's `onSignal` hook may run before the process exits anyway, so cleanup that
// hangs never keeps a dead terminal app around.
const SIGNAL_TIMEOUT = 2000
/** How long a suspend waits for a SIGCONT before taking the terminal back anyway. */
const SUSPEND_RESTART = 100

/** A signal that ends an app, with the code the shell expects. @experimental */
type SignalName = "SIGHUP" | "SIGINT" | "SIGQUIT" | "SIGTERM"

/**
 * Takes over the terminal: the alternate screen, or the rows below the cursor when `inline`, raw
 * keys, bracketed paste. The terminal is put back by `restore`, on exit, on a crash, and on a
 * signal; `suspend` puts it back and stops the process until `SIGCONT` takes it again. With
 * `plain`, it takes nothing over: no escape sequence is written, and keys are still read.
 * @experimental
 */
function bindTerminal(options: TerminalOptions) {
  const customInput = options.input
  const customOutput = options.output
  const reader = createKeyReader(options.keyDelays)
  const inline = options.inline ?? false
  // The capture in force, which the app can change while it runs.
  let mouse = inline ? "off" : mouseMode(options.mouse)
  const plain =
    options.plain ??
    plainOutput(
      process.env,
      customOutput ? customOutput.isTTY === true : process.stdout.isTTY === true,
    )
  let bound = false
  let suspended = false
  // Whether this app turned bracketed paste on in the input terminal itself.
  let pasteOn = false
  // Keeps the event loop alive while stopped: resumed, the process must still be there to take
  // the terminal again.
  let keeper: ReturnType<typeof setInterval> | null = null
  // Takes the terminal back when a suspend sent no SIGCONT: a stop some systems ignore.
  let restartTimer: ReturnType<typeof setTimeout> | null = null
  // stdin and stdout keep their one listener across suspends: leaving removes neither, so entering
  // must not add a second one.
  let inputWatched = false
  let resizeWatched = false
  // The size the app was last told about: a resize while suspended is replayed from the stream's
  // own size when the app takes it again.
  let lastSize = size()
  // A signal ends the app once: the hook may await, and a second signal in that time exits.
  let terminating = false
  // What the terminal answered about its size in pixels: one cell's, the screen's, or both. A
  // screen report is dropped when the terminal resizes and asked for again, since it describes the
  // old window; a cell report still holds, and gives the new screen's size.
  let cellReport: PixelSize | null = null
  let screenReport: PixelSize | null = null
  const signals = SIGNALS.map(({ name, code }) => ({
    name,
    handler: () => {
      void terminate(code, name)
    },
  }))

  function size() {
    if (customOutput) {
      return { columns: customOutput.columns || 80, rows: customOutput.rows || 24 }
    }
    return { columns: process.stdout.columns || 80, rows: process.stdout.rows || 24 }
  }
  /** One cell's size in pixels: reported, or worked out from the screen's report. */
  function cellSize(): PixelSize | null {
    if (cellReport) {
      return cellReport
    }
    if (!screenReport) {
      return null
    }
    const screen = size()
    return {
      width: Math.max(1, Math.round(screenReport.width / screen.columns)),
      height: Math.max(1, Math.round(screenReport.height / screen.rows)),
    }
  }
  /** The screen's size in pixels: reported, or one cell's size times the cells it has. */
  function pixelSize(): PixelSize | null {
    if (screenReport) {
      return screenReport
    }
    if (!cellReport) {
      return null
    }
    const screen = size()
    return {
      width: cellReport.width * screen.columns,
      height: cellReport.height * screen.rows,
    }
  }
  function reportPixels() {
    options.onPixels?.(cellSize(), pixelSize())
  }
  /** Asks for the screen's size in pixels and one cell's: `CSI 14t` and `CSI 16t`. */
  function askPixels() {
    if (!plain) {
      write("\x1b[14t\x1b[16t")
    }
  }
  /** Takes a terminal's report of a size in pixels: `CSI 4 ; height ; width t`, or `CSI 6 ...`. */
  function readPixels(report: string) {
    const parts = report.slice(1, -1).split(";")
    if (parts.length !== 3) {
      return false
    }
    const code = parseInt(parts[0] ?? "", 10)
    const height = parseInt(parts[1] ?? "", 10)
    const width = parseInt(parts[2] ?? "", 10)
    if (!(width > 0 && height > 0) || (code !== 4 && code !== 6)) {
      return false
    }
    const found = { width, height }
    if (code === 6) {
      cellReport = found
    } else {
      screenReport = found
    }
    reportPixels()
    return true
  }
  function write(bytes: Uint8Array | string) {
    if (customOutput) {
      customOutput.write(bytes)
    } else {
      process.stdout.write(bytes)
    }
  }
  function rawMode(on: boolean) {
    if (customInput) {
      if (customInput.isTTY && customInput.setRawMode) {
        customInput.setRawMode(on)
      }
    } else if (process.stdin.isTTY) {
      process.stdin.setRawMode(on)
    }
  }
  /** Turns bracketed paste on or off in the terminal stdin is attached to; false when it can't. */
  function frameInput(on: boolean) {
    if (customInput) {
      if (!customInput.write) {
        return false
      }
      try {
        customInput.write(on ? PASTE_ON : PASTE_OFF)
        return true
      } catch {
        return false
      }
    }
    try {
      writeSync(process.stdin.fd, on ? PASTE_ON : PASTE_OFF)
      return true
    } catch {
      return false
    }
  }
  // A character can arrive split across two reads: the decoder keeps its first bytes.
  const decoder = new TextDecoder()
  // A read that ends partway through a sequence holds its prefix: flush it when its deadline
  // passes, so a lone Esc still arrives and an abandoned report never waits forever.
  let flushTimer: ReturnType<typeof setTimeout> | null = null
  function scheduleFlush() {
    if (flushTimer !== null) {
      clearTimeout(flushTimer)
      flushTimer = null
    }
    const delay = reader.flushDelay()
    if (delay > 0) {
      flushTimer = setTimeout(() => {
        flushTimer = null
        if (bound) {
          deliver(reader.flush())
        }
      }, delay)
    }
  }
  /** Keeps the terminal's answer about its pixels to itself; true when the key was one. */
  function readReply(item: Key) {
    return (
      item.name === "reply" &&
      item.text.startsWith("[") &&
      item.text.endsWith("t") &&
      readPixels(item.text)
    )
  }
  /**
   * Gives a read's keys to the app, without the pixel-size answers: together when it takes
   * batches, else one at a time.
   */
  function deliver(keys: Key[]) {
    let kept: Key[] | null = null
    for (let index = 0; index < keys.length; index++) {
      if (readReply(keys[index])) {
        if (!kept) {
          kept = keys.slice(0, index)
        }
      } else if (kept) {
        kept.push(keys[index])
      }
    }
    const out = kept ?? keys
    if (out.length === 0) {
      return
    }
    if (options.onKeys) {
      options.onKeys(out)
    } else {
      for (const item of out) {
        options.onKey(item)
      }
    }
  }
  const onData = (chunk: Uint8Array) => {
    if (!bound) {
      return
    }
    deliver(reader.read(decoder.decode(chunk, { stream: true })))
    scheduleFlush()
  }
  const onResize = () => {
    if (!bound) {
      return
    }
    lastSize = size()
    // The old screen report describes the old window; the cell size still holds.
    screenReport = null
    options.onResize?.(lastSize)
    reportPixels()
    askPixels()
  }

  /** Puts the terminal back: every mode the app turned on, the cursor shown, and the screen it took. */
  function leave() {
    // Before the `bound` guard: a restore or exit while suspended has already given the
    // terminal back, but must still stop a pending restart, and a SIGCONT that comes later must
    // not take the terminal back.
    if (restartTimer !== null) {
      clearTimeout(restartTimer)
      restartTimer = null
    }
    if (keeper !== null) {
      clearInterval(keeper)
      keeper = null
    }
    suspended = false
    unwatch("SIGCONT", onContinue)
    unwatch("SIGTSTP", suspend)
    if (!bound) {
      return
    }
    bound = false
    if (flushTimer !== null) {
      clearTimeout(flushTimer)
      flushTimer = null
    }
    if (pasteOn) {
      frameInput(false)
      pasteOn = false
    }
    inputFramed = true
    if (!plain) {
      if (options.onRestore) {
        write(options.onRestore())
      }
      write(
        // Ends a synchronized update a signal caught in the middle of.
        "\x1b[?2026l" +
          (options.keyEvents ? EVENTS_OFF : mouse === "off" ? "" : FOCUS_OFF) +
          (mouse === "off" ? "" : MOUSE_OFF) +
          (inline ? LEAVE_INLINE : LEAVE),
      )
    }
    rawMode(false)
    if (customInput) {
      customInput.pause()
      if (inputWatched) {
        if (customInput.off) {
          customInput.off("data", onData)
          inputWatched = false
        } else if (customInput.removeListener) {
          customInput.removeListener("data", onData)
          inputWatched = false
        }
      }
    } else {
      process.stdin.pause()
    }
    if (customOutput && resizeWatched) {
      if (customOutput.off) {
        customOutput.off("resize", onResize)
        resizeWatched = false
      } else if (customOutput.removeListener) {
        customOutput.removeListener("resize", onResize)
        resizeWatched = false
      }
    }
    process.off("exit", onExit)
    process.off("uncaughtException", onCrash)
    for (const { name, handler } of signals) {
      unwatch(name, handler)
    }
  }

  /**
   * Changes how much of the mouse the terminal sends while the app runs: `true` for moves and
   * drags, `{ motion: false }` for clicks and the wheel, or false for none and alternate scroll.
   * The capture in force is the one given back on suspend, exit, or a signal.
   */
  function setMouse(setting: boolean | MouseOptions) {
    const next = inline ? "off" : mouseMode(setting)
    if (next === mouse) {
      return
    }
    const previous = mouse
    mouse = next
    if (!bound || plain) {
      return
    }
    if (!options.keyEvents && (previous === "off") !== (next === "off")) {
      write(next === "off" ? FOCUS_OFF : FOCUS_ON)
    }
    if (previous !== "off") {
      write(MOUSE_OFF)
    }
    if (next === "motion") {
      write(MOUSE_ON)
    } else if (next === "clicks") {
      write(MOUSE_CLICKS_ON)
    } else {
      // Capture off: the wheel goes back to moving the focused part with arrow keys.
      write(ALT_SCROLL_ON)
    }
  }

  /** Takes the terminal again, after a suspend. */
  function enter() {
    bound = true
    inputFramed = !plain
    scheduleFlush()
    if (!plain) {
      write(
        (inline ? ENTER_INLINE : ENTER) +
          (options.keyEvents ? EVENTS_ON : mouse === "off" ? "" : FOCUS_ON) +
          (mouse === "motion"
            ? MOUSE_ON
            : mouse === "clicks"
              ? MOUSE_CLICKS_ON
              : inline
                ? ""
                : ALT_SCROLL_ON),
      )
    } else {
      // Plain output writes no modes anywhere, so bracketed paste goes to the input terminal
      // itself. Without it a lone pasted key would look like a typed one.
      const inputTTY = customInput ? customInput.isTTY === true : process.stdin.isTTY === true
      // A lone key in a plain-output app may be an unframed paste even with bracketed paste on:
      // confirm asks for a letter and a separate Enter.
      inputFramed = false
      if (inputTTY) {
        pasteOn = frameInput(true)
      }
    }
    rawMode(true)
    if (customInput) {
      // A stream with no off or removeListener keeps the one listener across suspends; `bound`
      // gates what it delivers.
      if (!inputWatched) {
        customInput.on("data", onData)
        inputWatched = true
      }
      customInput.resume()
    } else {
      if (!inputWatched) {
        process.stdin.on("data", onData)
        inputWatched = true
      }
      process.stdin.resume()
    }
    if (!plain) {
      if (customOutput) {
        if (customOutput.on && !resizeWatched) {
          customOutput.on("resize", onResize)
          resizeWatched = true
        }
      } else if (!resizeWatched) {
        process.stdout.on("resize", onResize)
        resizeWatched = true
      }
    }
    process.on("exit", onExit)
    watch("SIGCONT", onContinue)
    watch("SIGTSTP", suspend)
    process.on("uncaughtException", onCrash)
    for (const { name, handler } of signals) {
      watch(name, handler)
    }
    askPixels()
    reportPixels()
  }

  function restore() {
    leave()
  }

  /** Puts the terminal back, runs the app's cleanup, and exits with the signal's code. */
  async function terminate(code: number, name: SignalName) {
    if (terminating) {
      return
    }
    terminating = true
    try {
      options.onSignalStart?.()
    } catch {
      // Stopping the app comes before the terminal is put back; its failure must not keep it.
    }
    leave()
    const timer = setTimeout(() => process.exit(code), SIGNAL_TIMEOUT)
    try {
      await options.onSignal?.(name)
    } catch {
      // The app's cleanup failed; the terminal is already back, so exit anyway.
    }
    clearTimeout(timer)
    process.exit(code)
  }

  const onExit = () => leave()

  function onCrash(error: Error | string | number | boolean | bigint | null | undefined) {
    leave()
    let text = "Unknown error"
    if (typeof error === "object" && error !== null) {
      text = error.stack ?? error.message
    } else if (typeof error === "string") {
      text = error
    } else if (error === null) {
      text = "null"
    } else if (error === undefined) {
      text = "undefined"
    } else {
      text = `${error}`
    }
    process.stderr.write(`${text}\n`)
    process.exit(1)
  }

  function suspend() {
    if (!bound || suspended) {
      return
    }
    leave()
    // Set after leaving, which clears it: a restore while stopped gives the terminal back for
    // good, and the SIGCONT that follows must not take it again.
    suspended = true
    keeper = setInterval(() => {}, 1000)
    watch("SIGCONT", onContinue)
    // Our SIGTSTP listener is gone, so the signal stops the process as the shell's Ctrl+Z does.
    try {
      process.kill(process.pid, "SIGTSTP")
    } catch {
      // A platform without job control: take the terminal back and draw it again.
      suspended = false
      if (keeper !== null) {
        clearInterval(keeper)
        keeper = null
      }
      restart()
      return
    }
    // A system may ignore the stop, for a process in an orphaned process group, and send no
    // SIGCONT. Timers do not run while the process is stopped, so this reaches a real stop only
    // once it is continued, and onContinue clears it.
    restartTimer = setTimeout(onContinue, SUSPEND_RESTART)
  }

  /** Takes the terminal again and draws it, after a suspend or a failed one. */
  function restart() {
    enter()
    const next = size()
    if (next.columns !== lastSize.columns || next.rows !== lastSize.rows) {
      lastSize = next
      options.onResize?.(next)
    }
    options.onResume?.()
  }

  function onContinue() {
    if (restartTimer !== null) {
      clearTimeout(restartTimer)
      restartTimer = null
    }
    unwatch("SIGCONT", onContinue)
    if (!suspended) {
      return
    }
    suspended = false
    if (keeper !== null) {
      clearInterval(keeper)
      keeper = null
    }
    restart()
  }

  enter()

  return {
    get columns() {
      return size().columns
    },
    get rows() {
      return size().rows
    },
    /** One cell's size in device pixels, or null when the terminal hasn't reported it. */
    get cellSize(): PixelSize | null {
      return cellSize()
    },
    /** The screen's size in device pixels, or null when the terminal hasn't reported it. */
    get pixelSize(): PixelSize | null {
      return pixelSize()
    },
    /** Writes bytes as they are: a renderer's frame. */
    write: (bytes: Uint8Array | string) => write(bytes),
    /**
     * Puts text on the system clipboard, through the terminal (OSC 52): it works over SSH too.
     * Some terminals ask first, or need it turned on.
     */
    copy: (text: string) => {
      if (!plain) {
        write(`\x1b]52;c;${base64(text)}\x07`)
      }
    },
    /** Asks for the terminal's background color; the answer comes as a `reply` key. */
    askBackground: () => {
      if (!plain) {
        write("\x1b]11;?\x1b\\")
      }
    },
    /** Changes how much of the mouse the terminal sends, while the app runs. */
    setMouse,
    /** Puts the terminal back and stops the process until it's continued. */
    suspend,
    restore,
  }
}

/** @experimental */
type Terminal = ReturnType<typeof bindTerminal>

export {
  base64,
  bindTerminal,
  CURSOR_DEFAULT,
  LEAVE,
  MOUSE_OFF,
  type MouseOptions,
  pasteFramed,
  type PixelSize,
  plainOutput,
  type SignalName,
  type Terminal,
  type TerminalInput,
  type TerminalOptions,
  type TerminalOutput,
}
