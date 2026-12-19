import assert from "node:assert/strict"
import { test } from "node:test"
import {
  controllable,
  createScroll,
  createTestApp,
  type Key,
  type KeyName,
  type MouseAction,
  type PrimitiveContext,
  ScrollArea,
} from "../src/index.ts"
import {
  createScrollState,
  SCROLL_IGNORED,
  SCROLL_MOVED,
  SCROLL_REQUESTED,
  SCROLL_VETOED,
  scrollConsumed,
} from "../src/behaviors/scroll.ts"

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

function wheel(action: MouseAction): Key {
  return {
    name: "mouse",
    text: "",
    base: "mouse",
    event: "press",
    ctrl: false,
    alt: false,
    shift: false,
    alone: true,
    mouse: { action, button: "none", x: 0, y: 0 },
  }
}

/** An offset the caller holds, as a plain app or a component's state does. */
function held(initial = 0) {
  let value = initial
  const writes: number[] = []
  return {
    offset: {
      get: () => value,
      set: (next: number) => {
        const changed = next !== value
        value = next
        writes.push(next)
        return changed
      },
    },
    value: () => value,
    writes,
  }
}

/** An offset a controlled component holds: each change is heard before it lands. */
function owned(row: number, cancel: boolean, answer?: number) {
  const given: { offset?: number } = { offset: row }
  const context = {
    id: "log",
    props: () => given,
    redraw: () => {},
  } as unknown as PrimitiveContext<{ offset?: number }>
  const changes: { next: number; reason: string }[] = []
  const offset = controllable(
    context,
    "offset",
    (props) => props.offset,
    row,
    (_props, next, details) => {
      changes.push({ next, reason: details.reason })
      if (cancel) {
        details.cancel()
      }
      if (answer !== undefined) {
        given.offset = answer
      }
    },
  )
  return { offset, changes }
}

test("a view settles its offset and clamps it to the content", () => {
  let total = 20
  const state = held()
  const scroll = createScroll({ total: () => total, offset: state.offset })
  assert.equal(scroll.settle(4), 0)
  assert.equal(scroll.scrollToEnd(), true)
  assert.equal(scroll.offset(), 16)
  assert.equal(scroll.isAtEnd(), true)
  assert.equal(scroll.isAtStart(), false)
  total = 10
  assert.equal(scroll.settle(4), 6)
  assert.equal(scroll.offset(), 6)
  assert.equal(scroll.scrollToStart(), true)
  assert.equal(scroll.offset(), 0)
  assert.equal(scroll.scrollToStart(), false)
})

test("stickToEnd follows new rows while the view is at the end", () => {
  let total = 20
  const state = held()
  const scroll = createScroll({
    total: () => total,
    offset: state.offset,
    stickToEnd: () => true,
  })
  assert.equal(scroll.settle(4), 16)
  total = 25
  assert.equal(scroll.settle(4), 21)
  assert.equal(scroll.scrollTo(10), true)
  total = 30
  assert.equal(scroll.settle(4), 10, "scrolling up stops following")
  assert.equal(scroll.scrollToEnd(), true)
  total = 35
  assert.equal(scroll.settle(4), 31)
})

test("scrolling away from the end reports the row stickToEnd drew", () => {
  let value = 0
  const writes: { next: number; reason: string }[] = []
  const scroll = createScroll({
    total: () => 20,
    offset: {
      get: () => value,
      set: (next, reason) => {
        const changed = next !== value
        value = next
        writes.push({ next, reason })
        return changed
      },
    },
    stickToEnd: () => true,
  })
  assert.equal(scroll.settle(5), 15, "the end is drawn without storing it")
  assert.deepEqual(writes, [])
  assert.equal(scroll.scrollToStart(), true)
  assert.deepEqual(writes, [{ next: 0, reason: "imperative" }])
  assert.equal(scroll.offset(), 0)
  assert.equal(scroll.settle(5), 0, "the view stays at the start")
  assert.equal(scroll.keys(key("home")), false)
  assert.deepEqual(
    writes,
    [{ next: 0, reason: "imperative" }],
    "a key at the start reports nothing",
  )
})

