import assert from "node:assert/strict"
import { test } from "node:test"
import { createKeyReader, matchesShortcut } from "../src/index.ts"

const read = (input: string) => createKeyReader().read(input)
const names = (input: string) => read(input).map((key) => key.name)
const keyNames = (items: { name: string }[]) => items.map((item) => item.name)

/** A reader fed an oversize reply in `step` sized reads, with the keys it produced by name. */
function fixedReply(intro: string, body: string, step: number, end: string) {
  const reader = createKeyReader()
  const keys: string[] = []
  for (let at = 0; at < body.length; at += step) {
    const start = at === 0 ? intro : ""
    for (const item of reader.read(start + body.slice(at, at + step))) {
      keys.push(item.ctrl && item.name === "char" ? `ctrl+${item.base}` : item.name)
    }
  }
  for (const name of keyNames(reader.read(end))) {
    keys.push(name)
  }
  return { reader, keys }
}

test("keys, modifiers and sequences", () => {
  assert.deepEqual(names("\x1b[A\x1b[1;5C\x1b[5~\x1bOP\x1b[Z"), [
    "up",
    "right",
    "pageup",
    "f1",
    "tab",
  ])
  const [ctrlRight] = read("\x1b[1;5C")
  assert.equal(ctrlRight.ctrl, true)
  const [ctrlK] = read("\x0b")
  assert.ok(matchesShortcut(ctrlK, "ctrl+k"))
  const [altX] = read("\x1bx")
  assert.ok(matchesShortcut(altX, "alt+x"))
  assert.ok(matchesShortcut(read("\x1b[Z")[0], "shift+tab"))
  assert.deepEqual(names("\r"), ["enter"])
  for (const newline of ["\n", "\x1b\r", "\x1b[13;2u", "\x1b[27;2;13~"]) {
    assert.deepEqual(names(newline), ["newline"], JSON.stringify(newline))
  }
  const escapeReader = createKeyReader()
  assert.deepEqual(escapeReader.read("\x1b"), [], "a lone Esc is held for its deadline")
  assert.deepEqual(
    escapeReader.flush().map((key) => key.name),
    ["escape"],
  )
  assert.deepEqual(names("\x1b[999q"), [], "an unknown sequence is skipped whole")
})

test("Ctrl+H keeps its own key beside Backspace", () => {
  const [ctrlH] = read("\x08")
  assert.equal(ctrlH.name, "char")
  assert.equal(ctrlH.base, "h")
  assert.equal(ctrlH.ctrl, true)
  assert.ok(matchesShortcut(ctrlH, "ctrl+h"))
  assert.ok(!matchesShortcut(ctrlH, "backspace"))
  const [backspace] = read("\x7f")
  assert.equal(backspace.name, "backspace")
})

test("a newline says which byte it came from", () => {
  const [cr] = read("\x1b\r")
  assert.equal(cr.name, "newline")
  assert.equal(cr.newline, "cr")
  const [lf] = read("\x1b\n")
  assert.equal(lf.name, "newline")
  assert.equal(lf.newline, "lf")
  assert.ok(matchesShortcut(lf, "alt+newline"))
  assert.equal(read("\n")[0]?.newline, "lf")
  assert.equal(read("\r")[0]?.newline, undefined, "Enter isn't a newline")
})

test("CRLF in one read is a single Enter", () => {
  assert.deepEqual(read("\r\n"), read("\r"))
  assert.deepEqual(names("a\r\n\r\n\n"), ["char", "enter", "enter", "newline"])
})

test("the application keypad sends digits and Enter as SS3 sequences", () => {
  for (const [digit, final] of Array.from("pqrstuvwxy").entries()) {
    assert.deepEqual(read(`\x1bO${final}`), read(String(digit)))
  }
  assert.deepEqual(read("\x1bOM"), read("\r"))
  const reader = createKeyReader()
  assert.deepEqual(reader.read("\x1bO"), [])
  assert.deepEqual(reader.read("u"), read("5"))
  assert.deepEqual(read("\x1b[p\x1b[M"), read("pM"), "CSI finals keep their meaning")
})

