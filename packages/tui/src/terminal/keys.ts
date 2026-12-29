/** @experimental */
type KeyName =
  | "char"
  | "enter"
  | "newline"
  | "tab"
  | "backspace"
  | "delete"
  | "insert"
  | "escape"
  | "up"
  | "down"
  | "left"
  | "right"
  | "home"
  | "end"
  | "pageup"
  | "pagedown"
  | "f1"
  | "f2"
  | "f3"
  | "f4"
  | "f5"
  | "f6"
  | "f7"
  | "f8"
  | "f9"
  | "f10"
  | "f11"
  | "f12"
  | "copy"
  | "paste"
  | "reply"
  | "shift"
  | "ctrl"
  | "alt"
  | "focus"
  | "blur"
  | "mouse"

/**
 * What happened to a key. Only a terminal asked for every key's events (`keyEvents`) sends
 * `repeat` and `release`; elsewhere each key is a `press`, and a held key presses again.
 * @experimental
 */
type KeyEvent = "press" | "repeat" | "release"

/**
 * What the mouse did: a button pressed or let go, moved with one held (`drag`) or none, or the
 * wheel turned.
 * @experimental
 */
type MouseAction =
  | "press"
  | "release"
  | "drag"
  | "move"
  | "scroll-up"
  | "scroll-down"
  | "scroll-left"
  | "scroll-right"

/** @experimental */
type MouseButton = "left" | "middle" | "right" | "none"

/**
 * The mouse, from a terminal asked for it: what it did, with which button, at which cell.
 * @experimental
 */
interface Mouse {
  action: MouseAction
  button: MouseButton
  /** The cell's column, from 0 at the left. */
  x: number
  /** The cell's row, from 0 at the top. */
  y: number
}

/**
 * A key from the terminal. `paste` is a whole bracketed paste, as text, which never acts as keys.
 * `copy` is Cmd+C when the terminal passes it on.
 * `reply` is the terminal's answer to a question asked of it. With `keyEvents`, `shift`, `ctrl`
 * and `alt` come as keys of their own, and `focus` and `blur` say the window got or lost the focus.
 * @experimental
 */
interface Key {
  /** Which key. Letters, digits and symbols are `char`, with the character in `text`. */
  name: KeyName
  /** The character typed, the pasted text, or the reply. */
  text: string
  /**
   * The key itself, whatever its modifiers make it type: `a` for both a and A, `space` for the
   * space bar, and the name for every other key. What a held key is known by.
   */
  base: string
  event: KeyEvent
  ctrl: boolean
  alt: boolean
  shift: boolean
  /**
   * Which byte a `newline` came from: `"cr"` for Enter's `0d`, and `"lf"` for `0a`, as Ctrl+J
   * sends it. Undefined for every other key.
   */
  newline?: "cr" | "lf"
  /** What the mouse did, for a `mouse` key. */
  mouse?: Mouse
  /**
   * The only key in its read from the terminal: a keystroke of its own, never part of a paste
   * or a burst of input. Keys that act (confirm, delete, quit) need it.
   */
  alone: boolean
}

const ESC = "\x1b"
// The introducer of an SS3 sequence, which F1 to F4 and a few keys start with.
const SS3 = "O"
const PASTE_START = "\x1b[200~"
const PASTE_END = "\x1b[201~"
const REPLY_OSC = "\x1b]"
// The kitty graphics protocol's answers, an APC: `ESC _ G ... ESC \`.
const REPLY_APC = "\x1b_"

const tildeKeys: Record<string, KeyName> = {
  "1": "home",
  "2": "insert",
  "3": "delete",
  "4": "end",
  "5": "pageup",
  "6": "pagedown",
  "7": "home",
  "8": "end",
  "11": "f1",
  "12": "f2",
  "13": "f3",
  "14": "f4",
  "15": "f5",
  "17": "f6",
  "18": "f7",
  "19": "f8",
  "20": "f9",
  "21": "f10",
  "23": "f11",
  "24": "f12",
}

const letterKeys: Record<string, KeyName> = {
  A: "up",
  B: "down",
  C: "right",
  D: "left",
  H: "home",
  F: "end",
  P: "f1",
  Q: "f2",
  R: "f3",
  S: "f4",
}

function baseOf(name: KeyName, text: string) {
  if (name !== "char") {
    return name
  }
  return text === " " ? "space" : text.toLowerCase()
}