test("scrollToStart takes the row stickToEnd drew when its owner accepts it", () => {
  const owner = owned(0, false)
  const scroll = createScroll({
    total: () => 20,
    offset: owner.offset,
    stickToEnd: () => true,
  })
  assert.equal(scroll.settle(5), 15, "the end is drawn without storing it")
  assert.equal(scroll.scrollToStart(), true, "the drawn row moves though the stored row didn't")
  assert.deepEqual(owner.changes, [{ next: 0, reason: "imperative" }])
  assert.equal(scroll.offset(), 0)
})

test("a vetoed scrollToStart leaves the row stickToEnd drew in view", () => {
  const owner = owned(0, true)
  const scroll = createScroll({
    total: () => 20,
    offset: owner.offset,
    stickToEnd: () => true,
  })
  assert.equal(scroll.settle(5), 15, "the end is drawn without storing it")
  assert.equal(scroll.scrollToStart(), false, "the owner canceled the change")
  assert.deepEqual(owner.changes, [{ next: 0, reason: "imperative" }], "the veto is heard once")
  assert.equal(owner.offset.get(), 0)
  assert.equal(scroll.offset(), 15, "the view stays where it was drawn")
})

test("scrollToStart follows the row its owner answers with", () => {
  const owner = owned(0, false, 2)
  const scroll = createScroll({
    total: () => 20,
    offset: owner.offset,
    stickToEnd: () => true,
  })
  assert.equal(scroll.settle(5), 15, "the end is drawn without storing it")
  assert.equal(scroll.scrollToStart(), true)
  assert.deepEqual(owner.changes, [{ next: 0, reason: "imperative" }])
  assert.equal(owner.offset.get(), 2)
  assert.equal(scroll.offset(), 2, "the view shows the owner's row, not the one asked for")
  assert.equal(scroll.settle(5), 2, "settling keeps the owner's row")
})

test("reveal and scrollToIndex show an item", () => {
  const state = held()
  const scroll = createScroll({ total: () => 100, offset: state.offset })
  assert.equal(scroll.settle(5), 0)
  assert.equal(scroll.scrollToIndex(3), 0)
  assert.equal(scroll.scrollToIndex(90), 86)
  assert.equal(scroll.scrollToIndex(99), 95)
  scroll.reveal(50)
  assert.equal(scroll.settle(5), 50)
  scroll.reveal(10)
  assert.equal(scroll.settle(5), 10)
  scroll.reveal(-1)
  assert.equal(scroll.settle(5), 10)
})

test("the keys scroll by a row, a page, and to the ends", () => {
  const state = held()
  const scroll = createScroll({ total: () => 30, offset: state.offset })
  scroll.settle(5)
  assert.equal(scroll.keys(key("down")), true)
  assert.equal(scroll.offset(), 1)
  assert.equal(scroll.keys(key("end")), true)
  assert.equal(scroll.offset(), 25)
  assert.equal(scroll.keys(key("end")), false)
  assert.equal(scroll.keys(key("home")), true)
  assert.equal(scroll.offset(), 0)
  assert.equal(scroll.keys(key("pagedown")), true)
  assert.equal(scroll.offset(), 4)
  assert.equal(scroll.keys(key("char", { text: "x" })), false)
})

test("the wheel scrolls by its step and bubbles at an end", () => {
  const state = held()
  const scroll = createScroll({ total: () => 30, offset: state.offset })
  scroll.settle(5)
  assert.equal(scroll.wheel(wheel("scroll-down"), 3), true)
  assert.equal(scroll.offset(), 3)
  assert.equal(scroll.wheel(wheel("scroll-up"), 3), true)
  assert.equal(scroll.offset(), 0)
  assert.equal(scroll.wheel(wheel("scroll-up"), 3), false)
  assert.equal(scroll.wheel(wheel("scroll-left"), 3), false)
  scroll.scrollToEnd()
  assert.equal(scroll.wheel(wheel("scroll-down"), 3), false)
})

