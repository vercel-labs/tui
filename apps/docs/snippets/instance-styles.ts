import { type Frame, Listbox, runApp, split, text } from "tui"

const files = [
  { value: "src", label: "src" },
  { value: "tests", label: "tests" },
]

const view = (frame: Frame) => {
  const [body, footer] = split(frame.rect, "rows", [-1, 1])
  const [plain, warm] = split(body, "columns", [-1, -1], 1)
  Listbox.Root(
    frame,
    { id: "plain", items: files, defaultValue: "src", theme: { selected: { fg: 4 } } },
    (root) => Listbox.Content(root, plain),
  )
  Listbox.Root(
    frame,
    {
      id: "warm",
      items: files,
      defaultValue: "tests",
      theme: { selected: { fg: 1 }, highlight: { bg: 8 } },
      style: { italic: true },
    },
    (root) => Listbox.Content(root, warm),
  )
  text(frame, 0, footer.y, "Each list draws with its own roles", frame.theme.muted)
}

runApp({ view })
