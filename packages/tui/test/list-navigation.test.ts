import assert from "node:assert/strict"
import { test } from "node:test"
import { createListNavigation, type Key, type KeyName } from "../src/index.ts"
import { hintedIndex } from "../src/behaviors/list-navigation.ts"

function key(
  name: KeyName,
  extra: { text?: string; ctrl?: boolean; alt?: boolean; shift?: boolean } = {},
): Key {
  const text = extra.text ?? ""
  return {
    name,
    text,
    base: name === "char" ? text : name,
    event: "press",
    ctrl: extra.ctrl === true,
    alt: extra.alt === true,
    shift: extra.shift === true,
    alone: true,
  }
}

const down = key("down")
const up = key("up")
const left = key("left")
const right = key("right")
const home = key("home")
const end = key("end")
const pageDown = key("pagedown")
const pageUp = key("pageup")

test("a vertical list moves with Up and Down, Home and End, and the page keys", () => {
  const navigation = createListNavigation({ page: 3 })
  assert.equal(navigation.moveIndex(10, 2, down), 3)
  assert.equal(navigation.moveIndex(10, 2, up), 1)
  assert.equal(navigation.moveIndex(10, 2, home), 0)
  assert.equal(navigation.moveIndex(10, 2, end), 9)
  assert.equal(navigation.moveIndex(10, 2, pageDown), 5)
  assert.equal(navigation.moveIndex(10, 2, pageUp), 0)
  assert.equal(navigation.moveIndex(10, 2, left), null)
  assert.equal(navigation.moveIndex(10, 2, right), null)
  assert.equal(navigation.moveIndex(10, 2, key("char", { text: "n", ctrl: true })), 3)
  assert.equal(navigation.moveIndex(10, 2, key("char", { text: "p", ctrl: true })), 1)
})

test("a horizontal list moves with Left and Right", () => {
  const navigation = createListNavigation({ orientation: "horizontal" })
  assert.equal(navigation.moveIndex(5, 1, right), 2)
  assert.equal(navigation.moveIndex(5, 1, left), 0)
  assert.equal(navigation.moveIndex(5, 1, down), null)
  assert.equal(navigation.moveIndex(5, 1, up), null)
  assert.equal(navigation.moveIndex(5, 1, home), 0)
  assert.equal(navigation.moveIndex(5, 1, end), 4)
})

test("a both-way list moves with every arrow", () => {
  const navigation = createListNavigation({ orientation: "both" })
  assert.equal(navigation.moveIndex(5, 2, down), 3)
  assert.equal(navigation.moveIndex(5, 2, up), 1)
  assert.equal(navigation.moveIndex(5, 2, left), 1)
  assert.equal(navigation.moveIndex(5, 2, right), 3)
})

test("a list skips disabled items in the direction it moves", () => {
  const navigation = createListNavigation({ loop: false })
  const values = ["a", "b", "c", "d", "e"]
  const disabled = new Set(["b", "c"])
  const isDisabled = (index: number) => disabled.has(values[index] ?? "")
  assert.equal(navigation.moveIndex(5, 0, down, isDisabled), 3)
  assert.equal(navigation.moveIndex(5, 4, up, isDisabled), 3)
  assert.equal(navigation.moveIndex(5, 3, down, isDisabled), 4)
  // Nothing enabled ahead: an enabled item stays where it is.
  assert.equal(
    navigation.moveIndex(5, 3, down, (index) => index > 3),
    3,
  )
  assert.equal(navigation.moveIndex(5, 0, up, isDisabled), 0)
})

const disabledAtEdges = (index: number) => index === 0 || index === 2 || index === 4
const disabledEverywhere = () => true
const disabledSecond = (index: number) => index === 1
const disabledPage = (index: number) => index === 4 || index === 5
const disabledTail = (index: number) => index > 6
const disabledHead = (index: number) => index < 3