test("the wheel as arrows moves one row and its own step wins", () => {
  const state = held()
  const scroll = createScroll({
    total: () => 30,
    offset: state.offset,
    wheelAsArrows: () => true,
    wheelRows: () => 2,
  })
  scroll.settle(5)
  assert.equal(scroll.wheel(wheel("scroll-down"), 3), true)
  assert.equal(scroll.offset(), 1)
  const stepped = held()
  const rows = createScroll({
    total: () => 30,
    offset: stepped.offset,
    wheelRows: () => 2,
  })
  rows.settle(5)
  assert.equal(rows.wheel(wheel("scroll-down"), 3), true)
  assert.equal(rows.offset(), 2)
})

test("the thumb is the share of the content in view", () => {
  const state = held()
  const scroll = createScroll({ total: () => 20, offset: state.offset })
  const thumb = scroll.thumb(5)
  assert.deepEqual(thumb, { top: 0, height: 1 })
  assert.equal(scroll.thumb(5), thumb, "the thumb object is reused")
  scroll.scrollTo(15)
  assert.deepEqual(scroll.thumb(5), { top: 4, height: 1 })
  const fits = createScroll({ total: () => 5, offset: held().offset })
  assert.equal(fits.thumb(5), null)
})

test("a controlled offset follows its owner and waits for it", () => {
  let owner = 0
  const writes: number[] = []
  const scroll = createScroll({
    total: () => 20,
    offset: {
      get: () => owner,
      set: (next: number) => {
        writes.push(next)
        return true
      },
    },
  })
  assert.equal(scroll.settle(4), 0)
  assert.equal(scroll.scrollTo(10), false, "the owner has not passed the row back yet")
  assert.deepEqual(writes, [10])
  owner = 10
  assert.equal(scroll.settle(4), 10)
  owner = 99
  assert.equal(scroll.settle(4), 16, "the view clamps what its owner passes")
  assert.deepEqual(writes, [10, 16])
})

test("an end anchor keeps the distance to the end as rows arrive", () => {
  let total = 20
  const state = held()
  const scroll = createScroll({
    total: () => total,
    offset: state.offset,
    anchor: () => "end",
  })
  assert.equal(scroll.settle(4), 0)
  assert.equal(scroll.scrollTo(13), true)
  total = 25
  assert.equal(scroll.settle(4), 18)
})

/** The screen without the scroll bar a `ScrollArea` draws in its last column. */
function plain(screen: readonly string[]) {
  return screen.map((line) => line.replace(/[│┃]$/, "").trimEnd())
}

test("an attempt reports ignored, vetoed, requested or moved", () => {
  const still = createScrollState({ total: () => 20, offset: held().offset })
  assert.equal(still.view.settle(5), 0)
  assert.equal(still.view.scrollTo(0), false)
  assert.equal(still.lastOutcome(), SCROLL_IGNORED, "already at the row")

  const vetoing = createScrollState({ total: () => 20, offset: owned(10, true).offset })
  assert.equal(vetoing.view.settle(5), 10)
  assert.equal(vetoing.view.scrollTo(15), false)
  assert.equal(vetoing.lastOutcome(), SCROLL_VETOED)
  assert.equal(vetoing.view.offset(), 10, "a veto leaves the row in view")

  const holding = createScrollState({ total: () => 20, offset: owned(10, false).offset })
  assert.equal(holding.view.settle(5), 10)
  assert.equal(holding.view.scrollTo(15), false, "its owner hasn't passed the row back")
  assert.equal(holding.lastOutcome(), SCROLL_REQUESTED)
  assert.equal(holding.view.offset(), 10, "so the row in view stays")

  const moving = createScrollState({ total: () => 20, offset: owned(10, false, 15).offset })
  assert.equal(moving.view.settle(5), 10)
  assert.equal(moving.view.scrollTo(15), true)
  assert.equal(moving.lastOutcome(), SCROLL_MOVED)

  assert.deepEqual(
    [SCROLL_IGNORED, SCROLL_VETOED, SCROLL_REQUESTED, SCROLL_MOVED].map(scrollConsumed),
    [false, false, true, true],
    "a moved row or an accepted request takes the event",
  )
})