function key(
  name: KeyName,
  text = "",
  modifiers: number = 0,
  event: KeyEvent = "press",
  base = baseOf(name, text),
): Key {
  const bits = Math.max(0, modifiers - 1)
  // One key order, with every field, so no later write changes a key's shape.
  return {
    name,
    text,
    base,
    event,
    ctrl: (bits & 4) !== 0,
    alt: (bits & 2) !== 0,
    shift: (bits & 1) !== 0,
    newline: undefined,
    mouse: undefined,
    alone: false,
  }
}

/** A `newline`, saying which byte it came from. */
function newlineKey(modifiers: number, from: "cr" | "lf", event: KeyEvent = "press"): Key {
  const item = key("newline", "", modifiers, event)
  item.newline = from
  return item
}

function controlKey(code: number, alt: boolean): Key {
  const modifiers = alt ? 3 : 1
  if (code === 0x0d) {
    return alt ? newlineKey(modifiers, "cr") : key("enter")
  }
  if (code === 0x0a) {
    return newlineKey(modifiers, "lf")
  }
  if (code === 0x09) {
    return key("tab", "", modifiers)
  }
  if (code === 0x7f) {
    return key("backspace", "", modifiers)
  }
  if (code === 0x00) {
    return key("char", " ", alt ? 7 : 5)
  }
  return key("char", String.fromCharCode(code + 96), alt ? 7 : 5)
}

function fromCodePoint(
  code: number,
  modifiers: number,
  event: KeyEvent = "press",
  typed = "",
): Key {
  if (code === 13) {
    // Only Shift, Alt or Ctrl turn Enter into a newline: the lock bits, which the protocol also
    // sets, leave it the Enter key.
    return ((modifiers - 1) & 7) !== 0
      ? newlineKey(modifiers, "cr", event)
      : key("enter", "", 1, event)
  }
  if (code === 9) {
    return key("tab", "", modifiers, event)
  }
  if (code === 27) {
    return key("escape", "", modifiers, event)
  }
  if (code === 127 || code === 8) {
    return key("backspace", "", modifiers, event)
  }
  const plain = String.fromCodePoint(code)
  return key("char", typed || plain, modifiers, event, baseOf("char", plain))
}

// The kitty keyboard protocol's own codes, in Unicode's private use area.
const PRIVATE_START = 57344
const PRIVATE_END = 63743
const modifierKeys: Record<number, KeyName> = {
  57441: "shift",
  57442: "ctrl",
  57443: "alt",
  57447: "shift",
  57448: "ctrl",
  57449: "alt",
}
// The keypad, from 57399: digits, then . / * - + Enter =, then the keys it moves with.
const KEYPAD_TEXT = "0123456789./*-+"
const keypadKeys: Record<number, KeyName> = {
  57414: "enter",
  57417: "left",
  57418: "right",
  57419: "up",
  57420: "down",
  57421: "pageup",
  57422: "pagedown",
  57423: "home",
  57424: "end",
  57425: "insert",
  57426: "delete",
}

/** What happened to the key, from a `modifiers:event` field. */
function eventOf(field: string): KeyEvent {
  const event = field.split(":")[1]
  return event === "2" ? "repeat" : event === "3" ? "release" : "press"
}

/** A `CSI code ; modifiers:event ; text u` key: the kitty keyboard protocol's form. */
function codeKey(parts: string[], modifiers: number, event: KeyEvent): Key | null {
  const code = parseInt((parts[0] ?? "").split(":")[0] ?? "", 10) || 0
  const modifier = modifierKeys[code]
  if (modifier) {
    return key(modifier, "", modifiers, event)
  }
  // With Super, Hyper or Meta held, as Cmd is, the key is the system's, never text.
  if ((modifiers - 1) & 56) {
    return code === 99 && ((modifiers - 1) & 63) === 8 ? key("copy", "", modifiers, event) : null
  }
  if (code >= 57399 && code < 57399 + KEYPAD_TEXT.length) {
    return key("char", KEYPAD_TEXT[code - 57399] ?? "", modifiers, event)
  }
  const keypad = keypadKeys[code]
  if (keypad) {
    return key(keypad, "", modifiers, event)
  }
  // A character a key can't have: a missing field, zero, a surrogate, or the kitty protocol's
  // private use area. Skip the sequence as an unknown one rather than typing a broken character.
  if (
    code <= 0 ||
    code > 0x10ffff ||
    (code >= 0xd800 && code <= 0xdfff) ||
    (code >= PRIVATE_START && code <= PRIVATE_END)
  ) {
    return null
  }
  const typed = parts[2]
  let text = ""
  if (typed) {
    for (const unit of typed.split(":")) {
      const point = parseInt(unit, 10)
      if (
        point > 0x1f &&
        point <= 0x10ffff &&
        (point < 0xd800 || point > 0xdfff) &&
        (point < PRIVATE_START || point > PRIVATE_END)
      ) {
        text += String.fromCodePoint(point)
      }
    }
  }
  return fromCodePoint(code, modifiers, event, text)
}

