import assert from "node:assert/strict"
import { test } from "node:test"
import { createAgent } from "../src/agent/agent.ts"
import {
  CheckboxGroup,
  createMarkdown,
  createStyles,
  createTestApp,
  defaultTheme,
  definePrimitive,
  Input,
  Listbox,
  mergeStyles,
  mergeThemes,
  type PrimitiveContext,
  type RootProps,
  split,
  Table,
  Tabs,
  text,
  type Theme,
} from "../src/index.ts"
import { confirmPrompt } from "../src/prompt/prompt.ts"

const theme: Theme = {
  ...defaultTheme,
  primary: { fg: "#ff5f00", bold: true },
  highlight: { bg: 8 },
  code: { fg: "#00ff00" },
}

const choices = [
  { value: "a", label: "A" },
  { value: "b", label: "B" },
]

interface BadgeProps extends RootProps {
  disabled?: boolean
}

const Badge = definePrimitive({
  name: "badge",
  state: (_context: PrimitiveContext<BadgeProps>) => ({}),
  api: (context) => ({ theme: () => context.theme() }),
  slots: (slot, Root) => {
    const Label = slot("label", {
      style: (label) => (label.props.disabled ? label.theme.disabled : label.theme.warning),
      draw: (label) => {
        text(label.frame, label.rect.x, label.rect.y, "Badge", label.style, label.rect)
      },
    })
    return { Root, Label }
  },
})

test("components and prompts draw with the app's theme", () => {
  const items = [
    { value: "a", label: "A" },
    { value: "b", label: "B" },
  ]
  const app = createTestApp({
    columns: 10,
    rows: 2,
    theme,
    view: (frame) =>
      Listbox.Root(frame, { id: "list", items, value: "b" }, (root) =>
        Listbox.Content(root, frame.rect),
      ),
  })
  const { cells, styles } = app.frame
  // The highlighted item takes the theme's highlight; the chosen one, its selected style.
  assert.equal(cells.styles[1], styles.style({ bg: 8 }))
  assert.equal(cells.styles[10 + 1], styles.style({ bold: true }))
  app.press("down")
  assert.equal(cells.styles[10 + 1], styles.style({ bold: true, bg: 8 }))

  const prompt = createTestApp({ ...confirmPrompt({ message: "Go?", theme }, () => {}) })
  assert.equal(prompt.frame.cells.styles[0], prompt.frame.styles.style(theme.primary))
})

test("Markdown draws with the theme it's given", () => {
  const styles = createStyles()
  const line = createMarkdown(styles, theme).lines("Run `it`", 20)[0]
  assert.equal(line?.find((span) => span.text === "it")?.style, styles.style({ fg: "#00ff00" }))
})

test("a merged style takes each setting from the style over it", () => {
  assert.deepEqual(mergeStyles({ fg: 1, bold: true }, { fg: 2, italic: true }), {
    fg: 2,
    bg: undefined,
    bold: true,
    dim: undefined,
    italic: true,
    underline: undefined,
    inverse: undefined,
    strikethrough: undefined,
    link: undefined,
  })
})

test("a style is the same id however it's asked for, and a malformed color is the default", () => {
  const styles = createStyles()
  const blue = styles.style({ fg: "#3291ff", bold: true })
  assert.equal(styles.style({ fg: "#3291FF", bold: true }), blue)
  assert.notEqual(styles.style({ fg: "#3291ff" }), blue)
  assert.equal(styles.style({ fg: "#12xx56" }), 0)
  assert.equal(styles.style({ fg: "#fff" }), 0)
  assert.equal(styles.style({}), 0)
  const length = styles.foregrounds.length
  for (let index = 0; index < 100; index++) {
    styles.style({ fg: "#3291ff", bold: true })
  }
  assert.equal(styles.foregrounds.length, length)
})

test("a theme prop overrides roles for one instance, and the keys keep their roles", () => {
  const app = createTestApp({
    columns: 20,
    rows: 2,
    view: (frame) => {
      const [left, right] = split(frame.rect, "columns", [10, -1])
      Listbox.Root(frame, { id: "plain", items: choices, value: "a" }, (root) =>
        Listbox.Content(root, left),
      )
      Listbox.Root(
        frame,
        {
          id: "warm",
          items: choices,
          value: "a",
          theme: { selected: { fg: 1 }, highlight: { bg: 4 } },
        },
        (root) => Listbox.Content(root, right),
      )
    },
  })
  const plain = app.cell(0, 0)
  const warm = app.cell(10, 0)
  // Both are the chosen item, and bold; only the second takes the instance's color.
  assert.equal(plain.bold, true)
  assert.equal(plain.fg, "default")
  assert.equal(warm.bold, true)
  assert.equal(warm.fg, 1)
  // The focus starts on the first list, so only its item is highlighted.
  assert.equal(plain.inverse, true)
  assert.equal(warm.inverse, false)
  app.press("tab")
  assert.equal(app.cell(0, 0).inverse, false)
  const focused = app.cell(10, 0)
  assert.equal(focused.bg, 4)
  assert.equal(focused.fg, 1)
  assert.equal(focused.bold, true)
  app.press("down")
  assert.equal(app.cell(10, 0).bg, "default")
  assert.equal(app.cell(10, 1).bg, 4)
})

