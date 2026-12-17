import assert from "node:assert/strict"
import { test } from "node:test"
import {
  createKeymap,
  createKeyReader,
  createTestApp,
  drawHelp,
  type Key,
  type KeyBinding,
  type KeyHelpEntry,
  matchesShortcut,
  widthOf,
} from "../src/index.ts"

const read = (input: string) => createKeyReader().read(input)[0] as Key
const ctrlK = read("\x0b")
const ctrlS = read("\x13")
const f2 = read("\x1b[12~")

test("a focused scope wins over a global binding, and a false when falls through", () => {
  let editing = true
  const keymap = createKeymap([
    { keys: "ctrl+k", action: "palette", description: "commands" },
    {
      keys: "ctrl+k",
      action: "complete",
      description: "complete",
      scope: "editor",
      when: () => editing,
    },
  ])
  assert.equal(keymap.handle(ctrlK, "editor"), "complete")
  assert.equal(keymap.handle(ctrlK), "palette")
  editing = false
  assert.equal(keymap.handle(ctrlK, "editor"), "palette")
  assert.equal(keymap.handle(ctrlK, "preview"), "palette")
  assert.equal(keymap.handle(ctrlS), null)
})

test("every key in a binding runs its action, and scopes nest innermost first", () => {
  const keymap = createKeymap({
    bindings: [
      { keys: ["ctrl+s", "f2"], action: "save", description: "save" },
      { keys: "ctrl+k", action: "palette", scope: "window" },
      { keys: "ctrl+k", action: "complete", scope: "editor" },
      { keys: "ctrl+k", action: "copy", scope: "dialog" },
    ],
  })
  assert.equal(keymap.handle(ctrlS), "save")
  assert.equal(keymap.handle(f2), "save")
  assert.equal(keymap.handle(ctrlK, ["dialog", "editor", "window"]), "copy")
  assert.equal(keymap.handle(ctrlK, ["editor", "window"]), "complete")
  assert.equal(keymap.handle(ctrlK, "window"), "palette")
})

test("a disabled scope is skipped, by option and while the app runs", () => {
  const bindings: KeyBinding[] = [
    { keys: "ctrl+k", action: "palette", description: "commands" },
    { keys: "ctrl+k", action: "complete", description: "complete", scope: "editor" },
  ]
  const keymap = createKeymap({ bindings, disabledScopes: ["editor"] })
  assert.equal(keymap.isScopeEnabled("editor"), false)
  assert.equal(keymap.handle(ctrlK, "editor"), "palette")
  assert.deepEqual(
    keymap.help("editor").map((entry) => entry.action),
    ["palette"],
  )
  keymap.setScopeEnabled("editor", true)
  assert.equal(keymap.isScopeEnabled("editor"), true)
  assert.equal(keymap.handle(ctrlK, "editor"), "complete")
  keymap.setScopeEnabled("editor", false)
  assert.equal(keymap.handle(ctrlK, "editor"), "palette")
})

test("help lists active bindings with descriptions, in declaration order", () => {
  const keymap = createKeymap([
    { keys: "ctrl+k", action: "palette", description: "commands" },
    { keys: "ctrl+s", action: "save", description: "save", scope: "editor" },
    { keys: "ctrl+q", action: "quit" },
    {
      keys: "ctrl+d",
      action: "duplicate",
      description: "duplicate",
      scope: "editor",
      when: () => false,
    },
    { keys: "ctrl+j", action: "next", description: "next" },
  ])
  const expected: KeyHelpEntry[] = [
    { keys: ["ctrl+k"], action: "palette", description: "commands" },
    { keys: ["ctrl+s"], action: "save", description: "save", scope: "editor" },
    { keys: ["ctrl+j"], action: "next", description: "next" },
  ]
  assert.deepEqual(keymap.help("editor"), expected)
  assert.deepEqual(
    keymap.help().map((entry) => entry.action),
    ["palette", "next"],
  )
})

