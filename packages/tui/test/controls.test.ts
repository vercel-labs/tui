import assert from "node:assert/strict"
import { test } from "node:test"
import { createAgent } from "../src/agent/agent.ts"
import { Button, createTestApp, RadioGroup, Select, Slider, Switch } from "../src/index.ts"

const fruits = [
  { value: "apple", label: "Apple" },
  { value: "banana", label: "Banana" },
  { value: "cherry", label: "Cherry" },
]

const line = (value: string, row = 0) => ({ x: 0, y: row, columns: 40, rows: 1 })

const track = (filled: number, empty: number, shown: string) =>
  `Volume ${"━".repeat(filled)}●${"─".repeat(empty)} ${shown}`

test("a button presses with Enter, Space and a click, and only while it has the focus", () => {
  const pressed: string[] = []
  const app = createTestApp({
    mouse: true,
    columns: 40,
    rows: 2,
    view: (frame) => {
      Button.Root(frame, { id: "ok", label: "OK", onPress: () => pressed.push("ok") }, (root) =>
        Button.Content(root, line("", 0)),
      )
      Button.Root(
        frame,
        { id: "cancel", label: "Cancel", onPress: () => pressed.push("cancel") },
        (root) => Button.Content(root, line("", 1)),
      )
    },
  })
  assert.equal(app.focused(), "ok/content")
  assert.deepEqual(app.screen(), ["[ OK ]", "[ Cancel ]"])
  app.press("enter")
  app.press("space")
  assert.deepEqual(pressed, ["ok", "ok"])
  app.press("tab")
  assert.equal(app.focused(), "cancel/content")
  app.press("enter")
  app.click(2, 0)
  assert.deepEqual(pressed, ["ok", "ok", "cancel", "ok"])
  // A modified Enter doesn't press it.
  app.press("ctrl+enter")
  assert.deepEqual(pressed, ["ok", "ok", "cancel", "ok"])
})

test("a button's api presses its activation", () => {
  let presses = 0
  let api: { press: () => boolean } | undefined
  createTestApp({
    columns: 40,
    rows: 1,
    view: (frame) =>
      Button.Root(frame, { id: "ok", label: "OK", onPress: () => presses++ }, (root) => {
        api = root.api
        return Button.Content(root, line("", 0))
      }),
  })
  assert.ok(api)
  assert.equal(api.press(), true)
  assert.equal(api.press(), true)
  assert.equal(presses, 2)
})

test("a disabled button is skipped by Tab, draws muted, and takes no keys or clicks", () => {
  let presses = 0
  const app = createTestApp({
    mouse: true,
    columns: 40,
    rows: 2,
    view: (frame) => {
      Button.Root(
        frame,
        { id: "off", label: "Save", disabled: true, onPress: () => presses++ },
        (root) => Button.Content(root, line("", 0)),
      )
      Button.Root(frame, { id: "on", label: "Cancel", onPress: () => presses++ }, (root) =>
        Button.Content(root, line("", 1)),
      )
    },
  })
  assert.equal(app.focused(), "on/content")
  app.press("enter")
  app.click(2, 0)
  assert.equal(presses, 1)
  assert.equal(app.cell(3, 0).dim, true)
  // Tab wraps between focusable parts, so the disabled one is never reached.
  app.press("tab")
  assert.equal(app.focused(), "on/content")
})

test("a radio group moves with the arrows and chooses as it moves", () => {
  const changes: string[] = []
  const app = createTestApp({
    columns: 40,
    rows: 3,
    view: (frame) =>
      RadioGroup.Root(
        frame,
        {
          id: "fruit",
          items: fruits,
          onValueChange: (value, details) => changes.push(`${value} ${details.reason}`),
        },
        (root) => RadioGroup.Content(root, frame.rect),
      ),
  })
  assert.deepEqual(app.screen(), ["○ Apple", "○ Banana", "○ Cherry"])
  app.press("down")
  app.press("down")
  assert.deepEqual(app.screen(), ["○ Apple", "○ Banana", "◉ Cherry"])
  assert.deepEqual(changes, ["banana list-navigation", "cherry list-navigation"])
  app.press("home")
  assert.deepEqual(app.screen(), ["◉ Apple", "○ Banana", "○ Cherry"])
  // Left and Right move and choose too, and go around.
  app.press("left")
  assert.deepEqual(app.screen(), ["○ Apple", "○ Banana", "◉ Cherry"])
  app.press("right")
  assert.deepEqual(app.screen(), ["◉ Apple", "○ Banana", "○ Cherry"])
})

