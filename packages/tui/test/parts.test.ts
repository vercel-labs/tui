import assert from "node:assert/strict"
import { test } from "node:test"
import {
  Button,
  CheckboxGroup,
  type CommitDetails,
  createTestApp,
  defaultTheme,
  definePrimitive,
  type PrimitiveContext,
  RadioGroup,
  type RootProps,
  Select,
  Slider,
  Table,
  Tabs,
  text,
} from "../src/index.ts"

const choices = [
  { value: "a", label: "Alpha" },
  { value: "b", label: "Beta" },
]

const columns = [{ label: "Name" }]

const rows = [
  { value: "a", cells: ["Alpha"] },
  { value: "b", cells: ["Beta"] },
]

// Each body below lays its items out its own way: two rows apart, or side by side. A click
// lands on the item drawn there, and the item's style is the one the component would draw.

test("a checkbox group's items take clicks where a body puts them", () => {
  const changes: string[][] = []
  const app = createTestApp({
    mouse: true,
    columns: 20,
    rows: 4,
    theme: { ...defaultTheme, selected: { fg: 2 }, highlight: { inverse: true } },
    view: (frame) => {
      CheckboxGroup.Root(
        frame,
        { id: "checks", items: choices, onValueChange: (value) => changes.push([...value]) },
        (root) =>
          CheckboxGroup.Content(root, frame.rect, (content) => {
            choices.forEach((choice, index) => {
              CheckboxGroup.Item(
                content,
                { x: 0, y: index * 2, columns: 20, rows: 1 },
                (item) => {
                  const mark = item.api.checked(item.value) ? "yes" : "no"
                  text(item.frame, 0, item.rect.y, `${item.label}: ${mark}`, item.style)
                },
                choice,
              )
            })
          }),
      )
    },
  })
  assert.deepEqual(app.screen(), ["Alpha: no", "", "Beta: no", ""])
  app.click(3, 2)
  assert.deepEqual(changes, [["b"]])
  assert.deepEqual(app.screen(), ["Alpha: no", "", "Beta: yes", ""])
  assert.equal(app.cell(0, 2).fg, 2, "the checked item has the selected role")
  assert.equal(app.cell(0, 2).inverse, true, "and the highlight, now the keys are on it")
  app.click(3, 1)
  assert.deepEqual(changes, [["b"]], "between the items is no item")
})

test("a radio group's items take clicks where a body puts them", () => {
  const picked: string[] = []
  const app = createTestApp({
    mouse: true,
    columns: 20,
    rows: 1,
    view: (frame) => {
      RadioGroup.Root(
        frame,
        { id: "radio", items: choices, onValueChange: (value) => picked.push(value) },
        (root) =>
          RadioGroup.Content(root, frame.rect, (content) => {
            choices.forEach((choice, index) => {
              RadioGroup.Item(
                content,
                { x: index * 10, y: 0, columns: 10, rows: 1 },
                (item) => text(item.frame, item.rect.x, 0, `<${item.label}>`, item.style),
                choice,
              )
            })
          }),
      )
    },
  })
  assert.deepEqual(app.screen(), ["<Alpha>   <Beta>"])
  app.click(12, 0)
  assert.deepEqual(picked, ["b"])
  assert.equal(app.cell(10, 0).bold, true, "the chosen item has the selected role")
})

test("tabs take clicks where a body puts them", () => {
  const opened: string[] = []
  const app = createTestApp({
    mouse: true,
    columns: 20,
    rows: 2,
    view: (frame) => {
      Tabs.Root(
        frame,
        { id: "tabs", items: choices, onValueChange: (value) => opened.push(value) },
        (root) =>
          Tabs.List(root, frame.rect, (list) => {
            choices.forEach((choice, index) => {
              Tabs.Item(
                list,
                { x: 0, y: index, columns: 20, rows: 1 },
                (item) => {
                  const open = item.api.value() === item.value
                  text(item.frame, 0, index, `${open ? ">" : " "} ${item.label}`, item.style)
                },
                choice,
              )
            })
          }),
      )
    },
  })
  assert.deepEqual(app.screen(), ["> Alpha", "  Beta"])
  app.click(4, 1)
  assert.deepEqual(opened, ["b"])
  assert.deepEqual(app.screen(), ["  Alpha", "> Beta"])
})