const BUTTONS: MouseButton[] = ["left", "middle", "right", "none"]
const SCROLLS: MouseAction[] = ["scroll-up", "scroll-down", "scroll-left", "scroll-right"]

/** An SGR mouse report: `ESC [ < button ; x ; y M`, or `m` as a button's let go. */
function mouseKey(params: string, final: string): Key | null {
  const parts = params.slice(1).split(";")
  const code = parseInt(parts[0] ?? "", 10)
  const x = parseInt(parts[1] ?? "", 10)
  const y = parseInt(parts[2] ?? "", 10)
  // The extra buttons, from 128, have no name here.
  if (!(code >= 0 && code < 128 && x >= 1 && y >= 1) || (final !== "M" && final !== "m")) {
    return null
  }
  const item = key("mouse", "", 1 + ((code >> 2) & 7))
  const button = BUTTONS[code & 3] ?? "none"
  let action: MouseAction = final === "m" ? "release" : "press"
  if (code & 64) {
    action = SCROLLS[code & 3] ?? "scroll-up"
  } else if (code & 32) {
    action = button === "none" ? "move" : "drag"
  }
  item.mouse = { action, button: code & 64 ? "none" : button, x: x - 1, y: y - 1 }
  return item
}

/** A CSI sequence's key: `ESC [ params final`. */
function csiKey(params: string, final: string): Key | null {
  if (params.startsWith("<")) {
    return mouseKey(params, final)
  }
  if (params === "" && (final === "I" || final === "O")) {
    return key(final === "I" ? "focus" : "blur")
  }
  if (params.startsWith("?")) {
    return null
  }
  if (final === "t") {
    // A size the terminal reports: `CSI 4 ; height ; width t` for the screen in pixels, or
    // `CSI 6 ; height ; width t` for one cell. The text keeps its introducer, so it can't be
    // mistaken for an OSC or APC reply.
    const report = params.split(";")
    if (
      report.length === 3 &&
      /^[0-9]+$/.test(report[0] ?? "") &&
      /^[0-9]+$/.test(report[1] ?? "") &&
      /^[0-9]+$/.test(report[2] ?? "")
    ) {
      return key("reply", `[${params}t`)
    }
    return null
  }
  const parts = params.split(";")
  const modifiers = parseInt(parts[1] ?? "1", 10) || 1
  const event = eventOf(parts[1] ?? "")
  if (final === "~") {
    if (parts[0] === "27" && parts.length >= 3) {
      const code = parseInt(parts[2] ?? "", 10) || 0
      // A character a key can't have: a missing field, zero, a surrogate, or the kitty protocol's
      // private use area. Skip the sequence as an unknown one rather than throwing.
      if (
        code <= 0 ||
        code > 0x10ffff ||
        (code >= 0xd800 && code <= 0xdfff) ||
        (code >= PRIVATE_START && code <= PRIVATE_END)
      ) {
        return null
      }
      return fromCodePoint(code, modifiers, event)
    }
    const name = tildeKeys[parts[0] ?? ""]
    return name ? key(name, "", modifiers, event) : null
  }
  if (final === "u") {
    return codeKey(parts, modifiers, event)
  }
  if (final === "Z") {
    return key("tab", "", 2, event)
  }
  const name = letterKeys[final]
  return name ? key(name, "", modifiers, event) : null
}

function ss3Key(final: string) {
  if (final === "M") {
    return key("enter")
  }
  const digit = "pqrstuvwxy".indexOf(final)
  if (digit >= 0) {
    return key("char", KEYPAD_TEXT[digit])
  }
  return csiKey("", final)
}

