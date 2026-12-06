import { type Frame, Listbox, runApp, split, text } from "tui"

const files = [
  { value: "readme", label: "README.md" },
  { value: "license", label: "LICENSE" },
  { value: "package", label: "package.json" },
  { value: "source", label: "src/index.ts" },
]
let selected: readonly string[] = []

function view(frame: Frame) {
  const [list, footer] = split(frame.rect, "rows", [-1, 1])
  Listbox.Root(
    frame,
    {
      id: "files",
      label: "Files",
      items: files,
      selectionMode: "multiple",
      selectedValues: selected,
      onSelectedValuesChange: (values) => {
        selected = values
      },
    },
    (root) => Listbox.Content(root, list),
  )
  text(
    frame,
    0,
    footer.y,
    selected.length ? `${selected.length} selected` : "Space toggles, Shift+Down extends",
    frame.theme.muted,
  )
}

runApp({ view })