test("a radio group reads loop from the current props", () => {
  const changes: string[] = []
  let loop = true
  const app = createTestApp({
    columns: 40,
    rows: 3,
    view: (frame) =>
      RadioGroup.Root(
        frame,
        { id: "fruit", items: fruits, loop, onValueChange: (value) => changes.push(value) },
        (root) => RadioGroup.Content(root, frame.rect),
      ),
  })
  app.press("left")
  assert.deepEqual(changes, ["cherry"])
  loop = false
  app.frame.redraw()
  app.settle()
  app.press("right")
  assert.equal(changes.at(-1), "cherry", "the last item stays when looping is off")
  assert.deepEqual(app.screen(), ["○ Apple", "○ Banana", "◉ Cherry"])
})

test("in-place radio item changes reach navigation after a redraw", () => {
  const live = [
    { value: "a", label: "A" },
    { value: "b", label: "B" },
  ]
  let value = ""
  const app = createTestApp({
    columns: 20,
    rows: 2,
    view: (frame) =>
      RadioGroup.Root(
        frame,
        { id: "radio", items: live, onValueChange: (next) => (value = next) },
        (root) => RadioGroup.Content(root, frame.rect),
      ),
  })
  live[1] = { value: "beta", label: "Beta" }
  app.frame.redraw()
  app.settle()
  app.press("end")
  assert.equal(value, "beta")
  live.push({ value: "gamma", label: "Gamma" })
  app.frame.redraw()
  app.settle()
  app.press("end")
  assert.equal(value, "gamma")
})

test("an in-place edit in the middle of a long radio group reaches the next arrow", () => {
  const live = Array.from({ length: 2000 }, (_, index) => ({
    value: `radio-${index}`,
    label: `Radio ${index}`,
  }))
  let value = ""
  const app = createTestApp({
    columns: 24,
    rows: 3,
    view: (frame) =>
      RadioGroup.Root(
        frame,
        {
          id: "radio",
          items: live,
          defaultHighlighted: "radio-1000",
          onValueChange: (next) => (value = next),
        },
        (root) => RadioGroup.Content(root, frame.rect),
      ),
  })
  app.press("down")
  assert.equal(value, "radio-1001")
  live[1002] = { value: "changed", label: "Changed" }
  app.frame.redraw()
  app.settle()
  app.press("down")
  assert.equal(value, "changed")
})

test("a typeahead keystroke reads each radio item a few times, not once per candidate", () => {
  const list = Array.from({ length: 2000 }, (_, index) => ({
    value: `radio-${index}`,
    label: `Radio ${index}`,
  }))
  let reads = 0
  const items = new Proxy(list, {
    get(target, key, receiver) {
      if (typeof key === "string" && /^[0-9]+$/.test(key)) {
        reads++
      }
      return Reflect.get(target, key, receiver)
    },
  })
  const app = createTestApp({
    columns: 24,
    rows: 3,
    view: (frame) =>
      RadioGroup.Root(frame, { items }, (root) => RadioGroup.Content(root, frame.rect)),
  })
  assert.equal(app.screen()[0], "○ Radio 0")
  reads = 0
  app.press("z")
  assert.equal(app.screen()[0], "○ Radio 0", "nothing starts with z")
  assert.ok(reads <= 2000 * 4, `one keystroke read the items ${reads} times`)
})

test("a controlled radio group reports a change but keeps the owner's value", () => {
  const changes: string[] = []
  const app = createTestApp({
    columns: 40,
    rows: 3,
    view: (frame) =>
      RadioGroup.Root(
        frame,
        {
          id: "fruit",
          items: fruits,
          value: "apple",
          onValueChange: (value) => changes.push(value),
        },
        (root) => RadioGroup.Content(root, frame.rect),
      ),
  })
  app.press("down")
  assert.deepEqual(changes, ["banana"])
  assert.deepEqual(app.screen(), ["◉ Apple", "○ Banana", "○ Cherry"])
})