test("a held ESC O that times out is Alt+Shift+O", () => {
  const reader = createKeyReader()
  assert.deepEqual(reader.read("\x1bO"), [], "an SS3 introducer waits for its rest")
  assert.equal(reader.flushDelay(), 250)
  const [recovered] = reader.flush()
  assert.equal(recovered?.name, "char")
  assert.equal(recovered?.text, "O")
  assert.ok(recovered && matchesShortcut(recovered, "alt+shift+o"))
  assert.equal(recovered?.alone, true)
  // The keys that do complete an SS3 sequence are unchanged.
  assert.deepEqual(names("\x1bOP"), ["f1"])
  assert.deepEqual(names("\x1b[27;3;79~"), ["char"])
})

test("an escaped Enter keeps its alt modifier", () => {
  const [altEnter] = read("\x1b\r")
  assert.equal(altEnter.name, "newline")
  assert.equal(altEnter.alt, true)
  assert.ok(matchesShortcut(altEnter, "alt+newline"))
  assert.ok(!matchesShortcut(altEnter, "alt+enter"), "the key is named newline")
  assert.deepEqual(names("\r"), ["enter"], "a plain Enter is still enter")
})

test("a lone Esc is held for its deadline, then comes as Escape", () => {
  const reader = createKeyReader({ escapeDelay: 10, sequenceDelay: 20 })
  assert.deepEqual(reader.read("\x1b"), [])
  assert.equal(reader.flushDelay(), 10)
  const [escape] = reader.flush()
  assert.equal(escape?.name, "escape")
  assert.equal(escape?.alone, true)
  assert.equal(reader.flushDelay(), 0)
  assert.deepEqual(reader.flush(), [], "nothing is released twice")
})

test("a zero escape delay delivers a lone Esc with its read", () => {
  const reader = createKeyReader({ escapeDelay: 0 })
  const [escape] = reader.read("\x1b")
  assert.equal(escape?.name, "escape")
  assert.equal(escape?.alone, true)
  assert.equal(reader.flushDelay(), 0, "nothing waits for a deadline")
  const [letter] = reader.read("a")
  assert.equal(letter?.name, "char")
  assert.ok(!letter?.alt, "the next key isn't Alt-held")
})

test("a zero sequence delay releases an unfinished sequence with its read", () => {
  const reader = createKeyReader({ sequenceDelay: 0 })
  assert.deepEqual(reader.read("\x1b["), [], "an unfinished CSI is discarded at once")
  assert.equal(reader.flushDelay(), 0)
  const [letter] = reader.read("a")
  assert.equal(letter?.name, "char")
  assert.ok(!letter?.alt)
  const [recovered] = createKeyReader({ sequenceDelay: 0 }).read("\x1bO")
  assert.ok(recovered && matchesShortcut(recovered, "alt+shift+o"), "a held ESC O still arrives")
})

test("a partial CSI waits longer than a lone Esc and is discarded, not typed", () => {
  const reader = createKeyReader({ escapeDelay: 10, sequenceDelay: 20 })
  assert.deepEqual(reader.read("\x1b["), [])
  assert.equal(reader.flushDelay(), 20)
  assert.deepEqual(reader.flush(), [], "an unfinished CSI is discarded")
  assert.deepEqual(
    reader.read("a").map((key) => key.text),
    ["a"],
    "the next read is normal input",
  )
})

test("a held Esc joins the rest of a sequence in the next read", () => {
  const reader = createKeyReader()
  assert.deepEqual(reader.read("\x1b"), [])
  const [up] = reader.read("[A")
  assert.equal(up?.name, "up")
  assert.equal(reader.flushDelay(), 0)
})

test("a split CSI with modifiers joins into one key", () => {
  const reader = createKeyReader()
  assert.deepEqual(reader.read("\x1b[1;5"), [])
  const [right] = reader.read("C")
  assert.equal(right?.name, "right")
  assert.equal(right?.ctrl, true)
})