/** A keystroke or a paste: not a reply, a release, a modifier alone, or the focus. */
function isTyped(item: Key) {
  if (item.event === "release") {
    return false
  }
  const name = item.name
  return (
    name !== "reply" &&
    name !== "focus" &&
    name !== "blur" &&
    name !== "shift" &&
    name !== "ctrl" &&
    name !== "alt" &&
    name !== "mouse"
  )
}

/**
 * How long the reader holds a prefix that may be the start of a longer sequence.
 * @experimental
 */
interface KeyReaderOptions {
  /**
   * How long a lone Esc waits for the rest of a sequence before it's delivered as `escape`:
   * 25 ms unless set. Zero delivers it at the end of its read, so a split sequence can't arrive.
   */
  escapeDelay?: number
  /**
   * How long an unfinished CSI, SS3, OSC, or APC prefix waits for its rest before it's discarded:
   * 250 ms unless set. A started paste waits for its end marker however long it takes. Zero
   * discards the prefix at the end of its read.
   */
  sequenceDelay?: number
}

/**
 * Turns what the terminal sends into keys, across reads: a paste or a reply can arrive in
 * pieces. A read that ends partway through a sequence holds its prefix for the next read;
 * `flushDelay()` says how long to wait, and `flush()` releases it. Unknown escape sequences are
 * skipped whole, so their bytes never become text.
 * @experimental
 */