test("a radio group clicks a row, and a disabled one is skipped", () => {
  let picked = ""
  const app = createTestApp({
    mouse: true,
    columns: 40,
    rows: 4,
    view: (frame) => {
      RadioGroup.Root(
        frame,
        { id: "fruit", items: fruits, onValueChange: (value) => (picked = value) },
        (root) => RadioGroup.Content(root, { x: 0, y: 0, columns: 40, rows: 3 }),
      )
      RadioGroup.Root(frame, { id: "off", items: fruits, disabled: true }, (root) =>
        RadioGroup.Content(root, { x: 0, y: 3, columns: 40, rows: 1 }),
      )
    },
  })
  assert.equal(app.focused(), "fruit/content")
  app.press("tab")
  assert.equal(app.focused(), "fruit/content")
  app.click(2, 1)
  assert.equal(picked, "banana")
  assert.equal(app.cell(1, 3).dim, true)
})

test("an agent chooses a radio item and reads its state", () => {
  const app = createTestApp({
    columns: 40,
    rows: 3,
    view: (frame) =>
      RadioGroup.Root(frame, { id: "fruit", items: fruits }, (root) =>
        RadioGroup.Content(root, frame.rect),
      ),
  })
  const agent = createAgent(app)
  const result = agent.act({ steps: [{ ref: "fruit", action: "select", args: ["cherry"] }] })
  assert.equal(result.ok, true, result.error)
  assert.equal(result.snapshot.components[0]?.state.value, "cherry")
  assert.match(
    agent.act({ steps: [{ ref: "fruit", action: "select", args: ["x"] }] }).error,
    /no item "x"/,
  )
})

test("a switch toggles with Space, Enter and a click, and stays controlled when told", () => {
  const changes: boolean[] = []
  let on = false
  const app = createTestApp({
    mouse: true,
    columns: 40,
    rows: 2,
    view: (frame) => {
      Switch.Root(
        frame,
        { id: "dark", label: "Dark", onCheckedChange: (value) => changes.push(value) },
        (root) => Switch.Content(root, line("", 0)),
      )
      Switch.Root(
        frame,
        { id: "mute", label: "Mute", checked: on, onCheckedChange: (value) => (on = value) },
        (root) => Switch.Content(root, line("", 1)),
      )
    },
  })
  assert.deepEqual(app.screen(), ["○── Dark", "○── Mute"])
  app.press("space")
  app.press("enter")
  assert.deepEqual(changes, [true, false])
  assert.deepEqual(app.screen(), ["○── Dark", "○── Mute"])
  app.click(1, 0)
  assert.deepEqual(changes, [true, false, true])
  assert.deepEqual(app.screen(), ["━━● Dark", "○── Mute"])
})

test("a canceled switch key bubbles to the app", () => {
  const seen: string[] = []
  const app = createTestApp({
    columns: 40,
    rows: 1,
    view: (frame) =>
      Switch.Root(
        frame,
        {
          id: "dark",
          label: "Dark",
          onCheckedChange: (_value, details) => details.cancel(),
        },
        (root) => Switch.Content(root, frame.rect),
      ),
    keys: (key) => {
      seen.push(key.name)
      return false
    },
  })
  app.press("space")
  app.press("enter")
  assert.deepEqual(seen, ["char", "enter"])
  assert.deepEqual(app.screen(), ["○── Dark"])
})

test("a disabled switch draws muted and ignores keys", () => {
  const changes: boolean[] = []
  const app = createTestApp({
    columns: 40,
    rows: 1,
    view: (frame) =>
      Switch.Root(
        frame,
        {
          id: "dark",
          label: "Dark",
          disabled: true,
          onCheckedChange: (value) => changes.push(value),
        },
        (root) => Switch.Content(root, frame.rect),
      ),
  })
  app.press("space")
  assert.deepEqual(changes, [])
  assert.deepEqual(app.screen(), ["○── Dark"])
  assert.equal(app.cell(1, 0).dim, true)
})

test("an agent toggles and sets a switch", () => {
  const app = createTestApp({
    columns: 40,
    rows: 1,
    view: (frame) =>
      Switch.Root(frame, { id: "dark", label: "Dark" }, (root) => Switch.Content(root, frame.rect)),
  })
  const agent = createAgent(app)
  agent.act({ steps: [{ ref: "dark", action: "toggle", args: [] }] })
  assert.equal(agent.snapshot().components[0]?.state.checked, true)
  agent.act({ steps: [{ ref: "dark", action: "setChecked", args: ["false"] }] })
  assert.equal(agent.snapshot().components[0]?.state.checked, false)
})

