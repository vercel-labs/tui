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
 * A plain items array's cached reads. Nothing here holds a copy of the items: the array is the
 * caller's. Its values, rows, and value index are built from it when something asks for them,
 * or once up front for a list too short to pay for the separate passes.
 */
interface PlainState<Item extends CollectionItem> {
  entries: readonly Item[]
  count: number
  values: string[] | null
  valuesReady: boolean
  index: Map<string, number> | null
  indexReady: boolean
  firstEnabled: string
  firstReady: boolean
  rowsReady: boolean
}

// Below this many items the copied structures cost less than the lazy plain reads.
const PLAIN_MIN = 8

/** Whether the cached rows still describe these plain items, so a new frame can keep them. */
function samePlainEntries<Item extends CollectionItem>(
  rows: readonly CollectionRow<Item>[],
  state: PlainState<Item>,
  entries: readonly Item[],
) {
  if (entries.length !== state.count || !state.rowsReady) {
    return false
  }
  for (let index = 0; index < entries.length; index++) {
    const row = rows[index]
    const item = entries[index]
    if (
      row === undefined ||
      row.kind !== "item" ||
      row.value !== item.value ||
      row.label !== (item.label || item.value) ||
      row.disabled !== (item.disabled === true) ||
      row.item !== item
    ) {
      return false
    }
  }
  return true
}

/** Finds the first enabled plain item, once, when something asks for it. */
function ensurePlainFirstEnabled<Item extends CollectionItem>(state: PlainState<Item>) {
  if (state.firstReady) {
    return
  }
  state.firstReady = true
  state.firstEnabled = ""
  const entries = state.entries
  for (let at = 0; at < state.count; at++) {
    const item = entries[at]
    if (item.disabled !== true) {
      state.firstEnabled = item.value
      return
    }
  }
}

/** Builds the plain values, once, when something asks for them. */
function ensurePlainValues<Item extends CollectionItem>(state: PlainState<Item>) {
  if (state.values === null) {
    state.values = []
  }
  if (state.valuesReady) {
    return
  }
  const next = state.values
  const entries = state.entries
  for (let at = 0; at < state.count; at++) {
    if (at < next.length) {
      next[at] = entries[at].value
    } else {
      next.push(entries[at].value)
    }
  }
  while (next.length > state.count) {
    next.pop()
  }
  state.valuesReady = true
}

/** Builds the plain value index, once, when a lookup asks for it. */
function ensurePlainIndex<Item extends CollectionItem>(state: PlainState<Item>) {
  if (state.indexReady) {
    return
  }
  ensurePlainValues(state)
  if (state.index === null) {
    state.index = new Map()
  }
  const index = state.index
  index.clear()
  const entries = state.entries
  for (let at = 0; at < state.count; at++) {
    index.set(entries[at].value, at)
  }
  state.indexReady = true
}

