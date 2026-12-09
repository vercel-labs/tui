/**
 * An item in a collection: the value its owner stores, the label drawn and matched by typeahead,
 * and whether the keys and the pointer skip it.
 * @experimental
 */
interface CollectionItem {
  /** What the owner stores for the item. */
  value: string
  /** What's drawn, and what typeahead matches; the value when empty. */
  label: string
  /** Whether navigation, typeahead, and clicks skip the item. */
  disabled?: boolean
  /** Extra words a search may match, beyond the label. */
  keywords?: readonly string[]
}

/**
 * A run of items under a heading.
 * @experimental
 */
interface CollectionGroup<Item extends CollectionItem = CollectionItem> {
  type: "group"
  /** The heading drawn above the group's items; none when empty. */
  label?: string
  /** The group's items, in order. */
  items: readonly Item[]
}

/**
 * A line between items or groups.
 * @experimental
 */
interface CollectionSeparator {
  type: "separator"
}

/**
 * What a collection holds: items, groups of items, and separators, in draw order.
 * @experimental
 */
type CollectionEntry<Item extends CollectionItem = CollectionItem> =
  | Item
  | CollectionGroup<Item>
  | CollectionSeparator

/**
 * One drawable row of a collection: an item, a group heading, or a separator.
 * @experimental
 */
interface CollectionRow<Item extends CollectionItem = CollectionItem> {
  /** What the row is. */
  kind: "item" | "group" | "separator"
  /** The item's value; empty for a group heading or a separator. */
  value: string
  /** The item's or group's label; empty for a separator. */
  label: string
  /** Whether the item is disabled; false for a group heading or a separator. */
  disabled: boolean
  /** The item's index among items, or -1 for a group heading or a separator. */
  itemIndex: number
  /** The source item when the row is an item, else null. */
  item: Item | null
}

/**
 * Reads items, groups, and separators as drawable rows, with the values, labels, and disabled
 * items indexed once. Values are held in reused arrays, so a keypress or a frame that reads
 * them again allocates nothing.
 * @experimental
 */