test("a held ESC [ does not eat the next read's text", () => {
  const reader = createKeyReader()
  assert.deepEqual(reader.read("\x1b["), [])
  const [typed] = reader.read("a")
  assert.equal(typed?.name, "char")
  assert.equal(typed?.text, "a")
  assert.equal(typed?.alone, true)
})

test("an abandoned CSI prefix types a non-BMP character whole", () => {
  const split = createKeyReader()
  assert.deepEqual(split.read("\x1b["), [])
  const splitKeys = split.read("👋")
  assert.equal(splitKeys.length, 1, "one key, not the character and a trailing surrogate")
  assert.equal(splitKeys[0]?.name, "char")
  assert.equal(splitKeys[0]?.text, "👋")

  const whole = createKeyReader().read("\x1b[👋")
  assert.equal(whole.length, 1)
  assert.equal(whole[0]?.text, "👋")
})

test("an unknown CSI with parameters discards a non-BMP character whole", () => {
  const reader = createKeyReader()
  assert.deepEqual(reader.read("\x1b[999"), [])
  assert.deepEqual(reader.read("👋"), [], "no lone trailing surrogate becomes a key")
})

test("a trailing Esc keeps another key in its read from being alone", () => {
  const letter = createKeyReader().read("y\x1b")[0]
  assert.equal(letter?.name, "char")
  assert.equal(letter?.alone, false, "the Esc was in the same read")

  const enter = createKeyReader().read("\r\x1b")[0]
  assert.equal(enter?.name, "enter")
  assert.equal(enter?.alone, false, "Enter followed by a held Esc is not a keystroke of its own")

  const lone = createKeyReader()
  assert.deepEqual(lone.read("\x1b"), [])
  assert.equal(lone.flush()[0]?.alone, true, "an Esc on its own still is")
})

test("a split SGR mouse report is one event wherever it's split", () => {
  const report = "\x1b[<64;3;7M"
  for (let split = 1; split < report.length; split++) {
    const reader = createKeyReader()
    const keys = [...reader.read(report.slice(0, split)), ...reader.read(report.slice(split))]
    assert.equal(keys.length, 1, `one key from a split at ${split}`)
    assert.equal(keys[0]?.name, "mouse", `a mouse key from a split at ${split}`)
    assert.equal(keys[0]?.mouse?.action, "scroll-up", `scroll-up from a split at ${split}`)
    assert.equal(keys[0]?.mouse?.x, 2, `the column from a split at ${split}`)
    assert.equal(keys[0]?.mouse?.y, 6, `the row from a split at ${split}`)
  }
})

test("a split bracketed paste stays one paste, start marker and all", () => {
  const reader = createKeyReader()
  assert.deepEqual(reader.read("\x1b[20"), [])
  assert.deepEqual(reader.read("0~two\r\n"), [])
  assert.equal(reader.flushDelay(), 0, "a paste body is not given up on a deadline")
  const [paste, after] = reader.read("lines\x1b[201~y")
  assert.equal(paste?.name, "paste")
  assert.equal(paste?.text, "two\r\nlines")
  assert.equal(after?.text, "y")
})

test("an unfinished OSC prefix is discarded at its deadline", () => {
  const reader = createKeyReader({ sequenceDelay: 20 })
  assert.deepEqual(reader.read("\x1b]11;rgb:ffff"), [])
  assert.equal(reader.flushDelay(), 20)
  assert.deepEqual(reader.flush(), [])
  assert.deepEqual(
    reader.read("y").map((key) => key.text),
    ["y"],
  )
})

test("a paste is one key, across reads, and never acts", () => {
  const reader = createKeyReader()
  assert.deepEqual(reader.read("\x1b[200~rm -rf\r"), [])
  const [paste, after] = reader.read("\x1b[B\x1b[201~y")
  assert.equal(paste.name, "paste")
  assert.equal(paste.text, "rm -rf\r\x1b[B")
  assert.equal(paste.alone, false)
  assert.equal(after.text, "y")
})