test("drawHelp draws one muted line and never splits a wide character", () => {
  const entries: KeyHelpEntry[] = [
    { keys: ["ctrl+k"], action: "palette", description: "打开命令面板" },
  ]
  const app = createTestApp({
    columns: 12,
    rows: 1,
    view: (frame) => {
      drawHelp(frame, frame.rect, entries)
    },
  })
  const line = app.screen()[0] ?? ""
  assert.equal(line, "ctrl+k 打开…")
  assert.equal(widthOf(line), 12)
  assert.equal(app.cell(0, 0).dim, true)

  const narrow = createTestApp({
    columns: 1,
    rows: 1,
    view: (frame) => {
      drawHelp(frame, frame.rect, entries)
    },
  })
  assert.deepEqual(narrow.screen(), ["…"])
})

test("drawHelp puts a separator between hints and follows the rect", () => {
  const entries: KeyHelpEntry[] = [
    { keys: ["ctrl+k"], action: "palette", description: "commands" },
    { keys: ["ctrl+s", "f2"], action: "save", description: "save", scope: "editor" },
  ]
  const app = createTestApp({
    columns: 40,
    rows: 2,
    view: (frame) => {
      drawHelp(frame, { x: 2, y: 1, columns: 36, rows: 1 }, entries)
      drawHelp(frame, { x: 0, y: 0, columns: 10, rows: 1 }, [])
    },
  })
  assert.deepEqual(app.screen(), ["", "  ctrl+k commands · ctrl+s / f2 save"])
  const options = createTestApp({
    columns: 20,
    rows: 1,
    view: (frame) => {
      drawHelp(frame, frame.rect, entries, { separator: " | ", empty: "no keys" })
    },
  })
  assert.deepEqual(options.screen(), ["ctrl+k commands | c…"])

  const empty = createTestApp({
    columns: 10,
    rows: 1,
    view: (frame) => {
      drawHelp(frame, frame.rect, [], { empty: "no keys" })
    },
  })
  assert.deepEqual(empty.screen(), ["no keys"])
})

function keyOf(name: Key["name"], text: string, ctrl: boolean, alt: boolean, shift: boolean) {
  return {
    name,
    text,
    base: name === "char" ? text.toLowerCase() : name,
    event: "press",
    ctrl,
    alt,
    shift,
    alone: true,
  } as Key
}

test("a binding matches every key it lists, with its modifiers and chords", () => {
  const keymap = createKeymap([
    { keys: ["ctrl+k", "f2"], action: "palette" },
    { keys: "ctrl+s", action: "save" },
    { keys: "shift+k", action: "capital" },
    { keys: "ctrl+alt+shift+x", action: "combo" },
    { keys: "alt+enter", action: "insert" },
    { keys: "ctrl+k", action: "shadowed" },
  ])
  assert.equal(keymap.handle(ctrlK), "palette")
  assert.equal(keymap.handle(f2), "palette")
  assert.equal(keymap.handle(ctrlS), "save")
  assert.equal(keymap.handle(keyOf("char", "K", false, false, true)), "capital")
  assert.equal(keymap.handle(keyOf("char", "x", true, true, true)), "combo")
  assert.equal(keymap.handle(keyOf("enter", "enter", false, true, false)), "insert")
  assert.equal(keymap.handle(keyOf("char", "k", false, false, false)), null)
})

test("matching agrees with matchesShortcut on modifiers, case and edges", () => {
  const shortcuts = [
    "",
    ..."ctrl+k Ctrl+K f1 f2 shift+k k space escape ctrl+alt+shift+x ctrl é É İ ος οσ σ ς 𐐨".split(
      " ",
    ),
  ]
  const keys = [ctrlK, f2, keyOf("escape", "escape", false, false, false)]
  for (const text of ["K", "É", "İ", "ΟΣ", "𐐀", " ", ""]) {
    keys.push(keyOf("char", text, false, false, false))
  }
  for (const shortcut of shortcuts) {
    const keymap = createKeymap([{ keys: shortcut, action: "hit" }])
    for (const key of keys) {
      assert.equal(
        keymap.handle(key) === "hit",
        matchesShortcut(key, shortcut),
        `${shortcut} ${key.name}`,
      )
    }
  }
})