test("a slider steps, jumps to either end, and clamps", () => {
  const values: number[] = []
  const app = createTestApp({
    columns: 40,
    rows: 1,
    view: (frame) =>
      Slider.Root(
        frame,
        {
          id: "volume",
          label: "Volume",
          defaultValue: 3,
          max: 10,
          onValueChange: (value) => values.push(value),
        },
        (root) => Slider.Content(root, frame.rect),
      ),
  })
  assert.equal(app.screen()[0], track(9, 21, "3"))
  app.press("right")
  app.press("right")
  assert.equal(app.screen()[0], track(15, 15, "5"))
  assert.deepEqual(values, [4, 5])
  app.press("end")
  app.press("right")
  assert.equal(app.screen()[0], track(29, 0, "10"))
  app.press("pageup")
  assert.equal(app.screen()[0], track(29, 0, "10"), "PageUp at the maximum stays")
  app.press("pagedown")
  assert.equal(app.screen()[0], track(0, 30, "0"), "PageDown moves down ten steps")
  app.press("pageup")
  assert.equal(app.screen()[0], track(29, 0, "10"), "PageUp moves up ten steps")
  assert.deepEqual(values, [4, 5, 10, 0, 10])
})

test("a slider sets its value from a click on the track, and a controlled one stays", () => {
  const values: number[] = []
  const app = createTestApp({
    mouse: true,
    columns: 40,
    rows: 2,
    view: (frame) => {
      Slider.Root(
        frame,
        { id: "volume", label: "Volume", max: 10, onValueChange: (value) => values.push(value) },
        (root) => Slider.Content(root, line("", 0)),
      )
      Slider.Root(
        frame,
        {
          id: "fixed",
          label: "Fixed",
          value: 2,
          max: 10,
          onValueChange: (value) => values.push(value),
        },
        (root) => Slider.Content(root, line("", 1)),
      )
    },
  })
  // "Volume " is 7 columns and the track is 31 wide: column 17 is a third of the way.
  app.click(17, 0)
  assert.deepEqual(values, [3])
  app.press("tab")
  app.press("right")
  assert.deepEqual(values, [3, 3])
  assert.equal(app.screen()[1], "Fixed ━━━━━━●───────────────────────── 2")
})

test("a slider with a positive min starts at min", () => {
  const app = createTestApp({
    columns: 20,
    rows: 1,
    view: (frame) =>
      Slider.Root(frame, { id: "zoom", min: 5, max: 10 }, (root) =>
        Slider.Content(root, frame.rect),
      ),
  })
  const agent = createAgent(app)
  assert.equal(agent.snapshot().components[0]?.state.value, 5)
  app.press("home")
  assert.equal(agent.snapshot().components[0]?.state.value, 5)
})

test("a slider reaches max when the range is not divisible by step", () => {
  const values: number[] = []
  const app = createTestApp({
    mouse: true,
    columns: 12,
    rows: 1,
    view: (frame) =>
      Slider.Root(
        frame,
        {
          id: "level",
          label: "V",
          max: 10,
          step: 3,
          onValueChange: (value) => values.push(value),
        },
        (root) => Slider.Content(root, frame.rect),
      ),
  })
  app.press("end")
  assert.equal(values[values.length - 1], 10)
  app.press("home")
  // "V " is 2 columns and " 0" is 2, so the track ends at column 9.
  app.click(9, 0)
  assert.equal(values[values.length - 1], 10)
  const agent = createAgent(app)
  agent.act({ steps: [{ ref: "level", action: "setValue", args: ["10"] }] })
  assert.equal(agent.snapshot().components[0]?.state.value, 10)
})

test("a disabled slider draws muted and takes no keys", () => {
  const values: number[] = []
  const app = createTestApp({
    columns: 40,
    rows: 1,
    view: (frame) =>
      Slider.Root(
        frame,
        {
          id: "volume",
          label: "Volume",
          disabled: true,
          onValueChange: (value) => values.push(value),
        },
        (root) => Slider.Content(root, frame.rect),
      ),
  })
  app.press("right")
  assert.deepEqual(values, [])
  assert.equal(app.cell(7, 0).dim, true)
})

test("an agent sets a slider by value and by steps", () => {
  const app = createTestApp({
    columns: 40,
    rows: 1,
    view: (frame) =>
      Slider.Root(frame, { id: "volume", max: 10 }, (root) => Slider.Content(root, frame.rect)),
  })
  const agent = createAgent(app)
  agent.act({ steps: [{ ref: "volume", action: "setValue", args: ["7"] }] })
  assert.equal(agent.snapshot().components[0]?.state.value, 7)
  agent.act({ steps: [{ ref: "volume", action: "stepBy", args: ["-2"] }] })
  assert.equal(agent.snapshot().components[0]?.state.value, 5)
  assert.match(
    agent.act({ steps: [{ ref: "volume", action: "setValue", args: ["nope"] }] }).error,
    /not a number/,
  )
})

