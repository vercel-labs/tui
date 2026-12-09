import { createTreeCollection, runApp, text, treeFromPaths } from "tui"

let expanded: readonly string[] = ["src"]
const items = treeFromPaths(["src/app.ts", "src/ui/button.ts", "README.md"])
const tree = createTreeCollection({ items: () => items, expanded: () => expanded })

runApp({
  view: (frame) => {
    const rows = tree.rows()
    for (let index = 0; index < rows.length && index < frame.rect.rows; index++) {
      const row = rows[index]
      const mark = row.hasChildren ? (row.expanded ? "v" : ">") : " "
      text(
        frame,
        frame.rect.x + row.depth * 2,
        frame.rect.y + index,
        `${mark} ${row.label}`,
        row.disabled ? frame.theme.disabled : undefined,
      )
    }
  },
  keys: (key) => {
    if (key.name !== "right") {
      return false
    }
    const row = tree.rows().find((entry) => entry.hasChildren && !entry.expanded)
    if (!row) {
      return false
    }
    expanded = [...expanded, row.value]
    return true
  },
})
