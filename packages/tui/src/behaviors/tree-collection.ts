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

// Depth first with its own stack, so depth doesn't spend the call stack. With `rows` it builds
// the visible rows; otherwise it collects values up to `limit` levels below `items`.
function walkTree(
  items: readonly TreeItem[],
  open: Set<string> | null,
  rows: TreeRow[] | null,
  found: string[] | null,
  limit: number,
) {
  const lists: (readonly TreeItem[])[] = [items]
  const next: number[] = [0]
  const owners: (TreeItem | undefined)[] = [undefined]
  const ancestors = new Set<TreeItem>()
  while (lists.length > 0) {
    const at = lists.length - 1
    const list = lists[at]
    const index = next[at]
    if (index >= list.length) {
      const owner = owners[at]
      if (owner) {
        ancestors.delete(owner)
      }
      lists.pop()
      next.pop()
      owners.pop()
      continue
    }
    next[at] = index + 1
    const item = list[index]
    if (!item || ancestors.has(item)) {
      continue
    }
    const children = item.children ?? NO_ITEMS
    let descend = false
    if (rows) {
      const hasChildren = children.length > 0
      const isOpen = hasChildren && open !== null && open.has(item.value)
      rows.push({
        value: item.value,
        label: item.label || item.value,
        depth: at,
        parent: owners[at]?.value ?? "",
        hasChildren,
        expanded: isOpen,
        disabled: item.disabled === true,
      })
      descend = isOpen
    } else if (found && at < limit) {
      found.push(item.value)
      descend = true
    }
    if (descend && children.length > 0) {
      ancestors.add(item)
      lists.push(children)
      next.push(0)
      owners.push(item)
    }
  }
}

/**
 * The visible rows of a tree, in drawing order: each root, then the children of the nodes in
 * `expanded`, depth first. A node that contains itself is drawn once.
 * @experimental
 */
function flattenTree(items: readonly TreeItem[], expanded: readonly string[]): TreeRow[] {
  const rows: TreeRow[] = []
  walkTree(items, new Set(expanded), rows, null, 0)
  return rows
}

/** Builds nested items from slash-separated paths, folders first at every level. */
function treeFromPaths(paths: readonly string[]): TreeItem[] {
  type Entry = {
    value: string
    name: string
    children: Map<string, Entry>
    folder: boolean
    item?: TreeItem
    owner?: Entry
  }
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
  // Levels are pushed in reverse so they pop in order; children append to their built parent.
  function sortLevel(level: Map<string, Entry>): Entry[] {
    const byName = (left: Entry, right: Entry) =>
      Number(right.folder || right.children.size > 0) -
        Number(left.folder || left.children.size > 0) || left.name.localeCompare(right.name)
    return [...level.values()].toSorted(byName)
  }
  const top: TreeItem = { value: "", label: "", children: [] }
  const stack = sortLevel(roots).toReversed()
  while (stack.length > 0) {
    const entry = stack.pop() as Entry
    const item: TreeItem = {
      value: entry.value,
      label: entry.children.size > 0 || entry.folder ? `${entry.name}/` : entry.name,
    }
    if (entry.children.size > 0) {
      item.children = []
    }
    entry.item = item
    ;((entry.owner?.item ?? top).children as TreeItem[]).push(item)
    const children = sortLevel(entry.children)
    for (let index = children.length - 1; index >= 0; index--) {
      const child = children[index]
      if (child) {
        child.owner = entry
        stack.push(child)
      }
    }
  }
  return top.children as TreeItem[]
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
    const walked = flattenTree(items, expanded)
    for (let index = 0; index < walked.length; index++) {
      const walkedRow = walked[index]
      if (!walkedRow) {
        continue
      }
      rowIndexByValue.set(walkedRow.value, index)
      values.push(walkedRow.value)
      rows.push(walkedRow)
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
    const root = nodeByValue.get(value)
    // The depth guard ends a cycle of values.
    if (root?.children) {
      walkTree(root.children, null, null, found, nodeByValue.size)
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
      if ((item.children?.length ?? 0) > 0) {
        found.push(item.value)
        const children = item.children ?? NO_ITEMS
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
