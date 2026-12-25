// What a keypress, a drag and a frame cost in the interactive components, and what they
// allocate. Run `pnpm bench:behaviors` for Node.js and the scriptc build, or
// `node --expose-gc benchmarks/behaviors.ts --alloc` for the allocation pass alone.

import {
  Button,
  CheckboxGroup,
  createTestApp,
  Dialog,
  type Frame,
  Input,
  Listbox,
  type ListboxItem,
  RadioGroup,
  Select,
  Slider,
  Switch,
  Table,
  type TableRow,
  Tabs,
  Textarea,
  type TextMark,
  Tree,
  type TreeItem,
} from "../packages/tui/src/index.ts"

const columns = 120
const rows = 40

const listboxItems: ListboxItem[] = Array.from({ length: 10000 }, (_, index) => ({
  value: `item-${index}`,
  label: `Item ${String(index).padStart(5, "0")}`,
}))

const tableColumns = [{ label: "Step" }, { label: "Status" }, { label: "Took" }]
const tableRows: TableRow[] = Array.from({ length: 10000 }, (_, index) => ({
  value: `row-${index}`,
  cells: [
    `row ${String(index).padStart(5, "0")}`,
    index % 3 ? "passed" : "failed",
    `${index % 997}ms`,
  ],
}))

function treeBranch(root: number) {
  const branch: TreeItem = {
    value: `root-${root}`,
    label: `Root ${String(root).padStart(3, "0")}`,
    children: Array.from({ length: 49 }, (_, child) => {
      const leaf: TreeItem = {
        value: `node-${root}-${child}`,
        label: `Node ${String(root).padStart(3, "0")} ${String(child).padStart(2, "0")}`,
      }
      return leaf
    }),
  }
  return branch
}

const treeItems: TreeItem[] = Array.from({ length: 100 }, (_, root) => treeBranch(root))

const selectItems: ListboxItem[] = Array.from({ length: 1000 }, (_, index) => ({
  value: `item-${index}`,
  label: `Item ${String(index).padStart(4, "0")}`,
}))

/** An SGR mouse report: a button's code, at a cell from 0. */
function mouse(code: number, x: number, y: number, end: string) {
  return `\x1b[<${code};${Math.max(0, x) + 1};${Math.max(0, y) + 1}${end}`
}

interface Case {
  label: string
  app: ReturnType<typeof createTestApp>
  /** The interaction to measure; a frame is drawn when it isn't given. */
  run?: (index: number) => void
  /** Runs before each measured interaction, outside the clock: closing or opening a part. */
  prepare?: (index: number) => void
  /** Interactions per sample. */
  ops?: number
  /** Interactions the allocation pass runs. */
  allocOps?: number
  /** Whether the allocation pass measures it: interactions that should allocate nothing. */
  alloc?: boolean
}

function listboxApp() {
  return createTestApp({
    columns,
    rows,
    view: (frame: Frame) =>
      Listbox.Root(frame, { id: "list", items: listboxItems }, (root) =>
        Listbox.Content(root, frame.rect),
      ),
  })
}

function tableApp(selectionMode: "single" | "multiple" = "single") {
  return createTestApp({
    columns,
    rows,
    view: (frame: Frame) =>
      Table.Root(
        frame,
        { id: "table", columns: tableColumns, rows: tableRows, selectionMode },
        (root) => Table.Content(root, frame.rect),
      ),
  })
}

function treeApp() {
  return createTestApp({
    columns,
    rows,
    view: (frame: Frame) =>
      Tree.Root(frame, { id: "tree", items: treeItems }, (root) => Tree.Content(root, frame.rect)),
  })
}

function sliderApp() {
  return createTestApp({
    columns,
    rows: 2,
    mouse: true,
    view: (frame: Frame) =>
      Slider.Root(frame, { id: "slider" }, (root) =>
        Slider.Content(root, { x: 0, y: 0, columns, rows: 1 }),
      ),
  })
}

function selectApp(defaultOpen: boolean) {
  let open = defaultOpen
  const app = createTestApp({
    columns,
    rows,
    view: (frame: Frame) =>
      Select.Root(
        frame,
        {
          id: "select",
          items: selectItems,
          open,
          onOpenChange: (next) => (open = next),
        },
        (root) => Select.Content(root, frame.rect),
      ),
  })
  return { app, isOpen: () => open }
}