test("Home and End land on enabled items, and an all-disabled list does not move", () => {
  const navigation = createListNavigation()
  assert.equal(navigation.moveIndex(5, 1, home, disabledAtEdges), 1)
  assert.equal(navigation.moveIndex(5, 3, end, disabledAtEdges), 3)
  assert.equal(navigation.moveIndex(5, 0, down, disabledEverywhere), null)
  assert.equal(navigation.moveIndex(5, 2, up, disabledEverywhere), null)
  assert.equal(navigation.moveIndex(5, 2, home, disabledEverywhere), null)
  assert.equal(navigation.moveIndex(5, 2, end, disabledEverywhere), null)
})

test("a looping list wraps past its ends to enabled items", () => {
  const navigation = createListNavigation({ loop: true })
  assert.equal(navigation.moveIndex(3, 2, down), 0)
  assert.equal(navigation.moveIndex(3, 0, up), 2)
  assert.equal(navigation.moveIndex(3, 2, down, disabledSecond), 0)
  assert.equal(navigation.moveIndex(3, 0, up, disabledSecond), 2)
})

test("a page key skips disabled items after its jump", () => {
  const navigation = createListNavigation({ page: 4 })
  assert.equal(navigation.moveIndex(10, 0, pageDown, disabledPage), 6)
  assert.equal(navigation.moveIndex(10, 9, pageUp, disabledPage), 3)
})

test("a page key stops at the last enabled item before disabled ones", () => {
  const navigation = createListNavigation({ page: 10 })
  assert.equal(navigation.moveIndex(10, 0, pageDown, disabledTail), 6)
  assert.equal(navigation.moveIndex(10, 9, pageUp, disabledHead), 3)
  // The current item stays when it is the last enabled one.
  assert.equal(navigation.moveIndex(10, 6, pageDown, disabledTail), 6)
  // A current index past the end of the list moves nowhere.
  assert.equal(navigation.moveIndex(10, 11, pageDown, disabledTail), null)
})

test("loop, page, and orientation functions are read per key", () => {
  let loop = false
  let page = 2
  let orientation: "vertical" | "horizontal" = "vertical"
  const navigation = createListNavigation({
    loop: () => loop,
    page: () => page,
    orientation: () => orientation,
  })
  assert.equal(navigation.moveIndex(5, 0, up), 0)
  loop = true
  assert.equal(navigation.moveIndex(5, 0, up), 4)
  assert.equal(navigation.moveIndex(5, 0, pageDown), 2)
  page = 3
  assert.equal(navigation.moveIndex(5, 0, pageDown), 3)
  assert.equal(navigation.moveIndex(5, 0, right), null)
  orientation = "horizontal"
  assert.equal(navigation.moveIndex(5, 0, right), 1)
})

test("move reads values and skips disabled ones", () => {
  const navigation = createListNavigation()
  const values = ["a", "b", "c"]
  assert.equal(navigation.move(values, "b", down), "c")
  assert.equal(
    navigation.move(values, "b", down, (value) => value === "c"),
    "b",
  )
  assert.equal(navigation.move(values, "c", down), "c")
  assert.equal(navigation.move([], "", down), null)
})

test("the index hint is read first, and a stale one still finds the value", () => {
  let reads = 0
  const items = ["a", "b", "c"].map((value) => ({
    get value() {
      reads++
      return value
    },
  }))
  assert.equal(hintedIndex(items, "c", 2), 2)
  assert.equal(reads, 1, "a hint that still matches reads one item")
  assert.equal(hintedIndex(items, "a", 2), 0, "a stale hint reads from the top")
  assert.equal(hintedIndex(items, "missing", 0), -1, "a missing value is -1")
  assert.equal(hintedIndex(items, "c", 9), 2, "a hint past the end is ignored")
  const twins = [{ value: "a" }, { value: "b" }, { value: "a" }]
  assert.equal(hintedIndex(twins, "a", 1), 0, "a stale hint lands on the first twin")
})

test("an Alt-modified key does not move", () => {
  const navigation = createListNavigation()
  assert.equal(navigation.moveIndex(5, 2, key("down", { alt: true })), null)
})