function createKeyReader(options: KeyReaderOptions = {}) {
  const escapeDelay = options.escapeDelay ?? 25
  const sequenceDelay = options.sequenceDelay ?? 250
  let pasting = false
  let pasted = ""
  // A reply too long to hold is dropped up to its terminator: an OSC's BEL or ST, an APC's ST.
  // "" when nothing is being discarded.
  let discarding = ""
  let held = ""
  // How long the held prefix waits: `escapeDelay` for a lone Esc, otherwise `sequenceDelay`.
  let heldDelay = 0
  // Whether a held lone Esc was the only typed key in its read.
  let heldAlone = false

  function holdFor(prefix: string, delay: number) {
    held = prefix
    heldDelay = delay
  }

  function read(input: string) {
    const keys: Key[] = []
    let chunk: string
    if (
      held &&
      !pasting &&
      input.startsWith(ESC) &&
      !held.startsWith(REPLY_OSC) &&
      !held.startsWith(REPLY_APC)
    ) {
      // The next read starts another sequence. A lone Esc before it is the Alt prefix of the
      // doubled Esc that starts it, so keep both; a held Alt+Esc is a key of its own.
      if (held === ESC) {
        chunk = held + input
      } else if (held === ESC + ESC) {
        const escape = key("escape", "", 3)
        escape.alone = true
        keys.push(escape)
        chunk = input
      } else {
        chunk = input
      }
    } else {
      chunk = held + input
    }
    held = ""
    heldDelay = 0
    heldAlone = false
    let index = 0
    while (index < chunk.length) {
      if (pasting) {
        const close = chunk.indexOf(PASTE_END, index)
        if (close < 0) {
          // The end marker can arrive in pieces: keep its longest start for the next read.
          const tail = chunk.slice(index)
          let keep = 0
          for (let size = Math.min(PASTE_END.length - 1, tail.length); size > 0; size--) {
            if (tail.endsWith(PASTE_END.slice(0, size))) {
              keep = size
              break
            }
          }
          pasted += tail.slice(0, tail.length - keep)
          if (keep > 0) {
            // A paste's end marker is kept whole; a paste body waits as long as it takes.
            holdFor(tail.slice(tail.length - keep), 0)
          }
          break
        }
        keys.push(key("paste", pasted + chunk.slice(index, close)))
        pasting = false
        pasted = ""
        index = close + PASTE_END.length
        continue
      }
      if (discarding) {
        const st = chunk.indexOf("\x1b\\", index)
        const bell = discarding === "osc" ? chunk.indexOf("\x07", index) : -1
        const close = st < 0 ? bell : bell < 0 ? st : Math.min(st, bell)
        if (close < 0) {
          // A split ST's first half waits whole for the next read.
          if (chunk.length > index && chunk.endsWith(ESC)) {
            holdFor(ESC, sequenceDelay)
          }
          break
        }
        discarding = ""
        index = close + (close === bell ? 1 : 2)
        continue
      }
      if (chunk.startsWith(PASTE_START, index)) {
        pasting = true
        index += PASTE_START.length
        continue
      }
      if (chunk.startsWith(REPLY_APC, index)) {
        const close = chunk.indexOf("\x1b\\", index)
        if (close < 0) {
          if (chunk.length - index < 4096) {
            holdFor(chunk.slice(index), sequenceDelay)
            break
          }
          // Past what can be held: drop the rest up to its ST rather than type it.
          discarding = "apc"
          index += 2
          continue
        }
        keys.push(key("reply", chunk.slice(index + 2, close)))
        index = close + 2
        continue
      }
      if (chunk.startsWith(REPLY_OSC, index)) {
        const bell = chunk.indexOf("\x07", index)
        const st = chunk.indexOf("\x1b\\", index)
        const close = bell < 0 ? st : st < 0 ? bell : Math.min(bell, st)
        if (close < 0) {
          if (chunk.length - index < 256) {
            holdFor(chunk.slice(index), sequenceDelay)
            break
          }
          // Past what can be held: drop the rest up to its BEL or ST rather than type it.
          discarding = "osc"
          index += 2
          continue
        }
        keys.push(key("reply", chunk.slice(index + 2, close)))
        index = close + (close === bell ? 1 : 2)
        continue
      }
      const char = chunk[index]
      if (char === ESC) {
        const next = chunk[index + 1]
        // Without the kitty keyboard protocol, a terminal sends Alt as an ESC prefix
        // (metaSendsEscape): a doubled Esc before a sequence is Alt held with it, and the pair
        // itself is Alt+Escape before any other key.
        const alt = next === ESC
        const at = alt ? index + 1 : index
        if (alt) {
          if (
            chunk.startsWith(PASTE_START, at) ||
            chunk.startsWith(REPLY_OSC, at) ||
            chunk.startsWith(REPLY_APC, at)
          ) {
            // A paste or a reply is not a key: the stray Esc before it is a plain Escape.
            keys.push(key("escape"))
            index = at
            continue
          }
        }
        const symbol = chunk[at + 1]
        if (symbol === "[" || symbol === SS3) {
          let end = at + 2
          while (
            end < chunk.length &&
            chunk.charCodeAt(end) >= 0x30 &&
            chunk.charCodeAt(end) <= 0x3f
          ) {
            end++
          }
          while (
            end < chunk.length &&
            chunk.charCodeAt(end) >= 0x20 &&
            chunk.charCodeAt(end) <= 0x2f
          ) {
            end++
          }
          if (end >= chunk.length) {
            if (chunk.length - index < 32) {
              holdFor(chunk.slice(index), sequenceDelay)
              break
            }
            index = end
            continue
          }
          const final = chunk[end] ?? ""
          const parsed =
            symbol === SS3 && end === at + 2
              ? ss3Key(final)
              : csiKey(chunk.slice(at + 2, end), final)
          if (parsed) {
            if (alt) {
              parsed.alt = true
            }
            keys.push(parsed)
            index = end + 1
            continue
          }
          // The byte that ended the sequence can be the first unit of a non-BMP character.
          // Step over the whole character, whether it's typed or discarded, so its trailing
          // surrogate is never read as a key of its own.
          const point = chunk.codePointAt(end)
          const width = point !== undefined && point > 0xffff ? 2 : 1
          if (!alt && point !== undefined && end === at + 2 && point >= 0x20 && point !== 0x7f) {
            // A bare introducer and an unknown final byte: the prefix was abandoned, so the
            // character is typed text rather than the sequence's swallowed end.
            keys.push(key("char", String.fromCodePoint(point)))
          }
          index = end + width
          continue
        }
        if (symbol === undefined) {
          holdFor(chunk.slice(index), escapeDelay)
          break
        }
        if (alt) {
          // The pair is Alt+Escape; the key after it is a key of its own, not Alt-held.
          keys.push(key("escape", "", 3))
          index = at + 1
          continue
        }
        const code = symbol.charCodeAt(0)
        if (code < 0x20 || code === 0x7f) {
          keys.push(controlKey(code, true))
          index = at + 2
          continue
        }
        const point = chunk.codePointAt(at + 1) ?? code
        keys.push(key("char", String.fromCodePoint(point), 3))
        index = at + 2 + (point > 0xffff ? 1 : 0)
        continue
      }
      const code = chunk.charCodeAt(index)
      if (code < 0x20 || code === 0x7f) {
        keys.push(controlKey(code, false))
        index += code === 0x0d && chunk[index + 1] === "\n" ? 2 : 1
        continue
      }
      const point = chunk.codePointAt(index) ?? code
      keys.push(key("char", String.fromCodePoint(point)))
      index += point > 0xffff ? 2 : 1
    }
    let typed = 0
    for (const item of keys) {
      if (isTyped(item)) {
        typed++
      }
    }
    // A trailing Escape or Alt+Escape is still part of its read, so it keeps an earlier key from
    // being the read's only keystroke.
    if (typed + (held === ESC || held === ESC + ESC || held === ESC + SS3 ? 1 : 0) === 1) {
      for (const item of keys) {
        if (isTyped(item) && item.name !== "paste") {
          item.alone = true
        }
      }
    }
    if (held === ESC || held === ESC + ESC || held === ESC + SS3) {
      // A held Esc, Alt+Escape or SS3 introducer is a key of its own when nothing else was typed.
      heldAlone = typed === 0
    }
    if ((held && heldDelay === 0) || (discarding && sequenceDelay === 0)) {
      // A delay of zero has no deadline to wait for: what the read held back, and the reply it
      // was dropping, come with it.
      for (const item of flush()) {
        keys.push(item)
      }
    }
    return keys
  }

  /** How long to wait after a read before calling `flush`, or 0 when no deadline is running. */
  function flushDelay() {
    if (discarding) {
      // A reply that's still arriving gets the same deadline, so a terminator that never comes
      // can't swallow what's typed after it.
      return sequenceDelay
    }
    return held ? heldDelay : 0
  }

  /**
   * Releases what a read held back: a lone Esc becomes `escape`, a held SS3 introducer becomes
   * Alt+Shift+O, and an unfinished CSI, OSC, or APC prefix is discarded. A reply past its hold cap
   * stops being discarded: what follows it is read as keys again. A paste that's still arriving is
   * left alone.
   */
  function flush() {
    if (pasting) {
      return []
    }
    if (discarding) {
      discarding = ""
      held = ""
      heldDelay = 0
      heldAlone = false
      return []
    }
    if (!held) {
      return []
    }
    const prefix = held
    const alone = heldAlone
    held = ""
    heldDelay = 0
    heldAlone = false
    if (prefix === ESC) {
      const escape = key("escape")
      escape.alone = alone
      return [escape]
    }
    if (prefix === ESC + ESC) {
      // A doubled Esc held for its deadline is Alt+Escape; it is alone only when its read held
      // nothing else.
      const escape = key("escape", "", 3)
      escape.alone = alone
      return [escape]
    }
    if (prefix === ESC + SS3) {
      // An SS3 introducer with no final byte is the Alt+Shift+O that stands for it, not a lost key.
      const letter = key("char", "O", 4)
      letter.alone = alone
      return [letter]
    }
    return []
  }

  return { read, flush, flushDelay }
}

/** @experimental */
type KeyReader = ReturnType<typeof createKeyReader>

function shortcutParts(shortcut: string) {
  return shortcut === "cmd+c" ? ["copy"] : shortcut.split("+")
}

/**
 * A shortcut like `"ctrl+k"`, `"alt+enter"`, `"shift+tab"` or `"ctrl+space"`, matched against a
 * key. The space bar is `"space"`.
 * @experimental
 */
function matchesShortcut(item: Key, shortcut: string) {
  const parts = shortcutParts(shortcut.toLowerCase())
  const name = parts[parts.length - 1]
  const wants = (modifier: string) => parts.includes(modifier)
  if (wants("ctrl") !== item.ctrl || wants("alt") !== item.alt || wants("shift") !== item.shift) {
    return false
  }
  if (item.name !== "char") {
    return item.name === name
  }
  return item.text === " " ? name === "space" : item.text.toLowerCase() === name
}

export {
  createKeyReader,
  type Key,
  type KeyEvent,
  type KeyName,
  type KeyReader,
  type KeyReaderOptions,
  matchesShortcut,
  type Mouse,
  type MouseAction,
  type MouseButton,
  shortcutParts,
}