function dialogApp() {
  let open = false
  const app = createTestApp({
    columns: 40,
    rows: 12,
    view: (frame: Frame) => {
      Input.Root(frame, { id: "outside", autoFocus: true }, (root) =>
        Input.Field(root, { x: 0, y: 0, columns: 30, rows: 1 }),
      )
      Dialog.Root(
        frame,
        { id: "dialog", open, title: "Confirm", onOpenChange: (next) => (open = next) },
        (root) =>
          Dialog.Content(root, { x: 4, y: 3, columns: 24, rows: 6 }, (content) =>
            Input.Root(frame, { id: "inside", autoFocus: true }, (input) =>
              Input.Field(input, { x: content.rect.x, y: content.rect.y, columns: 20, rows: 1 }),
            ),
          ),
      )
    },
    keys: (key, frame) => {
      if (key.name === "enter" && !open) {
        open = true
        frame.redraw()
        return true
      }
      return false
    },
  })
  return { app, isOpen: () => open }
}

function textareaApp() {
  return createTestApp({
    columns: 30,
    rows: 10,
    view: (frame: Frame) =>
      Textarea.Root(
        frame,
        {
          id: "note",
          defaultValue:
            "Keyboard navigation, focus between panes, lists, scrolling and dialogs all arrive as keys.",
        },
        (root) => Textarea.Field(root, { x: 0, y: 0, columns: 20, rows: 9 }),
      ),
  })
}

/** The ranges a prompt marks: its commands and mentions, over the text below. */
const promptMarks: TextMark[] = [
  { start: 4, end: 10, style: { fg: "#3291ff", bold: true } },
  { start: 14, end: 19, style: { fg: "#f5a623" } },
  { start: 25, end: 32, style: { fg: "#3291ff", underline: true } },
  { start: 37, end: 42, style: { fg: "#f5a623", bold: true } },
]

function textareaMarksApp() {
  return createTestApp({
    columns: 30,
    rows: 10,
    view: (frame: Frame) =>
      Textarea.Root(
        frame,
        {
          id: "prompt",
          defaultValue: "run /build on @main with @railly for /test of the rest of the long line",
          marks: promptMarks,
        },
        (root) => Textarea.Field(root, { x: 0, y: 0, columns: 20, rows: 9 }),
      ),
  })
}

const tabItems: ListboxItem[] = Array.from({ length: 2000 }, (_, index) => ({
  value: `tab-${index}`,
  label: `Tab ${String(index).padStart(4, "0")}`,
}))

function tabsApp() {
  return createTestApp({
    columns,
    rows: 1,
    view: (frame: Frame) =>
      Tabs.Root(frame, { id: "tabs", items: tabItems }, (root) => Tabs.List(root, frame.rect)),
  })
}

function buttonApp() {
  return createTestApp({
    columns,
    rows: 1,
    view: (frame: Frame) =>
      Button.Root(frame, { id: "button", label: "Save", onPress: () => {} }, (root) =>
        Button.Content(root, frame.rect),
      ),
  })
}

function switchApp() {
  return createTestApp({
    columns,
    rows: 1,
    view: (frame: Frame) =>
      Switch.Root(frame, { id: "switch", label: "Dark" }, (root) =>
        Switch.Content(root, frame.rect),
      ),
  })
}

const radioItems: ListboxItem[] = Array.from({ length: 2000 }, (_, index) => ({
  value: `radio-${index}`,
  label: `Radio ${String(index).padStart(4, "0")}`,
}))

function radioApp() {
  return createTestApp({
    columns,
    rows: 1,
    view: (frame: Frame) =>
      RadioGroup.Root(frame, { id: "radio", items: radioItems }, (root) =>
        RadioGroup.Content(root, frame.rect),
      ),
  })
}

const checkboxItems: ListboxItem[] = Array.from({ length: 2000 }, (_, index) => ({
  value: `check-${index}`,
  label: `Check ${String(index).padStart(4, "0")}`,
}))

function checkboxApp() {
  return createTestApp({
    columns,
    rows,
    view: (frame: Frame) =>
      CheckboxGroup.Root(frame, { id: "checks", items: checkboxItems }, (root) =>
        CheckboxGroup.Content(root, frame.rect),
      ),
  })
}

function frameOf(app: ReturnType<typeof createTestApp>) {
  return () => {
    app.frame.redraw()
    app.settle()
  }
}

