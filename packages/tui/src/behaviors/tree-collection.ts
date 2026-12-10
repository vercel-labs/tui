/** @experimental */
interface TreeItem {
  /** The node's value. A node's value is unique in the tree. */
  value: string
  /** What's drawn, and what typeahead matches; the value when empty. */
  label: string
  /** The nodes under this one, drawn when it's expanded. */
  children?: readonly TreeItem[]
  /** Whether the keys and the pointer skip it. */
  disabled?: boolean
}

/** @experimental */
interface TreeRow {
  /** The node's value. */
  value: string
  /** What's drawn. */
  label: string
  /** How many parents it has: 0 for a root node. */
  depth: number
  /** Its parent's value, or "" for a root node. */
  parent: string
  /** Whether it has children. */
  hasChildren: boolean
  /** Whether its children are drawn. */
  expanded: boolean
  /** Whether the node is disabled. */
  disabled: boolean
}

const NO_ITEMS: readonly TreeItem[] = []
const NO_VALUES: readonly string[] = []

/**
 * The visible rows of a tree, in drawing order: each root, then the children of the nodes in
 * `expanded`, depth first. A node that contains itself is drawn once.
 * @experimental
 */
function flattenTree(items: readonly TreeItem[], expanded: readonly string[]): TreeRow[] {
  const rows: TreeRow[] = []
  flattenInto(items, expanded, rows)
  return rows
}

// The open branches from the root down, each with its children and the next one to read: a loop
// rather than a call per level, so a tree deeper than the call stack still flattens. The stacks
// belong to the call, so a getter that throws or flattens another tree can't leave them dirty, and
// the current level lives in locals.
function flattenInto(items: readonly TreeItem[], expanded: readonly string[], rows: TreeRow[]) {
  const open = new Set(expanded)
  const walkLists: (readonly TreeItem[])[] = []
  const walkNext: number[] = []
  const walkPath: TreeItem[] = []
  const walkAncestors = new Set<TreeItem>()
  let list = items
  let index = 0
  let depth = 0
  let parent = ""
  while (true) {
    if (index >= list.length) {
      const closed = walkPath.pop()
      if (closed === undefined) {
        break
      }
      walkAncestors.delete(closed)
      list = walkLists.pop() ?? NO_ITEMS
      index = walkNext.pop() ?? 0
      depth--
      parent = walkPath[depth - 1]?.value ?? ""
      continue
    }
    const item = list[index++]
    if (!item || walkAncestors.has(item)) {
      continue
    }
    const children = item.children ?? NO_ITEMS
    const hasChildren = children.length > 0
    const isOpen = hasChildren && open.has(item.value)
    rows.push({
      value: item.value,
      label: item.label || item.value,
      depth,
      parent,
      hasChildren,
      expanded: isOpen,
      disabled: item.disabled === true,
    })
    if (isOpen) {
      walkAncestors.add(item)
      walkPath.push(item)
      walkLists.push(list)
      walkNext.push(index)
      list = children
      index = 0
      depth++
      parent = item.value
    }
  }
}

/** Builds nested items from slash-separated paths, folders first at every level. */
function treeFromPaths(paths: readonly string[]): TreeItem[] {
  type Entry = { value: string; name: string; children: Map<string, Entry>; folder: boolean }
  const roots = new Map<string, Entry>()
  for (let index = 0; index < paths.length; index++) {
    const path = paths[index] ?? ""
    if (path === "" || path === "/") {
      continue
    }
    const parts = path.split("/").filter((part) => part !== "")
    const folderPath = path.endsWith("/")
    let level = roots
    let value = ""
    for (let part = 0; part < parts.length; part++) {
      const name = parts[part] ?? ""
      value = value === "" ? name : `${value}/${name}`
      const last = part === parts.length - 1
      let entry = level.get(value)
      if (!entry) {
        entry = { value, name, children: new Map(), folder: false }
        level.set(value, entry)
      }
      if (last) {
        entry.folder = folderPath
      }
      level = entry.children
    }
  }
  const built = new Map<Entry, TreeItem>()
  function build(level: Map<string, Entry>): TreeItem[] {
    const folders: Entry[] = []
    const files: Entry[] = []
    for (const entry of level.values()) {
      if (entry.folder || entry.children.size > 0) {
        folders.push(entry)
      } else {
        files.push(entry)
      }
    }
    const order = (left: Entry, right: Entry) => left.name.localeCompare(right.name)
    folders.sort(order)
    files.sort(order)
    const result: TreeItem[] = []
    for (const entry of folders.concat(files)) {
      const item = built.get(entry)
      if (item) {
        result.push(item)
      }
    }
    return result
  }
  // Every entry before its children, so building from the end has each entry's children built
  // before it: a loop rather than a call per level, so a path deeper than the call stack builds.
  const entries: Entry[] = []
  const pending: Entry[] = []
  for (const entry of roots.values()) {
    pending.push(entry)
  }
  while (pending.length > 0) {
    const entry = pending.pop()
    if (entry) {
      entries.push(entry)
      for (const child of entry.children.values()) {
        pending.push(child)
      }
    }
  }
  for (let index = entries.length - 1; index >= 0; index--) {
    const entry = entries[index]
    if (!entry) {
      continue
    }
    const children = build(entry.children)
    const item: TreeItem = {
      value: entry.value,
      label: entry.children.size > 0 || entry.folder ? `${entry.name}/` : entry.name,
    }
    if (children.length) {
      item.children = children
    }
    built.set(entry, item)
  }
  return build(roots)
}