/** Rebuilds the plain reads that were made before, in one pass over the caller's array. */
function refreshPlain<Item extends CollectionItem>(
  rows: CollectionRow<Item>[],
  state: PlainState<Item>,
  wantRows: boolean,
  wantValues: boolean,
  wantIndex: boolean,
  wantFirst: boolean,
) {
  const entries = state.entries
  const count = state.count
  const needValues = wantValues || wantIndex
  if (needValues && state.values === null) {
    state.values = []
  }
  if (wantIndex && state.index === null) {
    state.index = new Map()
  }
  const values = needValues ? state.values : null
  const index = wantIndex ? state.index : null
  const previousCount = values === null ? 0 : values.length
  let rowCount = 0
  let found = false
  if (wantFirst) {
    state.firstEnabled = ""
  }
  for (let at = 0; at < count; at++) {
    const item = entries[at]
    if (index !== null && values !== null) {
      const previous = at < previousCount ? values[at] : undefined
      if (previous !== undefined && previous !== item.value && index.get(previous) === at) {
        index.delete(previous)
      }
      index.set(item.value, at)
    }
    if (wantRows) {
      const row = rows[at]
      if (row === undefined) {
        rows.push({
          kind: "item",
          value: item.value,
          label: item.label || item.value,
          disabled: item.disabled === true,
          itemIndex: at,
          item,
        })
      } else {
        row.kind = "item"
        row.value = item.value
        row.label = item.label || item.value
        row.disabled = item.disabled === true
        row.itemIndex = at
        row.item = item
      }
      rowCount++
    }
    if (values !== null) {
      if (at < values.length) {
        values[at] = item.value
      } else {
        values.push(item.value)
      }
    }
    if (wantFirst && !found && item.disabled !== true) {
      found = true
      state.firstEnabled = item.value
    }
  }
  if (index !== null && values !== null) {
    for (let at = count; at < previousCount; at++) {
      const previous = values[at]
      if (previous !== undefined && index.get(previous) === at) {
        index.delete(previous)
      }
    }
  }
  if (values !== null) {
    while (values.length > count) {
      values.pop()
    }
  }
  if (wantRows) {
    while (rows.length > rowCount) {
      rows.pop()
    }
  }
  if (wantRows) {
    state.rowsReady = true
  }
  if (needValues) {
    state.valuesReady = true
  }
  if (wantIndex) {
    state.indexReady = true
  }
  if (wantFirst) {
    state.firstReady = true
  }
}

/** Builds the plain rows from the caller's array, reusing the row objects, and returns the count. */
function buildPlainRows<Item extends CollectionItem>(
  rows: CollectionRow<Item>[],
  state: PlainState<Item>,
) {
  if (!state.rowsReady) {
    refreshPlain(rows, state, true, false, false, false)
  }
  return state.count
}

/**
 * Reads items, groups, and separators as drawable rows, with the values, labels, and disabled
 * items indexed once. A plain items array is read where it is: item queries index the caller's
 * array, and its values and rows are built only when something asks for them. Values are held in
 * reused arrays, so a keypress or a frame that reads them again allocates nothing.
 * @experimental
 */