test("a paste's end marker is recognized across reads, wherever it is split", () => {
  const prefix = "\x1b[200~two\r\nlines"
  const marker = "\x1b[201~"
  const input = prefix + marker + "tail"
  for (let split = prefix.length; split <= prefix.length + marker.length; split++) {
    const reader = createKeyReader()
    const keys = [...reader.read(input.slice(0, split)), ...reader.read(input.slice(split))]
    const paste = keys.find((key) => key.name === "paste")
    assert.ok(paste, `a paste from a split at ${split}`)
    assert.equal(paste.text, "two\r\nlines", `the paste's text from a split at ${split}`)
    assert.equal(
      keys
        .filter((key) => key.name === "char")
        .map((key) => key.text)
        .join(""),
      "tail",
      `the keys after the paste from a split at ${split}`,
    )
  }
})

test("only a key alone in its read is a keystroke of its own", () => {
  assert.equal(read("y")[0].alone, true)
  assert.ok(read("yes\r").every((key) => !key.alone))
})

test("a reply is kept whole across reads and never typed", () => {
  const reader = createKeyReader()
  assert.deepEqual(reader.read("\x1b]11;rgb:ffff/ffff"), [])
  const [reply, typed] = reader.read("/ffff\x07y")
  assert.equal(reply.name, "reply")
  assert.equal(reply.text, "11;rgb:ffff/ffff/ffff")
  assert.equal(typed.alone, true)
})

test("an oversize OSC reply is discarded whole, not typed", () => {
  const { reader, keys } = fixedReply("\x1b]", "x".repeat(2000), 64, "\x07")
  assert.deepEqual(keys, [], "the body never becomes keys")
  assert.deepEqual(keyNames(reader.read("y")), ["char"], "the key after the terminator arrives")
})

test("an oversize reply holds its control bytes back", () => {
  const body = "x".repeat(1500) + "\x03" + "x".repeat(1500)
  const { keys } = fixedReply("\x1b]", body, 100, "\x07")
  assert.deepEqual(keys, [], "a control byte in the body is not Ctrl+C")
})

test("an oversize APC reply is discarded up to its ST", () => {
  const { reader, keys } = fixedReply("\x1b_", "G".repeat(8000), 200, "\x1b\\")
  assert.deepEqual(keys, [])
  assert.deepEqual(keyNames(reader.read("y")), ["char"])
})

test("an oversize reply finds its ST split across reads", () => {
  const reader = createKeyReader()
  assert.deepEqual(reader.read("\x1b]" + "x".repeat(400)), [])
  assert.deepEqual(reader.read("\x1b"), [], "a trailing Esc is kept whole")
  assert.equal(reader.flushDelay(), 250)
  assert.deepEqual(keyNames(reader.read("\\y")), ["char"])
})

test("an oversize reply with no terminator still gets a flush deadline", () => {
  const reader = createKeyReader()
  assert.deepEqual(reader.read("\x1b]" + "x".repeat(400)), [])
  assert.equal(reader.flushDelay(), 250, "the discard ends at the sequence deadline")
  assert.deepEqual(reader.flush(), [])
  assert.deepEqual(keyNames(reader.read("y")), ["char"], "text after it is typed again")

  const apc = createKeyReader()
  assert.deepEqual(apc.read("\x1b_" + "G".repeat(5000)), [])
  assert.equal(apc.flushDelay(), 250)
  assert.deepEqual(apc.flush(), [])
  const [stop] = apc.read("\x03")
  assert.ok(stop && matchesShortcut(stop, "ctrl+c"), "Ctrl+C isn't swallowed after the deadline")
})

