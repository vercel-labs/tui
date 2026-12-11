import { createCollection, createList, createSelection, createTypeahead, runApp, text } from "tui"

const entries = [
  { value: "inbox", label: "Inbox" },
  { value: "drafts", label: "Drafts" },
  { value: "sent", label: "Sent", disabled: true },
  { value: "trash", label: "Trash" },
]
let highlighted = ""
let selected: readonly string[] = []
const collection = createCollection({ entries: () => entries })
const list = createList({
  collection,
  highlighted: {
    get: () => highlighted,
    set: (value) => {
      highlighted = value
      return true
    },
  },
  selected: () => selected,
  setSelected: (values) => {
    selected = values
    return true
  },
  selection: createSelection,
  typeahead: createTypeahead,
  loop: () => true,
})

runApp({
  view: (frame) => {
    const rows = collection.rows()
    const current = list.current()
    const top = list.settle(frame.rect.rows)
    for (let index = 0; index < frame.rect.rows && top + index < rows.length; index++) {
      const row = rows[top + index]
      const mark = row.value === current ? ">" : selected.includes(row.value) ? "*" : " "
      text(
        frame,
        frame.rect.x,
        frame.rect.y + index,
        `${mark} ${row.label}`,
        row.disabled ? frame.theme.disabled : undefined,
      )
    }
  },
  keys: (key, frame) => list.keys(key) || list.wheel(key, frame.rect.rows, 1),
})