function cases(): Case[] {
  const out: Case[] = []
  const listboxArrow = listboxApp()
  const listboxTypeahead = listboxApp()
  const listboxFrame = listboxApp()
  out.push(
    {
      label: "listbox 10k arrow",
      app: listboxArrow,
      run: () => listboxArrow.press("down"),
      ops: 500,
      alloc: true,
    },
    {
      label: "listbox 10k typeahead",
      app: listboxTypeahead,
      run: () => listboxTypeahead.type("i"),
      ops: 30,
    },
    { label: "listbox 10k frame", app: listboxFrame, ops: 300, alloc: true, allocOps: 5000 },
  )

  const tableArrow = tableApp()
  const tableTypeahead = tableApp()
  const tableRange = tableApp("multiple")
  const tableFrame = tableApp()
  out.push(
    {
      label: "table 10k arrow",
      app: tableArrow,
      run: () => tableArrow.press("down"),
      ops: 500,
      alloc: true,
    },
    {
      label: "table 10k typeahead",
      app: tableTypeahead,
      run: () => tableTypeahead.type("r"),
      ops: 30,
    },
    {
      label: "table 10k shift-range",
      app: tableRange,
      run: () => tableRange.press("shift+down"),
      ops: 250,
      alloc: true,
    },
    { label: "table 10k frame", app: tableFrame, ops: 300, alloc: true },
  )

  const treeCycle = treeApp()
  const treeArrow = treeApp()
  const treeFrame = treeApp()
  out.push(
    {
      label: "tree 5k expand+collapse",
      app: treeCycle,
      run: () => {
        treeCycle.press("right")
        treeCycle.press("left")
      },
      ops: 300,
    },
    {
      label: "tree 5k arrow",
      app: treeArrow,
      run: () => treeArrow.press("down"),
      ops: 500,
      alloc: true,
    },
    { label: "tree 5k frame", app: treeFrame, ops: 300, alloc: true },
  )

  const tabsArrow = tabsApp()
  const tabsFrame = tabsApp()
  out.push(
    {
      label: "tabs 2k arrow",
      app: tabsArrow,
      run: () => tabsArrow.press("right"),
      ops: 500,
      alloc: true,
    },
    { label: "tabs 2k frame", app: tabsFrame, ops: 300, alloc: true },
  )

  const button = buttonApp()
  const buttonFrame = buttonApp()
  out.push(
    {
      label: "button press",
      app: button,
      run: () => button.press("enter"),
      ops: 1000,
      alloc: true,
    },
    { label: "button frame", app: buttonFrame, ops: 500, alloc: true },
  )

  const switchControl = switchApp()
  const switchFrame = switchApp()
  out.push(
    {
      label: "switch toggle",
      app: switchControl,
      run: () => switchControl.press("space"),
      ops: 1000,
      alloc: true,
    },
    { label: "switch frame", app: switchFrame, ops: 500, alloc: true },
  )

  const radioArrow = radioApp()
  const radioFrame = radioApp()
  out.push(
    {
      label: "radio 2k arrow",
      app: radioArrow,
      run: () => radioArrow.press("down"),
      ops: 500,
      alloc: true,
    },
    { label: "radio 2k frame", app: radioFrame, ops: 300, alloc: true },
  )

  const checkboxArrow = checkboxApp()
  const checkboxFrame = checkboxApp()
  out.push(
    {
      label: "checkbox 2k arrow",
      app: checkboxArrow,
      run: () => checkboxArrow.press("down"),
      ops: 500,
      alloc: true,
    },
    { label: "checkbox 2k frame", app: checkboxFrame, ops: 300, alloc: true },
  )

  const slider = sliderApp()
  const sliderStep = sliderApp()
  slider.input(mouse(0, 1, 0, "M"))
  out.push(
    {
      label: "slider drag",
      app: slider,
      run: (index) => slider.input(mouse(32, 1 + (index % 36), 0, "M")),
      ops: 1000,
      alloc: true,
      allocOps: 100000,
    },
    {
      label: "slider step",
      app: sliderStep,
      run: (index) => sliderStep.press(index % 2 ? "right" : "left"),
      ops: 1000,
      alloc: true,
    },
    { label: "slider frame", app: sliderApp(), ops: 500, alloc: true },
  )

  const selectOpen = selectApp(false)
  const selectTypeahead = selectApp(true)
  const selectArrow = selectApp(true)
  const selectFrame = selectApp(true)
  out.push(
    {
      label: "select arrow",
      app: selectArrow.app,
      run: () => selectArrow.app.press("down"),
      ops: 500,
      alloc: true,
    },
    {
      label: "select open",
      app: selectOpen.app,
      prepare: () => {
        if (selectOpen.isOpen()) {
          selectOpen.app.press("escape")
        }
      },
      run: () => selectOpen.app.press("enter"),
      ops: 300,
    },
    {
      label: "select typeahead",
      app: selectTypeahead.app,
      run: () => selectTypeahead.app.type("i"),
      ops: 100,
    },
    { label: "select open frame", app: selectFrame.app, ops: 200 },
  )

  const dialogOpen = dialogApp()
  const dialogClose = dialogApp()
  const dialogFrame = dialogApp()
  dialogFrame.app.press("enter")
  out.push(
    {
      label: "dialog open",
      app: dialogOpen.app,
      prepare: () => {
        if (dialogOpen.isOpen()) {
          dialogOpen.app.press("escape")
        }
      },
      run: () => dialogOpen.app.press("enter"),
      ops: 500,
    },
    {
      label: "dialog close (focus restore)",
      app: dialogClose.app,
      prepare: () => {
        if (!dialogClose.isOpen()) {
          dialogClose.app.press("enter")
        }
      },
      run: () => dialogClose.app.press("escape"),
      ops: 500,
    },
    { label: "dialog frame", app: dialogFrame.app, ops: 500 },
  )

  const textarea = textareaApp()
  const textareaFrame = textareaApp()
  out.push(
    { label: "textarea wrapped edit", app: textarea, run: () => textarea.type("x"), ops: 500 },
    { label: "textarea frame", app: textareaFrame, ops: 500 },
  )

  const marked = textareaMarksApp()
  const markedFrame = textareaMarksApp()
  out.push(
    {
      label: "textarea marks cursor",
      app: marked,
      run: (index) => marked.press(index % 2 ? "right" : "left"),
      ops: 500,
      alloc: true,
    },
    { label: "textarea marks frame", app: markedFrame, ops: 500, alloc: true },
  )
  return out
}