/** @experimental */
interface TreeCollectionOptions {
  /** The root nodes. */
  items: () => readonly TreeItem[]
  /** The expanded nodes' values. */
  expanded: () => readonly string[]
  /**
   * A counter that changes when `items()` is changed in place. A frame's generation is enough
   * to refresh once a frame. Without it, a new `items()` array is what refreshes the indexes.
   */
  generation?: () => number
}

/**
 * Reads a tree once: its visible rows, the nodes anywhere in it, parents, children, ancestors,
 * branches and disabled flags. Rows and indexes are kept until the items, expansion, or
 * generation changes, so a keypress reads them without walking the tree again.
 * @experimental
 */
function createTreeCollection(options: TreeCollectionOptions) {
  const rows: TreeRow[] = []
  const values: string[] = []
  const rowIndexByValue = new Map<string, number>()
  const nodeByValue = new Map<string, TreeItem>()
  const parentByValue = new Map<string, string>()
  const childrenByValue = new Map<string, readonly string[]>()
  let cachedItems: readonly TreeItem[] | null = null
  let cachedExpanded: readonly string[] | null = null
  let cachedGeneration = -1
  let cached = false

  function sync() {
    const items = options.items()
    const expanded = options.expanded()
    const generation = options.generation?.() ?? -1
    if (
      cached &&
      items === cachedItems &&
      expanded === cachedExpanded &&
      generation === cachedGeneration
    ) {
      return
    }
    cached = true
    cachedItems = items
    cachedExpanded = expanded
    cachedGeneration = generation
    rows.length = 0
    values.length = 0
    rowIndexByValue.clear()
    nodeByValue.clear()
    parentByValue.clear()
    childrenByValue.clear()
    // Every node, visible or not, so a lookup and a parent chain reach inside folded branches.
    const stack: { item: TreeItem; parent: string }[] = []
    for (let index = items.length - 1; index >= 0; index--) {
      const item = items[index]
      if (item) {
        stack.push({ item, parent: "" })
      }
    }
    const seen = new Set<TreeItem>()
    while (stack.length) {
      const entry = stack.pop()
      if (!entry || seen.has(entry.item)) {
        continue
      }
      seen.add(entry.item)
      nodeByValue.set(entry.item.value, entry.item)
      parentByValue.set(entry.item.value, entry.parent)
      const children = entry.item.children ?? NO_ITEMS
      const childValues: string[] = []
      for (let index = 0; index < children.length; index++) {
        const child = children[index]
        if (child) {
          childValues.push(child.value)
        }
      }
      childrenByValue.set(entry.item.value, childValues)
      for (let index = children.length - 1; index >= 0; index--) {
        const child = children[index]
        if (child) {
          stack.push({ item: child, parent: entry.item.value })
        }
      }
    }
    flattenInto(items, expanded, rows)
    for (let index = 0; index < rows.length; index++) {
      const visible = rows[index]
      if (visible) {
        rowIndexByValue.set(visible.value, index)
        values.push(visible.value)
      }
    }
  }

  function row(value: string) {
    sync()
    const index = rowIndexByValue.get(value)
    return index === undefined ? undefined : rows[index]
  }
  function node(value: string) {
    sync()
    return nodeByValue.get(value)
  }
  function parentOf(value: string) {
    sync()
    return parentByValue.get(value) ?? ""
  }
  function childrenOf(value: string) {
    sync()
    return childrenByValue.get(value) ?? NO_VALUES
  }
  function ancestorsOf(value: string) {
    sync()
    const found: string[] = []
    let parent = parentByValue.get(value) ?? ""
    while (parent !== "" && found.length < nodeByValue.size) {
      found.push(parent)
      parent = parentByValue.get(parent) ?? ""
    }
    found.reverse()
    return found
  }
  function descendantsOf(value: string) {
    sync()
    const found: string[] = []
    // Each value to read next, with how many more levels its children may go: a loop with the
    // call stack's depth in its own arrays, and the guard keeps a cycle of values finite.
    const pending: string[] = []
    const guards: number[] = []
    function expand(key: string, guard: number) {
      const children = childrenByValue.get(key)
      if (!children || guard <= 0) {
        return
      }
      for (let index = children.length - 1; index >= 0; index--) {
        const child = children[index]
        if (child !== undefined) {
          pending.push(child)
          guards.push(guard - 1)
        }
      }
    }
    expand(value, nodeByValue.size)
    while (pending.length > 0) {
      const child = pending.pop() ?? ""
      const guard = guards.pop() ?? 0
      found.push(child)
      expand(child, guard)
    }
    return found
  }
  function visibleAbove(value: string) {
    sync()
    let parent = parentByValue.get(value) ?? ""
    for (let steps = 0; parent !== "" && steps <= nodeByValue.size; steps++) {
      if (rowIndexByValue.has(parent)) {
        return parent
      }
      parent = parentByValue.get(parent) ?? ""
    }
    return ""
  }
  function branchValues(parent?: string) {
    sync()
    if (parent === undefined) {
      const found: string[] = []
      for (const entry of nodeByValue.values()) {
        if ((entry.children?.length ?? 0) > 0) {
          found.push(entry.value)
        }
      }
      return found
    }
    const siblings = parent === "" ? options.items() : (node(parent)?.children ?? NO_ITEMS)
    const found: string[] = []
    for (let index = 0; index < siblings.length; index++) {
      const item = siblings[index]
      if (item && (item.children?.length ?? 0) > 0) {
        found.push(item.value)
      }
    }
    return found
  }
  function subtreeBranches(value: string) {
    sync()
    const found: string[] = []
    const root = nodeByValue.get(value)
    if (!root) {
      return found
    }
    const pending: TreeItem[] = [root]
    const seen = new Set<TreeItem>()
    while (pending.length) {
      const item = pending.pop()
      if (!item || seen.has(item)) {
        continue
      }
      seen.add(item)
      const children = item.children ?? NO_ITEMS
      if (children.length > 0) {
        found.push(item.value)
        for (let index = 0; index < children.length; index++) {
          const child = children[index]
          if (child) {
            pending.push(child)
          }
        }
      }
    }
    return found
  }
  return {
    /** Visible rows in draw order. */
    rows() {
      sync()
      return rows as readonly TreeRow[]
    },
    /** Visible values in draw order. */
    values() {
      sync()
      return values as readonly string[]
    },
    /** A visible row, or undefined. */
    row,
    /** A visible value's index, or -1. */
    indexOf(value: string) {
      sync()
      return rowIndexByValue.get(value) ?? -1
    },
    /** A node anywhere in the tree, visible or not. */
    node,
    /** A node's parent, or "". */
    parentOf,
    /** A node's children's values, visible or not. */
    childrenOf,
    /** A node's ancestors, root first. */
    ancestorsOf,
    /** Every value under a node, depth first. */
    descendantsOf,
    /** Whether a node is disabled. */
    isDisabled(value: string) {
      return node(value)?.disabled === true
    },
    /** The nearest visible ancestor of a value inside a folded branch, or "". */
    visibleAbove,
    /** Every branch, or the branches among a parent's children. */
    branchValues,
    /** Every branch at or under a node. */
    subtreeBranches,
  }
}

export {
  createTreeCollection,
  flattenTree,
  treeFromPaths,
  type TreeCollectionOptions,
  type TreeItem,
  type TreeRow,
}