function createCollection<Item extends CollectionItem = CollectionItem>(options: {
  /** The items, groups, and separators to read, in draw order. */
  entries: () => readonly CollectionEntry<Item>[]
  /**
   * A counter that changes when `entries()` is changed in place. A frame's generation is enough
   * to refresh once a frame. Without it, a new `entries()` array is what refreshes the indexes.
   */
  generation?: () => number
}) {
  const rows: CollectionRow<Item>[] = []
  const values: string[] = []
  const items: Item[] = []
  const itemIndexByValue = new Map<string, number>()
  const rowIndexByValue = new Map<string, number>()
  let rowCount = 0
  let itemCount = 0
  let firstEnabled = ""
  let enabledFound = false
  let cachedEntries: readonly CollectionEntry<Item>[] | null = null
  let cachedGeneration = -1
  let synced = false

  function rowAt(index: number) {
    const row = rows[index]
    if (row !== undefined) {
      return row
    }
    const fresh: CollectionRow<Item> = {
      kind: "item",
      value: "",
      label: "",
      disabled: false,
      itemIndex: -1,
      item: null,
    }
    rows.push(fresh)
    return fresh
  }

  function writeRow(
    kind: CollectionRow<Item>["kind"],
    value: string,
    label: string,
    disabled: boolean,
    itemIndex: number,
    item: Item | null,
  ) {
    const at = rowCount
    const row = rowAt(at)
    if ((kind !== "item" || row.value !== value) && rowIndexByValue.get(row.value) === at) {
      rowIndexByValue.delete(row.value)
    }
    row.kind = kind
    row.value = value
    row.label = label
    row.disabled = disabled
    row.itemIndex = itemIndex
    row.item = item
    rowCount++
    return at
  }

  function writeItem(item: Item) {
    const at = itemCount
    const disabled = item.disabled === true
    const previous = values[at]
    if (
      previous !== undefined &&
      previous !== item.value &&
      itemIndexByValue.get(previous) === at
    ) {
      itemIndexByValue.delete(previous)
    }
    values[at] = item.value
    items[at] = item
    itemCount++
    const rowIndex = writeRow("item", item.value, item.label || item.value, disabled, at, item)
    // A map entry that a later refresh moves is corrected then; lookups check the value at the
    // index, so an entry for a value that left is never returned.
    if (itemIndexByValue.get(item.value) !== at) {
      itemIndexByValue.set(item.value, at)
    }
    if (rowIndexByValue.get(item.value) !== rowIndex) {
      rowIndexByValue.set(item.value, rowIndex)
    }
    if (!disabled && !enabledFound) {
      firstEnabled = item.value
      enabledFound = true
    }
  }

  /** Whether a row of the cached rows still describes this item. */
  function sameItem(item: Item, rowIndex: number, itemIndex: number) {
    const row = rows[rowIndex]
    if (row === undefined || row.kind !== "item") {
      return false
    }
    return (
      row.value === item.value &&
      row.label === (item.label || item.value) &&
      row.disabled === (item.disabled === true) &&
      row.itemIndex === itemIndex &&
      row.item === item &&
      values[itemIndex] === item.value &&
      items[itemIndex] === item
    )
  }

  /** Whether the cached rows still describe these entries, so a new frame can keep them. */
  function sameEntries(entries: readonly CollectionEntry<Item>[]) {
    let rowIndex = 0
    let itemIndex = 0
    for (let index = 0; index < entries.length; index++) {
      const entry = entries[index]
      const row = rows[rowIndex]
      if ("type" in entry && entry.type === "group") {
        if (row === undefined || row.kind !== "group" || row.label !== (entry.label ?? "")) {
          return false
        }
        rowIndex++
        for (let child = 0; child < entry.items.length; child++) {
          if (!sameItem(entry.items[child], rowIndex, itemIndex)) {
            return false
          }
          rowIndex++
          itemIndex++
        }
      } else if ("type" in entry && entry.type === "separator") {
        if (row === undefined || row.kind !== "separator") {
          return false
        }
        rowIndex++
      } else {
        if (!sameItem(entry, rowIndex, itemIndex)) {
          return false
        }
        rowIndex++
        itemIndex++
      }
    }
    return rowIndex === rowCount && itemIndex === itemCount
  }

  /** Rebuilds the rows and indexes when the entries or their generation changed. */
  function sync() {
    const entries = options.entries()
    const generation = options.generation ? options.generation() : -1
    if (synced && entries === cachedEntries && generation === cachedGeneration) {
      return
    }
    if (synced && sameEntries(entries)) {
      // The content is the same, though the generation moved: keep the rows and the indexes.
      cachedEntries = entries
      cachedGeneration = generation
      return
    }
    cachedEntries = entries
    cachedGeneration = generation
    synced = true
    const previousRowCount = rowCount
    const previousItemCount = itemCount
    rowCount = 0
    itemCount = 0
    enabledFound = false
    firstEnabled = ""
    for (let index = 0; index < entries.length; index++) {
      const entry = entries[index]
      if ("type" in entry && entry.type === "group") {
        writeRow("group", "", entry.label ?? "", false, -1, null)
        for (let child = 0; child < entry.items.length; child++) {
          writeItem(entry.items[child])
        }
      } else if ("type" in entry && entry.type === "separator") {
        writeRow("separator", "", "", false, -1, null)
      } else {
        writeItem(entry)
      }
    }
    // A refresh can replace every value, so drop entries whose value is no longer drawn. The
    // maps stay at most one entry per item instead of one per value ever seen.
    for (let at = itemCount; at < previousItemCount; at++) {
      const previous = values[at]
      if (previous !== undefined && itemIndexByValue.get(previous) === at) {
        itemIndexByValue.delete(previous)
      }
    }
    for (let at = rowCount; at < previousRowCount; at++) {
      const row = rows[at]
      if (row !== undefined && row.kind === "item" && rowIndexByValue.get(row.value) === at) {
        rowIndexByValue.delete(row.value)
      }
    }
    // Truncate from the end rather than by assigning `length`: the assignment form makes this
    // module cost startup CPU in every app before a collection is ever used.
    while (rows.length > rowCount) {
      rows.pop()
    }
    while (values.length > itemCount) {
      values.pop()
    }
    while (items.length > itemCount) {
      items.pop()
    }
  }

  function indexOf(value: string) {
    sync()
    const index = itemIndexByValue.get(value)
    if (index === undefined || index < 0 || index >= itemCount) {
      return -1
    }
    return values[index] === value ? index : -1
  }

  return {
    /** Every drawable row, including group headings and separators, in draw order. */
    rows() {
      sync()
      return rows as readonly CollectionRow<Item>[]
    },
    /** How many items there are, without group headings or separators. */
    count() {
      sync()
      return itemCount
    },
    /** The item values in order, in an array reused until the entries change. */
    values() {
      sync()
      return values as readonly string[]
    },
    /** The item at an item index, or undefined. */
    itemAt(index: number) {
      sync()
      return items[index]
    },
    /** An item's index among items, or -1. */
    indexOf,
    /** Whether an item is in the collection. */
    has(value: string) {
      return indexOf(value) >= 0
    },
    /** An item's label; the value when it has none, or when it is not in the collection. */
    labelOf(value: string) {
      const index = indexOf(value)
      if (index < 0) {
        return value
      }
      const item = items[index]
      return item === undefined ? value : item.label || value
    },
    /** The label of the item at an item index; empty when there is none. */
    labelAt(index: number) {
      sync()
      const item = items[index]
      return item === undefined ? "" : item.label || item.value
    },
    /** Whether an item is disabled; false when it is not in the collection. */
    isDisabled(value: string) {
      const index = indexOf(value)
      return index >= 0 && items[index]?.disabled === true
    },
    /** Whether the item at an item index is disabled. */
    isDisabledAt(index: number) {
      sync()
      return items[index]?.disabled === true
    },
    /** The first item that is not disabled, or empty when every item is disabled. */
    firstEnabled() {
      sync()
      return firstEnabled
    },
    /** The visual row of an item in `rows()`, for scrolling it into view, or -1. */
    rowIndexOf(value: string) {
      sync()
      const index = rowIndexByValue.get(value)
      if (index === undefined || index < 0 || index >= rowCount) {
        return -1
      }
      const row = rows[index]
      return row !== undefined && row.kind === "item" && row.value === value ? index : -1
    },
  }
}

export {
  createCollection,
  type CollectionEntry,
  type CollectionGroup,
  type CollectionItem,
  type CollectionRow,
  type CollectionSeparator,
}
