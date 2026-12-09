import { createCollection, type CollectionEntry, runApp, text } from "tui"

const entries: CollectionEntry[] = [
  { value: "new", label: "New file" },
  { type: "separator" },
  {
    type: "group",
    label: "Edit",
    items: [
      { value: "rename", label: "Rename" },
      { value: "delete", label: "Delete", disabled: true },
    ],
  },
]

const menu = createCollection({ entries: () => entries })

runApp({
  view: (frame) => {
    const rows = menu.rows()
    for (let index = 0; index < rows.length && index < frame.rect.rows; index++) {
      const row = rows[index]
      const label =
        row.kind === "separator" ? "─".repeat(Math.max(0, frame.rect.columns)) : row.label
      text(
        frame,
        frame.rect.x,
        frame.rect.y + index,
        label,
        row.disabled ? frame.theme.disabled : undefined,
      )
    }
  },
})