test("a flush ends an oversize reply's discard", () => {
  const reader = createKeyReader()
  assert.deepEqual(reader.read("\x1b]" + "x".repeat(400)), [])
  assert.deepEqual(reader.flush(), [])
  const [typed] = reader.read("y")
  assert.equal(typed?.name, "char")
  assert.ok(!typed?.alt, "the held Esc went with the discard")

  const held = createKeyReader()
  assert.deepEqual(held.read("\x1b_" + "G".repeat(5000) + "\x1b"), [])
  assert.deepEqual(held.flush(), [], "a trailing Esc in the discard isn't delivered")
  assert.equal(held.read("y")[0]?.name, "char")
})

test("a zero sequence delay ends an oversize reply's discard with the read", () => {
  // An OSC of 256 bytes is past the 255 a read can hold, and an APC of 4096 past its 4095.
  const osc = createKeyReader({ sequenceDelay: 0 })
  assert.deepEqual(osc.read("\x1b]" + "x".repeat(254)), [], "the reply is past its cap")
  assert.deepEqual(keyNames(osc.read("go\r")), ["char", "char", "enter"], "typing comes through")

  const apc = createKeyReader({ sequenceDelay: 0 })
  assert.deepEqual(apc.read("\x1b_" + "G".repeat(4094)), [])
  assert.deepEqual(keyNames(apc.read("ok")), ["char", "char"])

  // Under the cap the prefix is held, and a zero delay still drops it at the read's end.
  const held = createKeyReader({ sequenceDelay: 0 })
  assert.deepEqual(held.read("\x1b]" + "x".repeat(253)), [])
  assert.deepEqual(held.read("\x1b_" + "G".repeat(4093)), [])
  assert.deepEqual(keyNames(held.read("go")), ["char", "char"])
})

test("the kitty keyboard protocol's keys: Shift+Enter, Escape, Ctrl and Alt, and never Cmd as text", () => {
  const reader = createKeyReader()
  const [shiftEnter, escape, ctrlC, altB, ctrlShiftA] = reader.read(
    "\x1b[13;2u\x1b[27u\x1b[99;5u\x1b[98;3u\x1b[97;6u",
  )
  assert.equal(shiftEnter.name, "newline")
  assert.equal(shiftEnter.shift, true)
  assert.equal(escape.name, "escape")
  assert.ok(matchesShortcut(ctrlC, "ctrl+c"))
  assert.ok(matchesShortcut(altB, "alt+b"))
  assert.ok(ctrlShiftA.ctrl && ctrlShiftA.shift && ctrlShiftA.text === "a")
  // Cmd+C, and Caps Lock held with Ctrl+C.
  const [copy] = reader.read("\x1b[99;9u")
  assert.ok(matchesShortcut(copy, "cmd+c"))
  assert.equal(copy.text, "")
  assert.ok(!matchesShortcut(copy, "ctrl+c"))
  assert.ok(matchesShortcut(reader.read("\x1b[99;69u")[0], "ctrl+c"))
})

test("with every key's events: presses, repeats and releases, each key by its base", () => {
  const reader = createKeyReader()
  const events = reader
    .read("\x1b[119u\x1b[119;1:2u\x1b[119;1:3u\x1b[1;1:3A")
    .map((item) => `${item.base} ${item.event}`)
  assert.deepEqual(events, ["w press", "w repeat", "w release", "up release"])
  const [upper, bang, space] = reader.read("\x1b[97;2;65u\x1b[49;2;33u\x1b[32;1;32u")
  assert.equal(upper.text, "A")
  assert.equal(upper.base, "a")
  assert.ok(upper.shift)
  assert.equal(bang.text, "!")
  assert.equal(bang.base, "1")
  assert.equal(space.base, "space")
  // A press and its release in one read: the press is still a keystroke of its own.
  const [press] = reader.read("\x1b[120u\x1b[120;1:3u")
  assert.ok(press.alone)
})