test("a select opens below its field, moves, chooses and closes", () => {
  const changes: string[] = []
  const app = createTestApp({
    columns: 40,
    rows: 4,
    view: (frame) =>
      Select.Root(
        frame,
        {
          id: "fruit",
          label: "Fruit",
          items: fruits,
          placeholder: "Pick one",
          onValueChange: (value, details) => changes.push(`${value} ${details.reason}`),
        },
        (root) => Select.Content(root, frame.rect),
      ),
  })
  assert.deepEqual(app.screen(), ["Fruit: Pick one ▾", "", "", ""])
  app.press("enter")
  assert.deepEqual(app.screen(), ["Fruit: Pick one ▴", "  Apple", "  Banana", "  Cherry"])
  app.press("down")
  app.press("down")
  app.press("enter")
  assert.deepEqual(app.screen(), ["Fruit: Cherry ▾", "", "", ""])
  assert.deepEqual(changes, ["cherry item-press"])
})

test("Escape closes a select without choosing, and a click chooses a row", () => {
  const changes: string[] = []
  const app = createTestApp({
    mouse: true,
    columns: 40,
    rows: 4,
    view: (frame) =>
      Select.Root(
        frame,
        {
          id: "fruit",
          items: fruits,
          defaultValue: "banana",
          onValueChange: (value) => changes.push(value),
        },
        (root) => Select.Content(root, frame.rect),
      ),
  })
  app.press("enter")
  assert.equal(app.screen()[2], "✓ Banana")
  app.press("escape")
  assert.deepEqual(changes, [])
  app.click(2, 0)
  assert.equal(app.screen()[0], "Banana ▴")
  app.click(2, 3)
  assert.deepEqual(changes, ["cherry"])
  assert.equal(app.screen()[0], "Cherry ▾")
})

test("an open select reads a middle value changed in place on the next arrow", () => {
  const live = Array.from({ length: 2000 }, (_, index) => ({
    value: `item-${index}`,
    label: `Item ${index}`,
  }))
  let highlighted = ""
  const app = createTestApp({
    columns: 40,
    rows: 4,
    view: (frame) =>
      Select.Root(
        frame,
        {
          id: "pick",
          items: live,
          defaultOpen: true,
          defaultHighlighted: "item-1000",
          onHighlight: (value) => (highlighted = value),
        },
        (root) => Select.Content(root, frame.rect),
      ),
  })
  app.press("down")
  assert.equal(highlighted, "item-1001")
  live[1002] = { value: "changed", label: "Changed" }
  app.frame.redraw()
  app.settle()
  app.press("down")
  assert.equal(highlighted, "changed")
})

test("an open select reads each item's value once a frame", () => {
  let reads = 0
  const items = Array.from({ length: 1000 }, (_, index) => {
    const item = { label: `Item ${index}` } as { value: string; label: string }
    Object.defineProperty(item, "value", {
      enumerable: true,
      get() {
        reads++
        return `item-${index}`
      },
    })
    return item
  })
  const app = createTestApp({
    columns: 40,
    rows: 4,
    view: (frame) =>
      Select.Root(frame, { id: "pick", items, defaultOpen: true }, (root) =>
        Select.Content(root, frame.rect),
      ),
  })
  assert.equal(app.screen()[1], "  Item 0")
  reads = 0
  app.frame.redraw()
  app.settle()
  assert.ok(reads <= items.length * 2, `one open frame read ${reads} values for 1000 items`)
})

test("an open select finds the first of repeated values, as it draws and moves", () => {
  const items = [
    { value: "a", label: "First" },
    { value: "b", label: "Second" },
    { value: "a", label: "Again" },
    { value: "c", label: "Last" },
  ]
  let highlighted = ""
  const app = createTestApp({
    columns: 40,
    rows: 5,
    view: (frame) =>
      Select.Root(
        frame,
        {
          id: "pick",
          items,
          defaultOpen: true,
          defaultValue: "a",
          onHighlight: (value) => (highlighted = value),
        },
        (root) => Select.Content(root, frame.rect),
      ),
  })
  assert.deepEqual(app.screen().slice(0, 5), [
    "First ▴",
    "✓ First",
    "  Second",
    "✓ Again",
    "  Last",
  ])
  app.press("down")
  assert.equal(highlighted, "b")
  app.press("down")
  assert.equal(highlighted, "a")
})