test("a table's rows take clicks where a body puts them", () => {
  const picked: string[] = []
  const app = createTestApp({
    mouse: true,
    columns: 20,
    rows: 4,
    view: (frame) => {
      Table.Root(
        frame,
        { id: "table", columns, rows, onValueChange: (value) => picked.push(value) },
        (root) =>
          Table.Content(root, frame.rect, (content) => {
            rows.forEach((row, index) => {
              Table.Item(
                content,
                { x: 0, y: index * 2, columns: 20, rows: 2 },
                (item) => {
                  text(item.frame, 0, item.rect.y, row.cells[0] ?? "", item.style)
                  text(item.frame, 2, item.rect.y + 1, "two rows tall", item.frame.theme.muted)
                },
                { value: row.value, label: row.cells[0] ?? "" },
              )
            })
          }),
      )
    },
  })
  app.click(5, 3)
  assert.deepEqual(picked, ["b"])
  assert.equal(app.cell(0, 2).bold, true, "the chosen row has the selected role")
})

test("a table row draws its cells when a body gives it none of its own", () => {
  const app = createTestApp({
    columns: 10,
    rows: 2,
    view: (frame) => {
      Table.Root(frame, { id: "table", columns, rows }, (root) =>
        Table.Content(root, frame.rect, (content) => {
          Table.Item(content, { x: 0, y: 1, columns: 10, rows: 1 }, null, {
            value: "b",
            label: "Beta",
          })
        }),
      )
    },
  })
  assert.deepEqual(app.screen(), ["", "Beta"])
})

test("a select's items take clicks where a body puts them", () => {
  const picked: string[] = []
  const app = createTestApp({
    mouse: true,
    columns: 20,
    rows: 3,
    view: (frame) => {
      Select.Root(
        frame,
        {
          id: "select",
          items: choices,
          defaultOpen: true,
          onValueChange: (value) => picked.push(value),
        },
        (root) =>
          Select.Content(root, frame.rect, (content) => {
            text(content.frame, 0, 0, `Now: ${content.api.value() || "none"}`)
            choices.forEach((choice, index) => {
              Select.Item(
                content,
                { x: index * 10, y: 2, columns: 10, rows: 1 },
                (item) => text(item.frame, item.rect.x, 2, item.label, item.style),
                choice,
              )
            })
          }),
      )
    },
  })
  assert.deepEqual(app.screen(), ["Now: none", "", "Alpha     Beta"])
  app.click(11, 2)
  assert.deepEqual(picked, ["b"])
  assert.equal(app.screen()[0], "Now: b")
})

test("a disabled select's items draw with the disabled role", () => {
  const app = createTestApp({
    columns: 20,
    rows: 3,
    theme: { ...defaultTheme, disabled: { fg: 5 } },
    view: (frame) => {
      Select.Root(frame, { id: "select", items: choices, disabled: true }, (root) =>
        Select.Content(root, frame.rect, (content) => {
          Select.Item(content, { x: 0, y: 2, columns: 10, rows: 1 }, null, choices[0])
        }),
      )
    },
  })
  assert.equal(app.cell(0, 2).fg, 5)
  assert.equal(app.cell(1, 2).fg, 5)
})

test("a slider's track takes clicks and drags where a body puts it", () => {
  const values: number[] = []
  const app = createTestApp({
    mouse: true,
    columns: 20,
    rows: 2,
    view: (frame) => {
      Slider.Root(
        frame,
        { id: "slider", defaultValue: 0, onValueChange: (value) => values.push(value) },
        (root) =>
          Slider.Content(root, frame.rect, (content) => {
            text(content.frame, 0, 0, `Volume ${content.api.value()}%`)
            Slider.Track(content, { x: 4, y: 1, columns: 11, rows: 1 })
          }),
      )
    },
  })
  assert.deepEqual(app.screen(), ["Volume 0%", "    ●──────────"])
  app.click(9, 1)
  assert.deepEqual(values, [50])
  assert.deepEqual(app.screen(), ["Volume 50%", "    ━━━━━●─────"])
  app.click(2, 1)
  assert.deepEqual(values, [50], "beside the track is not the track")
  app.press("right")
  assert.deepEqual(values, [50, 51], "and the keys still move it")
})