test("case folds the way toLowerCase does, past ASCII", () => {
  const keymap = createKeymap([
    { keys: "é", action: "e-acute" },
    { keys: "σ", action: "sigma" },
    { keys: "ος", action: "final-sigma" },
    { keys: "𐐨", action: "deseret" },
    { keys: "i", action: "plain-i" },
    { keys: "k", action: "kay" },
  ])
  assert.equal(keymap.handle(keyOf("char", "É", false, false, false)), "e-acute")
  assert.equal(keymap.handle(keyOf("char", "Σ", false, false, false)), "sigma")
  assert.equal(keymap.handle(keyOf("char", "ΟΣ", false, false, false)), "final-sigma")
  assert.equal(keymap.handle(keyOf("char", "ΟΣΑ", false, false, false)), null)
  assert.equal(keymap.handle(keyOf("char", "𐐀", false, false, false)), "deseret")
  assert.equal(keymap.handle(keyOf("char", "İ", false, false, false)), null)
  assert.equal(keymap.handle(keyOf("char", "\u212a", false, false, false)), "kay")
})

test("an ASCII key match lowercases nothing", () => {
  let calls = 0
  class Counting extends String {
    override toLowerCase() {
      calls += 1
      return super.toLowerCase()
    }
  }
  const typed = (text: string) => ({
    ...keyOf("char", text, true, false, false),
    text: new Counting(text) as unknown as string,
  })
  const keymap = createKeymap([{ keys: "ctrl+k", action: "palette" }])
  for (let i = 0; i < 500; i++) {
    assert.equal(keymap.handle(typed("k")), "palette")
  }
  assert.equal(calls, 0)
  assert.equal(keymap.handle(typed("É")), null)
  assert.equal(calls, 1)
})

test("when runs with its binding as this, and a false falls through", () => {
  const seen: string[] = []
  const keymap = createKeymap([
    {
      keys: "ctrl+k",
      action: "first",
      when() {
        seen.push(this.action)
        return false
      },
    },
    { keys: "ctrl+k", action: "second" },
  ])
  assert.equal(keymap.handle(ctrlK), "second")
  assert.deepEqual(seen, ["first"])
  const scoped = createKeymap([
    {
      keys: "ctrl+k",
      action: "first-scoped",
      scope: "editor",
      when: () => {
        scoped.setScopeEnabled("editor", false)
        return false
      },
    },
    { keys: "ctrl+k", action: "second-scoped", scope: "editor" },
    { keys: "ctrl+k", action: "global" },
  ])
  assert.equal(scoped.handle(ctrlK, "editor"), "global")
  const scopes = ["editor"]
  const mutated = createKeymap([
    {
      keys: "ctrl+k",
      action: "first-scoped",
      scope: "editor",
      when: () => {
        scopes.length = 0
        return false
      },
    },
    { keys: "ctrl+k", action: "second-scoped", scope: "editor" },
    { keys: "ctrl+k", action: "global" },
  ])
  assert.equal(mutated.handle(ctrlK, scopes), "global")
})

test("bindings edited or added after creation take effect", () => {
  const aliases = ["ctrl+k"]
  const bindings: KeyBinding[] = [
    { keys: aliases, action: "palette" },
    { keys: "ctrl+s", action: "save" },
    {
      keys: "ctrl+w",
      action: "close",
      when: () => {
        bindings.push({ keys: "ctrl+w", action: "appended" })
        return false
      },
    },
  ]
  const keymap = createKeymap(bindings)
  assert.equal(keymap.handle(ctrlK), "palette")
  aliases[0] = "ctrl+o"
  assert.equal(keymap.handle(ctrlK), null)
  assert.equal(keymap.handle(read("\x0f")), "palette")
  bindings[1] = { keys: "ctrl+x", action: "cut" }
  assert.equal(keymap.handle(ctrlS), null)
  assert.equal(keymap.handle(read("\x18")), "cut")
  bindings[0].keys = "ctrl+n"
  assert.equal(keymap.handle(read("\x0f")), null)
  assert.equal(keymap.handle(read("\x0e")), "palette")
  assert.equal(keymap.handle(read("\x17")), "appended")
})