test("boundary input at a sticky end leaves a stale offset alone", () => {
  const owner = owned(8, false)
  const scroll = createScrollState({
    total: () => 20,
    offset: owner.offset,
    stickToEnd: () => true,
  })
  assert.equal(scroll.view.settle(5), 15, "the end is drawn from a stale offset")
  assert.equal(owner.offset.get(), 8, "the offset is still the caller's")
  assert.equal(scroll.view.keys(key("down")), false)
  assert.equal(scroll.lastOutcome(), SCROLL_IGNORED, "no row is below the drawn one")
  assert.equal(scroll.view.wheel(wheel("scroll-down"), 3), false)
  assert.equal(scroll.lastOutcome(), SCROLL_IGNORED, "so the wheel goes on")
  assert.deepEqual(owner.changes, [], "boundary input writes nothing")
  assert.equal(scroll.view.keys(key("home")), false)
  assert.equal(scroll.lastOutcome(), SCROLL_REQUESTED, "Home asks for a row above")
  assert.equal(scroll.view.offset(), 15, "the drawn row waits for its owner")
  assert.deepEqual(owner.changes, [{ next: 0, reason: "keyboard" }])
  assert.equal(scroll.view.scrollToEnd(), false, "the drawn row doesn't move")
  assert.deepEqual(
    owner.changes,
    [
      { next: 0, reason: "keyboard" },
      { next: 15, reason: "imperative" },
    ],
    "an explicit request syncs the stale offset",
  )
})

test("a scroll area at its drawn end lets the wheel and the keys go on", () => {
  let inner = 0
  let outer = 0
  const heard: string[] = []
  const app = createTestApp({
    mouse: true,
    columns: 10,
    rows: 4,
    keys: (pressed) => {
      heard.push(pressed.name)
      return false
    },
    view: (frame) =>
      ScrollArea.Root(
        frame,
        { id: "outer", total: 30, focusable: false, onOffsetChange: (value) => (outer = value) },
        (outerRoot) =>
          ScrollArea.Viewport(outerRoot, frame.rect, () => {
            ScrollArea.Root(
              frame,
              {
                id: "inner",
                lines: ["a", "b", "c"],
                offset: inner,
                stickToEnd: true,
                onOffsetChange: (value) => (inner = value),
              },
              (root) => ScrollArea.Viewport(root, { x: 0, y: 0, columns: 10, rows: 2 }),
            )
          }),
      ),
  })
  assert.equal(app.focused(), "inner/viewport")
  assert.deepEqual(plain(app.screen()).slice(0, 2), ["b", "c"], "the end of a stale offset")
  app.wheel(1, 1, "down")
  assert.equal(inner, 0, "the inner view left its stale offset alone")
  assert.equal(outer, 3, "and the wheel went on to the view around it")
  app.press("down")
  app.press("end")
  assert.deepEqual(heard, ["down", "end"], "no row is below the drawn one")
  assert.equal(inner, 0, "and the keys left the stale offset alone")
  app.press("home")
  assert.deepEqual(heard, ["down", "end"], "Home asked for a row above, so the view took it")
  assert.equal(inner, 0)
  assert.deepEqual(plain(app.screen()).slice(0, 2), ["a", "b"])
  app.press("down")
  assert.equal(inner, 1, "a row is below the drawn one now")
})

test("a scroll area whose body draws itself still knows how tall it is", () => {
  const heard: string[] = []
  const changes: number[] = []
  const app = createTestApp({
    columns: 10,
    rows: 5,
    keys: (pressed) => {
      heard.push(pressed.name)
      return false
    },
    view: (frame) =>
      ScrollArea.Root(frame, { total: 3, onOffsetChange: (value) => changes.push(value) }, (root) =>
        ScrollArea.Viewport(root, frame.rect, () => {}),
      ),
  })
  app.press("down")
  assert.deepEqual(heard, ["down"], "the key went on: all of the content fits")
  assert.deepEqual(changes, [], "the view asked for no row")
  app.press("end")
  assert.deepEqual(heard, ["down", "end"])
})