test("a body's track gets the style the slider would draw its knob in", () => {
  const marked = {
    ...defaultTheme,
    primary: { fg: 4 },
    highlight: { bg: 3 },
    disabled: { fg: 5 },
  }
  function sliders(disabled: boolean) {
    return createTestApp({
      columns: 12,
      rows: 2,
      theme: marked,
      view: (frame) => {
        for (const [row, id] of ["first", "second"].entries()) {
          Slider.Root(frame, { id, defaultValue: 50, disabled }, (root) =>
            Slider.Content(root, { x: 0, y: row, columns: 12, rows: 1 }, (content) => {
              Slider.Track(content, { x: 0, y: row, columns: 6, rows: 1 }, (track) => {
                text(track.frame, track.rect.x, track.rect.y, "======", track.style)
              })
            }),
          )
        }
      },
    })
  }
  const app = sliders(false)
  assert.deepEqual(app.screen(), ["======", "======"])
  // The first slider has the focus: primary under the highlight. The second is primary alone.
  assert.equal(app.cell(0, 0).fg, 4)
  assert.equal(app.cell(0, 0).bg, 3)
  assert.equal(app.cell(0, 1).fg, 4)
  assert.equal(app.cell(0, 1).bg, "default")
  const off = sliders(true)
  assert.equal(off.cell(0, 0).fg, 5)
  assert.equal(off.cell(0, 0).bg, "default")
})

test("a slider and a tab list in a rect with no rows draw nothing and take no clicks", () => {
  const changes: string[] = []
  const app = createTestApp({
    mouse: true,
    columns: 20,
    rows: 3,
    view: (frame) => {
      text(frame, 0, 0, "above the slider")
      text(frame, 0, 2, "above the tabs")
      Slider.Root(
        frame,
        { id: "slider", defaultValue: 0, onValueChange: (value) => changes.push(String(value)) },
        (root) => Slider.Content(root, { x: 0, y: 0, columns: 20, rows: 0 }),
      )
      Tabs.Root(
        frame,
        { id: "tabs", items: choices, onValueChange: (value) => changes.push(value) },
        (root) => Tabs.List(root, { x: 0, y: 2, columns: 20, rows: 0 }),
      )
    },
  })
  assert.deepEqual(app.screen(), ["above the slider", "", "above the tabs"])
  app.click(10, 0)
  app.click(8, 2)
  assert.deepEqual(changes, [])
})

test("a disabled component's items take no clicks", () => {
  const changes: string[] = []
  const note = (value: string | readonly string[]) => changes.push(String(value))
  const app = createTestApp({
    mouse: true,
    columns: 20,
    rows: 8,
    view: (frame) => {
      CheckboxGroup.Root(
        frame,
        { id: "checks", items: choices, disabled: true, onValueChange: note },
        (root) => CheckboxGroup.Content(root, { x: 0, y: 0, columns: 20, rows: 2 }),
      )
      RadioGroup.Root(
        frame,
        { id: "radio", items: choices, disabled: true, onValueChange: note },
        (root) => RadioGroup.Content(root, { x: 0, y: 2, columns: 20, rows: 2 }),
      )
      Tabs.Root(
        frame,
        { id: "tabs", items: choices, disabled: true, onValueChange: note },
        (root) => Tabs.List(root, { x: 0, y: 4, columns: 20, rows: 1 }),
      )
      Table.Root(
        frame,
        { id: "table", columns, rows, disabled: true, onValueChange: note },
        (root) => Table.Content(root, { x: 0, y: 5, columns: 20, rows: 3 }),
      )
    },
  })
  for (const y of [1, 3, 4, 7]) {
    app.click(9, y)
  }
  assert.deepEqual(changes, [])
})