function median(values: number[]) {
  const sorted = values.toSorted((left, right) => left - right)
  return sorted[Math.floor(sorted.length / 2)] ?? 0
}

function label(text: string) {
  return text.padEnd(32)
}

/** A short digest of a screen, so Node.js and the scriptc build can be compared. */
function digest(lines: string[]) {
  const text = lines.join("\n")
  let hash = 2166136261
  for (let index = 0; index < text.length; index++) {
    hash ^= text.charCodeAt(index)
    hash = Math.imul(hash, 16777619)
  }
  return (hash >>> 0).toString(16).padStart(8, "0")
}

/** Draws each case's first screen: Node.js and the native build must print the same digests. */
function screens(items: Case[]) {
  console.log("## screen digests")
  console.log("")
  for (const item of items) {
    item.app.settle()
    console.log(`${label(item.label)} ${digest(item.app.screen())}`)
  }
  console.log("")
}

function throughput(items: Case[]) {
  const runtime = process.argv.includes("--native") ? "scriptc native" : "Node.js"
  console.log(`## ${runtime}: median µs per keypress, drag or frame`)
  console.log("")
  for (const item of items) {
    const ops = item.ops ?? 500
    const run = item.run
    const frame = frameOf(item.app)
    for (let index = 0; index < 200; index++) {
      item.prepare?.(index)
      if (run) {
        run(index)
      } else {
        frame()
      }
    }
    const samples: number[] = []
    for (let sample = 0; sample < 5; sample++) {
      const times: number[] = []
      for (let index = 0; index < ops; index++) {
        item.prepare?.(index)
        const started = performance.now()
        if (run) {
          run(index)
        } else {
          frame()
        }
        times.push((performance.now() - started) * 1000)
      }
      samples.push(median(times))
    }
    console.log(`${label(item.label)} ${median(samples).toFixed(1).padStart(8)} µs`)
  }
  console.log("")
}

// The gc hook is a Node.js flag's global, not part of the typed program.
function allocation(items: Case[]) {
  const collect = (globalThis as { gc?: () => void }).gc
  if (!collect) {
    console.log(
      "allocation pass needs --expose-gc: node --expose-gc benchmarks/behaviors.ts --alloc",
    )
    return
  }
  console.log("## Node.js: bytes still allocated per op, after gc")
  console.log("")
  for (const item of items) {
    if (item.alloc !== true) {
      continue
    }
    const ops = item.allocOps ?? 20000
    const run = item.run
    const frame = frameOf(item.app)
    for (let index = 0; index < 2000; index++) {
      item.prepare?.(index)
      if (run) {
        run(index)
      } else {
        frame()
      }
    }
    collect()
    const before = process.memoryUsage().heapUsed
    for (let index = 0; index < ops; index++) {
      item.prepare?.(index)
      if (run) {
        run(index)
      } else {
        frame()
      }
    }
    collect()
    const after = process.memoryUsage().heapUsed
    const bytes = Math.max(0, after - before) / ops
    console.log(`${label(item.label)} ${bytes.toFixed(1).padStart(8)} B  ${ops} ops`)
  }
  console.log("")
}

const all = cases()
if (process.argv.includes("--alloc")) {
  allocation(all)
} else {
  screens(all)
  throughput(all)
}