test("with every key's events: modifiers, the keypad, the focus, and what's never text", () => {
  const reader = createKeyReader()
  const seen = reader
    .read("\x1b[57441;2u\x1b[57442;5u\x1b[57401u\x1b[57414u\x1b[57419u\x1b[I\x1b[O")
    .map((item) => `${item.name}${item.text}`)
  assert.deepEqual(seen, ["shift", "ctrl", "char2", "enter", "up", "focus", "blur"])
  // The flags the terminal reports, F13, Cmd+C, Cmd alone, and control codes as text.
  assert.deepEqual(keyNames(reader.read("\x1b[?27u\x1b[57376u\x1b[99;9u\x1b[57444;9u")), ["copy"])
  assert.deepEqual(reader.read("\x1b[99;10u\x1b[118;9u\x1b[99;17u"), [])
  const [typed] = reader.read("\x1b[97;1;7:57400u")
  assert.equal(typed.text, "a")
})

test("kitty's lock modifiers leave Enter the Enter key", () => {
  // Caps Lock is 64 and Num Lock 128 added to the modifiers: neither is Shift, Alt or Ctrl.
  for (const bytes of ["\x1b[13u", "\x1b[13;65u", "\x1b[13;129u", "\x1b[13;193u"]) {
    assert.deepEqual(names(bytes), ["enter"], JSON.stringify(bytes))
    const [enter] = read(bytes)
    assert.ok(enter)
    assert.ok(!enter.ctrl && !enter.alt && !enter.shift, JSON.stringify(bytes))
  }
  for (const bytes of ["\x1b[13;2u", "\x1b[13;3u", "\x1b[13;5u"]) {
    assert.deepEqual(names(bytes), ["newline"], JSON.stringify(bytes))
  }
})

test("a kitty key's code point has to be one a character can have", () => {
  const reader = createKeyReader()
  // A zero or missing code, a surrogate, and past the last code point: no key at all.
  assert.deepEqual(reader.read("\x1b[0u\x1b[;1u\x1b[55296u\x1b[56319u\x1b[1114112u"), [])
  // A bare introducer has no code to read: the reader types its final byte, never a NUL.
  const [bare] = reader.read("\x1b[u")
  assert.notEqual(bare?.text, "\x00")
  const [typed] = reader.read("\x1b[97;1;55296u")
  assert.ok(typed)
  assert.equal(typed.name, "char")
  assert.equal(typed.text, "a", "a typed surrogate is left out")
  const [pair] = reader.read("\x1b[97;1;97:55296:98u")
  assert.equal(pair?.text, "ab", "a surrogate among the typed code points is left out")
})

test("the space bar matches the shortcut space, with its modifiers", () => {
  const reader = createKeyReader()
  const space = reader.read(" ")[0]
  assert.ok(space)
  assert.equal(space.name, "char")
  assert.ok(matchesShortcut(space, "space"))
  assert.ok(matchesShortcut(space, "Space"))
  assert.ok(!matchesShortcut(space, "ctrl+space"))
  assert.ok(!matchesShortcut(space, "a"))
  // Ctrl+Space as a terminal sends it, and as the kitty keyboard protocol does.
  for (const bytes of ["\x00", "\x1b[32;5u"]) {
    const key = reader.read(bytes)[0]
    assert.ok(key)
    assert.ok(matchesShortcut(key, "ctrl+space"))
    assert.ok(!matchesShortcut(key, "space"))
  }
  const shifted = reader.read("\x1b[32;2u")[0]
  assert.ok(shifted)
  assert.ok(matchesShortcut(shifted, "shift+space"))
  const alt = reader.read("\x1b ")[0]
  assert.ok(alt)
  assert.ok(matchesShortcut(alt, "alt+space"))
  const both = reader.read("\x1b[32;6u")[0]
  assert.ok(both)
  assert.ok(matchesShortcut(both, "ctrl+shift+space"))
  // A letter is still matched by its character.
  const letter = reader.read("a")[0]
  assert.ok(letter)
  assert.ok(!matchesShortcut(letter, "space"))
})