interface ChoiceProps extends RootProps {
  onPress?: (value: string) => void
}

// A list of its own: each item is drawn where its body puts it, and a disabled one takes nothing.
const ChoiceList = definePrimitive({
  name: "choice-list",
  state: (_context: PrimitiveContext<ChoiceProps>) => ({}),
  api: (context: PrimitiveContext<ChoiceProps>) => ({
    /** Whether the item drawn with `value` was disabled. */
    isDisabled: (value: string) => context.isDisabled(value),
    /** Runs the `press` of the item drawn with `value`. */
    pressItem: (value: string) => context.press(value, null),
  }),
  slots: (slot, Root) => {
    const Content = slot("content", { focusable: true })
    const Item = slot("item", {
      press: (item) => item.props.onPress?.(item.value),
      draw: (item) => text(item.frame, item.rect.x, item.rect.y, item.label, item.style),
    })
    return { Root, Content, Item }
  },
})

test("a disabled item takes no clicks or press, and the component can skip it", () => {
  const pressed: string[] = []
  let api!: { isDisabled: (value: string) => boolean; pressItem: (value: string) => boolean }
  const items = [
    { value: "a", label: "Alpha", disabled: true },
    { value: "b", label: "Beta" },
  ]
  const app = createTestApp({
    mouse: true,
    columns: 12,
    rows: 2,
    view: (frame) => {
      ChoiceList.Root(frame, { id: "choices", onPress: (value) => pressed.push(value) }, (root) => {
        api = root.api
        ChoiceList.Content(root, frame.rect, (content) => {
          for (const [index, item] of items.entries()) {
            ChoiceList.Item(content, { x: 0, y: index, columns: 12, rows: 1 }, null, item)
          }
        })
      })
    },
  })
  assert.deepEqual(app.screen(), ["Alpha", "Beta"])
  assert.equal(api.isDisabled("a"), true)
  assert.equal(api.isDisabled("b"), false)
  assert.equal(api.pressItem("a"), false, "a disabled item has no press")
  assert.equal(api.pressItem("b"), true)
  assert.deepEqual(pressed, ["b"])
  app.click(2, 0)
  assert.deepEqual(pressed, ["b"], "a click on a disabled item does nothing")
  app.click(2, 1)
  assert.deepEqual(pressed, ["b", "b"], "a click on an enabled item presses it")
})

test("unnamed repeats of a component do not rescan the ids seen this frame", () => {
  class CountingSet extends Set<string> {
    probes = 0
    has(value: string) {
      this.probes++
      return super.has(value)
    }
  }
  const count = 120
  const app = createTestApp({
    columns: 20,
    rows: 2,
    view: (frame) => {
      for (let index = 0; index < count; index++) {
        Button.Root(frame, { label: "B" }, () => {})
      }
    },
  })
  const seen = new CountingSet()
  app.frame.seen = seen
  app.frame.redraw()
  app.settle()
  assert.ok(seen.probes < count * 3, `${seen.probes} seen probes for ${count} unnamed buttons`)
  assert.equal(seen.size, count)
  assert.ok(seen.has("button#120"), "the last button keeps its positional id")

  const clash = createTestApp({
    columns: 20,
    rows: 2,
    view: (frame) => {
      Button.Root(frame, { id: "button#2", label: "B" }, () => {})
      for (let index = 0; index < 3; index++) {
        Button.Root(frame, { label: "B" }, () => {})
      }
    },
  })
  clash.screen()
  assert.deepEqual(
    [...clash.frame.seen].toSorted(),
    ["button", "button#2", "button#3", "button#4"],
    "an explicit button#2 is skipped by the unnamed sequence",
  )
})

test("CommitDetails names a settled change, with no way to cancel it", () => {
  const details: CommitDetails = { reason: "pointer-release", source: "mouse", key: null }
  assert.deepEqual(details, { reason: "pointer-release", source: "mouse", key: null })
})