test("an open select reads a value removed in place before the next key", () => {
  const live = [
    { value: "a", label: "Alpha" },
    { value: "b", label: "Beta" },
    { value: "c", label: "Gamma" },
  ]
  const chosen: string[] = []
  const app = createTestApp({
    columns: 40,
    rows: 4,
    view: (frame) =>
      Select.Root(
        frame,
        {
          id: "pick",
          items: live,
          defaultOpen: true,
          defaultHighlighted: "b",
          onValueChange: (value) => chosen.push(value),
        },
        (root) => Select.Content(root, frame.rect),
      ),
  })
  live.splice(1, 1)
  app.press("enter")
  assert.deepEqual(chosen, ["a"], "the item removed before the key isn't chosen")
})

test("an open select reads loop from the current props", () => {
  let loop = true
  let highlighted = ""
  const app = createTestApp({
    columns: 40,
    rows: 4,
    view: (frame) =>
      Select.Root(
        frame,
        {
          id: "pick",
          items: fruits,
          defaultOpen: true,
          loop,
          onHighlight: (value) => (highlighted = value),
        },
        (root) => Select.Content(root, frame.rect),
      ),
  })
  app.press("up")
  assert.equal(highlighted, "cherry")
  loop = false
  app.frame.redraw()
  app.settle()
  app.press("down")
  assert.equal(highlighted, "cherry", "the last item stays when looping is off")
})

test("a controlled select reports opening and choosing while the owner decides", () => {
  const opens: boolean[] = []
  const changes: string[] = []
  const app = createTestApp({
    columns: 40,
    rows: 4,
    view: (frame) =>
      Select.Root(
        frame,
        {
          id: "fruit",
          items: fruits,
          value: "apple",
          open: false,
          onValueChange: (value) => changes.push(value),
          onOpenChange: (open) => opens.push(open),
        },
        (root) => Select.Content(root, frame.rect),
      ),
  })
  app.press("enter")
  assert.deepEqual(opens, [true])
  assert.deepEqual(app.screen(), ["Apple ▾", "", "", ""])
  app.press("down")
  app.press("enter")
  assert.deepEqual(changes, [])
  assert.deepEqual(app.screen(), ["Apple ▾", "", "", ""])
})

test("a disabled select is skipped and does not open", () => {
  const app = createTestApp({
    columns: 40,
    rows: 4,
    view: (frame) => {
      Select.Root(
        frame,
        { id: "off", items: fruits, disabled: true, placeholder: "Pick one" },
        (root) => Select.Content(root, { x: 0, y: 0, columns: 40, rows: 3 }),
      )
      Button.Root(frame, { id: "next", label: "Next" }, (root) => Button.Content(root, line("", 3)))
    },
  })
  assert.equal(app.focused(), "next/content")
  app.press("enter")
  assert.deepEqual(app.screen(), ["Pick one ▾", "", "", "[ Next ]"])
  assert.equal(app.cell(1, 0).dim, true)
})

test("a select scrolls its list to keep the highlight in view", () => {
  const items = Array.from({ length: 10 }, (_, index) => ({
    value: `v${index}`,
    label: `Item ${index}`,
  }))
  const app = createTestApp({
    columns: 40,
    rows: 4,
    view: (frame) =>
      Select.Root(frame, { id: "long", items, defaultValue: "v0" }, (root) =>
        Select.Content(root, frame.rect),
      ),
  })
  app.press("enter")
  app.press("end")
  assert.deepEqual(app.screen(), ["Item 0 ▴", "  Item 7", "  Item 8", "  Item 9"])
})

test("an agent opens and chooses in a select", () => {
  const changes: string[] = []
  const app = createTestApp({
    columns: 40,
    rows: 4,
    view: (frame) =>
      Select.Root(
        frame,
        { id: "fruit", items: fruits, onValueChange: (value) => changes.push(value) },
        (root) => Select.Content(root, frame.rect),
      ),
  })
  const agent = createAgent(app)
  agent.act({ steps: [{ ref: "fruit", action: "open", args: [] }] })
  const result = agent.act({ steps: [{ ref: "fruit", action: "select", args: ["banana"] }] })
  assert.equal(result.ok, true, result.error)
  assert.deepEqual(changes, ["banana"])
  assert.equal(result.snapshot.components[0]?.state.value, "banana")
})