function createCollection<Item extends CollectionItem = CollectionItem>(options: {
  /**
   * The plain items to read, in order. Give this instead of `entries()` when the collection has
   * no groups or separators: the caller's array is read where it is, not copied.
   */
  items?: () => readonly Item[]
  /** The items, groups, and separators to read, in draw order. Give one of this or `items()`. */
  entries?: () => readonly CollectionEntry<Item>[]
  /**
   * A counter that changes when the items or entries are changed in place. A frame's generation
   * is enough to refresh once a frame. Without it, a new array is what refreshes the indexes.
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
  let cachedItems: readonly Item[] | null = null
  let cachedEntries: readonly CollectionEntry<Item>[] | null = null
  let cachedGeneration = -1
  let synced = false
  let plainState: PlainState<Item> | null = null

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

  /** Reads plain items where they are, without copying them into the grouped arrays. */
  function adoptPlain(state: PlainState<Item>, current: readonly Item[], eager: boolean) {
    const hadRows = state.rowsReady
    const hadValues = state.valuesReady
    const hadIndex = state.indexReady
    const hadFirst = state.firstReady
    state.entries = current
    state.count = current.length
    state.rowsReady = false
    state.valuesReady = false
    state.indexReady = false
    state.firstReady = false
    if (eager) {
      // A short list is cheaper built in one pass than read lazily, pass by pass.
      refreshPlain(rows, state, true, true, true, true)
      return
    }
    if (hadRows || hadValues || hadIndex) {
      refreshPlain(rows, state, hadRows, hadValues, hadIndex, hadFirst)
    }
  }

  /** Drops the maps and arrays past the rows and items that were just built. */
  function finishRebuild(previousRowCount: number, previousItemCount: number) {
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

  /** Rebuilds the plain reads when the items or their generation changed. */
  function syncItems(itemsOf: () => readonly Item[]) {
    const current = itemsOf()
    const generation = options.generation ? options.generation() : -1
    if (synced && current === cachedItems && generation === cachedGeneration) {
      return
    }
    if (synced && plainState !== null && samePlainEntries(rows, plainState, current)) {
      // The plain content is the same, though the generation moved: keep the rows and indexes.
      plainState.entries = current
      cachedItems = current
      cachedGeneration = generation
      return
    }
    cachedItems = current
    cachedGeneration = generation
    synced = true
    if (plainState === null) {
      plainState = {
        entries: current,
        count: 0,
        values: null,
        valuesReady: false,
        index: null,
        indexReady: false,
        firstEnabled: "",
        firstReady: false,
        rowsReady: false,
      }
    }
    adoptPlain(plainState, current, current.length < PLAIN_MIN)
  }

  /** Builds the grouped rows, values, and indexes from entries that hold groups or separators. */
  function rebuildGrouped(entries: readonly CollectionEntry<Item>[]) {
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
    finishRebuild(previousRowCount, previousItemCount)
  }

  /** Rebuilds the rows and indexes when the entries or their generation changed. */
  function sync() {
    if (options.items !== undefined) {
      syncItems(options.items)
      return
    }
    const entries: readonly CollectionEntry<Item>[] =
      options.entries === undefined ? [] : options.entries()
    const generation = options.generation ? options.generation() : -1
    if (synced && entries === cachedEntries && generation === cachedGeneration) {
      return
    }
    if (synced && plainState === null && sameEntries(entries)) {
      // The content is the same, though the generation moved: keep the rows and the indexes.
      cachedEntries = entries
      cachedGeneration = generation
      return
    }
    cachedEntries = entries
    cachedGeneration = generation
    synced = true
    plainState = null
    rebuildGrouped(entries)
  }

  function indexOf(value: string) {
    sync()
    if (plainState !== null) {
      ensurePlainIndex(plainState)
      const index = plainState.index === null ? undefined : plainState.index.get(value)
      if (index === undefined || index < 0 || index >= plainState.count) {
        return -1
      }
      return index
    }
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
      if (plainState !== null) {
        rowCount = buildPlainRows(rows, plainState)
      }
      return rows as readonly CollectionRow<Item>[]
    },
    /** How many items there are, without group headings or separators. */
    count() {
      sync()
      return plainState === null ? itemCount : plainState.count
    },
    /** The item values in order, in an array reused until the entries change. */
    values() {
      sync()
      if (plainState === null) {
        return values as readonly string[]
      }
      ensurePlainValues(plainState)
      return plainState.values as readonly string[]
    },
    /** The item at an item index, or undefined. */
    itemAt(index: number) {
      sync()
      if (plainState !== null) {
        return index >= 0 && index < plainState.count ? plainState.entries[index] : undefined
      }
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
      const item = plainState === null ? items[index] : plainState.entries[index]
      return item === undefined ? value : item.label || value
    },
    /** The label of the item at an item index; empty when there is none. */
    labelAt(index: number) {
      sync()
      const item =
        plainState === null
          ? items[index]
          : index >= 0 && index < plainState.count
            ? plainState.entries[index]
            : undefined
      return item === undefined ? "" : item.label || item.value
    },
    /** Whether an item is disabled; false when it is not in the collection. */
    isDisabled(value: string) {
      const index = indexOf(value)
      if (index < 0) {
        return false
      }
      const item = plainState === null ? items[index] : plainState.entries[index]
      return item?.disabled === true
    },
    /** Whether the item at an item index is disabled. */
    isDisabledAt(index: number) {
      sync()
      if (plainState !== null) {
        return (
          index >= 0 && index < plainState.count && plainState.entries[index]?.disabled === true
        )
      }
      return items[index]?.disabled === true
    },
    /** The first item that is not disabled, or empty when every item is disabled. */
    firstEnabled() {
      sync()
      if (plainState === null) {
        return firstEnabled
      }
      ensurePlainFirstEnabled(plainState)
      return plainState.firstEnabled
    },
    /** The visual row of an item in `rows()`, for scrolling it into view, or -1. */
    rowIndexOf(value: string) {
      sync()
      if (plainState !== null) {
        // A plain collection has one row per item, in item order.
        return indexOf(value)
      }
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