test("an escaped Escape and an escaped arrow keep their alt modifier", () => {
  const reader = createKeyReader()
  assert.deepEqual(reader.read("\x1b\x1b"), [], "a doubled Esc waits for its rest")
  const [altEscape] = reader.flush()
  assert.equal(altEscape?.name, "escape")
  assert.equal(altEscape?.alt, true)
  assert.ok(altEscape && matchesShortcut(altEscape, "alt+escape"))

  for (const input of ["\x1b\x1b[A", "\x1b\x1bOA"]) {
    const [up] = read(input)
    assert.equal(up?.name, "up", JSON.stringify(input))
    assert.equal(up?.alt, true, JSON.stringify(input))
  }
  const [ctrlUp] = read("\x1b\x1b[1;5A")
  assert.equal(ctrlUp?.name, "up")
  assert.ok(ctrlUp?.alt && ctrlUp.ctrl, "the sequence's own modifiers stay")

  const split = createKeyReader()
  assert.deepEqual(split.read("\x1b\x1b["), [])
  const [splitUp] = split.read("A")
  assert.equal(splitUp?.name, "up")
  assert.equal(splitUp?.alt, true)
})

test("a stray Esc before a paste or a reply is a plain Escape", () => {
  const [escape, paste] = read("\x1b\x1b[200~hi\x1b[201~")
  assert.equal(escape?.name, "escape")
  assert.ok(!escape?.alt, "not Alt+Escape")
  assert.equal(paste?.name, "paste")
  assert.equal(paste?.text, "hi")
  const [replyEscape, reply] = read("\x1b\x1b]11;rgb:ffff/ffff/ffff\x07")
  assert.equal(replyEscape?.name, "escape")
  assert.ok(!replyEscape?.alt)
  assert.equal(reply?.name, "reply")
  assert.equal(reply?.text, "11;rgb:ffff/ffff/ffff")
})

test("input without a doubled Esc reads as before", () => {
  const [up] = read("\x1b[A")
  assert.equal(up?.name, "up")
  assert.ok(!up?.alt)
  const [altX] = read("\x1ba")
  assert.equal(altX?.text, "a")
  assert.equal(altX?.alt, true)
  const [altEnter] = read("\x1b\r")
  assert.equal(altEnter?.name, "newline")
  assert.equal(altEnter?.alt, true)
})

test("an Alt+Escape before an ordinary key keeps both keys", () => {
  const [escape, letter] = read("\x1b\x1bA")
  assert.equal(escape?.name, "escape")
  assert.equal(escape?.alt, true)
  assert.equal(letter?.name, "char")
  assert.equal(letter?.text, "A")
  assert.ok(!letter?.alt, "the following key is not Alt-held")

  const [escapeControl, enter] = read("\x1b\x1b\r")
  assert.equal(escapeControl?.name, "escape")
  assert.equal(escapeControl?.alt, true)
  assert.equal(enter?.name, "enter")
  assert.ok(!enter?.alt)
})

test("a burst ending in Alt+Escape marks neither key standalone", () => {
  const reader = createKeyReader()
  const [letter] = reader.read("y\x1b\x1b")
  assert.equal(letter?.name, "char")
  assert.equal(letter?.alone, false, "the Alt+Escape was in the same read")
  const [escape] = reader.flush()
  assert.equal(escape?.name, "escape")
  assert.equal(escape?.alt, true)
  assert.equal(escape?.alone, false, "a key came before it in its read")

  const lone = createKeyReader()
  assert.deepEqual(lone.read("\x1b\x1b"), [])
  assert.equal(lone.flush()[0]?.alone, true, "Alt+Escape on its own is still standalone")
})

test("a modify-other-keys sequence with no character is skipped", () => {
  for (const input of [
    "\x1b[27;1;99999999~",
    "\x1b[27;1;0~",
    "\x1b[27;1;55296~",
    "\x1b[27;1;57344~",
    "\x1b[27;1;~",
  ]) {
    assert.deepEqual(read(input), [], JSON.stringify(input))
  }
  const [shiftEnter] = read("\x1b[27;2;13~")
  assert.equal(shiftEnter.name, "newline")
  assert.equal(shiftEnter.shift, true, "a valid modify-other-keys sequence is unchanged")
})