test("a style prop draws an instance's content over its theme roles", () => {
  const app = createTestApp({
    columns: 30,
    rows: 6,
    view: (frame) => {
      Listbox.Root(
        frame,
        { id: "list", items: choices, value: "a", style: { fg: 2, italic: true } },
        (root) => Listbox.Content(root, { x: 0, y: 0, columns: 30, rows: 2 }),
      )
      Input.Root(
        frame,
        { id: "input", defaultValue: "hi", style: { fg: 3, underline: true } },
        (root) => Input.Field(root, { x: 0, y: 2, columns: 30, rows: 1 }),
      )
      Table.Root(
        frame,
        {
          id: "table",
          columns: [{ label: "Name" }],
          rows: [{ value: "r", cells: ["row"] }],
          style: { fg: 5 },
        },
        (root) => Table.Content(root, { x: 0, y: 3, columns: 30, rows: 3 }),
      )
    },
  })
  const item = app.cell(0, 0)
  assert.equal(item.fg, 2)
  assert.equal(item.italic, true)
  assert.equal(item.bold, true)
  const typed = app.cell(0, 2)
  assert.equal(typed.fg, 3)
  assert.equal(typed.underline, true)
  assert.equal(app.cell(0, 3).fg, 5)
  assert.equal(app.cell(0, 4).fg, 5)
})

test("tabs and checkboxes draw their instance's style over their roles", () => {
  const app = createTestApp({
    columns: 20,
    rows: 3,
    view: (frame) => {
      Tabs.Root(
        frame,
        { id: "tabs", items: choices, defaultValue: "a", style: { fg: 6 } },
        (root) => Tabs.List(root, { x: 0, y: 0, columns: 20, rows: 1 }),
      )
      CheckboxGroup.Root(
        frame,
        { id: "checks", items: choices, defaultValue: ["a"], style: { fg: 3 } },
        (root) => CheckboxGroup.Content(root, { x: 0, y: 1, columns: 20, rows: 2 }),
      )
    },
  })
  assert.equal(app.cell(0, 0).fg, 6)
  assert.equal(app.cell(0, 1).fg, 3)
  assert.equal(app.cell(0, 2).fg, 3)
})

test("a controlled value and an uncontrolled one keep their instance's style by mouse and key", () => {
  const picked: string[] = []
  const app = createTestApp({
    columns: 20,
    rows: 2,
    mouse: true,
    view: (frame) => {
      const [left, right] = split(frame.rect, "columns", [10, -1])
      Listbox.Root(
        frame,
        {
          id: "controlled",
          items: choices,
          value: "a",
          theme: { selected: { fg: 1 }, highlight: { bg: 6 } },
          onValueChange: (value) => picked.push(value),
        },
        (root) => Listbox.Content(root, left),
      )
      Listbox.Root(
        frame,
        {
          id: "uncontrolled",
          items: choices,
          defaultValue: "a",
          activation: "automatic",
          theme: { selected: { fg: 2 } },
        },
        (root) => Listbox.Content(root, right),
      )
    },
  })
  app.click(2, 1)
  assert.deepEqual(picked, ["b"])
  // The controlled value stays "a": the chosen item keeps its color, and the click only moves
  // the highlight.
  assert.equal(app.cell(0, 0).fg, 1)
  assert.equal(app.cell(0, 1).bg, 6)
  app.press("tab")
  app.press("down")
  assert.equal(app.cell(10, 1).fg, 2)
})

test("a custom primitive takes the instance's roles and style", () => {
  const seen: { theme: Theme | null } = { theme: null }
  const app = createTestApp({
    columns: 20,
    rows: 2,
    view: (frame) => {
      Badge.Root(frame, { id: "warn", theme: { warning: { fg: 5 } } }, (root) => {
        seen.theme = root.api.theme()
        Badge.Label(root, { x: 0, y: 0, columns: 10, rows: 1 })
      })
      Badge.Root(frame, { id: "off", disabled: true, style: { italic: true } }, (root) =>
        Badge.Label(root, { x: 0, y: 1, columns: 10, rows: 1 }),
      )
    },
  })
  const warning = app.cell(0, 0)
  assert.equal(warning.fg, 5)
  assert.equal(warning.bold, true)
  assert.equal(seen.theme?.warning.fg, 5)
  const disabled = app.cell(0, 1)
  assert.equal(disabled.dim, true)
  assert.equal(disabled.italic, true)
})

test("an agent acts on a component with its own theme", () => {
  const app = createTestApp({
    columns: 10,
    rows: 2,
    view: (frame) =>
      Listbox.Root(frame, { id: "files", items: choices, theme: { selected: { fg: 1 } } }, (root) =>
        Listbox.Content(root, frame.rect),
      ),
  })
  const agent = createAgent(app)
  const result = agent.act({ steps: [{ ref: "files", action: "select", args: ["b"] }] })
  assert.equal(result.ok, true)
  assert.equal(result.snapshot.components.find((item) => item.ref === "files")?.state.value, "b")
  assert.equal(app.cell(0, 1).fg, 1)
})

test("the default theme has a style for each state, and a theme merges by role", () => {
  assert.deepEqual(defaultTheme.disabled, { dim: true })
  assert.deepEqual(defaultTheme.hover, { underline: true })
  assert.deepEqual(defaultTheme.active, { bold: true })
  assert.deepEqual(defaultTheme.warning, { fg: 3, bold: true })
  assert.deepEqual(defaultTheme.info, { fg: 4 })
  assert.deepEqual(defaultTheme.selection, { bg: 8 })
  assert.deepEqual(defaultTheme.focusBorder, { fg: 6, bold: true })
  assert.equal(mergeThemes(defaultTheme, undefined), defaultTheme)
  const merged = mergeThemes(defaultTheme, { warning: { fg: 5 }, selection: { fg: 7 } })
  assert.equal(merged.warning.fg, 5)
  assert.equal(merged.warning.bold, true)
  assert.equal(merged.selection.fg, 7)
  assert.equal(merged.selection.bg, 8)
  assert.equal(merged.primary, defaultTheme.primary)
})
