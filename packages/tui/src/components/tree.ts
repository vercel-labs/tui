import { text } from "../app/frame.ts"
import { mergeStyles, resting } from "../app/theme.ts"
import {
  type ListKeyHooks,
  type ListSource,
  listKeys,
  listResolved,
  listSettle,
  listWheel,
} from "../behaviors/list.ts"
import { createNavigationState, hintedIndex } from "../behaviors/list-navigation.ts"
import { flattenTree, type TreeItem, type TreeRow } from "../behaviors/tree-collection.ts"
import type { ScrollAnchor } from "../behaviors/scroll.ts"
import type { ListKeysProps } from "../behaviors/list-keys.ts"
import { createTypeaheadState } from "../behaviors/typeahead.ts"
import type { StyleInput } from "../cells/style.ts"
import {
  type ChangeDetails,
  controllable,
  definePrimitive,
  type PrimitiveContext,
  type RootProps,
} from "../primitive/primitive.ts"
import type { Key } from "../terminal/keys.ts"
import { truncate, widthOf } from "../text/text.ts"

const NONE: StyleInput = {}
const NO_ITEMS: readonly TreeItem[] = []
const NO_VALUES: readonly string[] = []

/** @experimental */
interface TreeProps extends RootProps, ListKeysProps {
  /** The root nodes. Children are drawn under a node while it's expanded. */
  items?: readonly TreeItem[]
  /** The expanded nodes' values, controlled. */
  expanded?: readonly string[]
  defaultExpanded?: readonly string[]
  /** Reasons: `list-navigation`, `item-press` or `imperative`. */
  onExpandedChange?: (expanded: readonly string[], details: ChangeDetails) => void
  /** The selected node's value, controlled. */
  value?: string
  defaultValue?: string
  /** Reasons: `item-press` or `imperative`. */
  onValueChange?: (value: string, details: ChangeDetails) => void
  /** The node the keys are on, controlled. */
  highlighted?: string
  defaultHighlighted?: string
  /** Reasons: `list-navigation`, `item-press` or `imperative`. */
  onHighlight?: (value: string, details: ChangeDetails) => void
  /** Whether moving past either end goes around. True unless set. */
  loop?: boolean
  /** Turns the wheel into the arrow keys for this tree, moving the highlight. False unless set. */
  wheelAsArrows?: boolean
  /**
   * What the view keeps in place as its rows change: the first row, or its distance from the
   * last row. `"top"` unless set.
   */
  anchor?: ScrollAnchor
}

function find(list: readonly TreeItem[], value: string): TreeItem | undefined {
  const pending = [...list]
  const seen = new Set<TreeItem>()
  while (pending.length) {
    const item = pending.pop()
    if (!item || seen.has(item)) {
      continue
    }
    seen.add(item)
    if (item.value === value) {
      return item
    }
    if (item.children) {
      const children = item.children
      for (let index = 0; index < children.length; index++) {
        const child = children[index]
        if (child) {
          pending.push(child)
        }
      }
    }
  }
  return undefined
}

function createTree() {
  return definePrimitive({
    name: "tree",
    state: (context: PrimitiveContext<TreeProps>) => ({
      expanded: controllable(
        context,
        "expanded",
        (props) => props.expanded,
        context.props().defaultExpanded ?? NO_VALUES,
        (props, expanded, details) => props.onExpandedChange?.(expanded, details),
      ),
      value: controllable(
        context,
        "value",
        (props) => props.value,
        context.props().defaultValue ?? "",
        (props, value, details) => props.onValueChange?.(value, details),
      ),
      highlighted: controllable(
        context,
        "highlighted",
        (props) => props.highlighted,
        context.props().defaultHighlighted ?? context.props().defaultValue ?? "",
        (props, value, details) => props.onHighlight?.(value, details),
      ),
      /** The first row in view. */
      offset: 0,
      /** The row count when the first row was last derived. */
      shownTotal: -1,
      /** The height settled last: a resize scrolls back to the highlight. */
      shownRows: -1,
      /** The highlighted row's row at the last settle: the view scrolls to it when it changes. */
      shownIndex: -1,
      /** Whether the next settle scrolls the highlight into view, even when it didn't move. */
      reveal: false,
      /**
       * The index the highlight was found at last among the visible rows: each read checks that
       * the row there is still the highlighted one.
       */
      highlightIndex: -1,
    }),
    api: (context, state) => {
      let cachedGeneration = -1
      let cachedItems: readonly TreeItem[] | undefined
      let cachedExpanded: readonly string[] | undefined
      let cachedRows: readonly TreeRow[] = []
      let cachedValues: readonly string[] = []
      let cachedByValue = new Map<string, TreeRow>()
      let cachedParentGeneration = -1
      let cachedParents = new Map<string, string>()
      function items() {
        return context.props().items ?? NO_ITEMS
      }
      /**
       * The visible rows, from the top. They are rebuilt every frame, so items and controlled
       * expansion changed in place are seen after a redraw, not only when their arrays change.
       */
      function rows() {
        const generation = context.generation()
        const next = items()
        const expanded = state.expanded.get()
        if (
          generation !== cachedGeneration ||
          next !== cachedItems ||
          expanded !== cachedExpanded
        ) {
          cachedGeneration = generation
          cachedItems = next
          cachedExpanded = expanded
          cachedRows = flattenTree(next, expanded)
          cachedValues = cachedRows.map((entry) => entry.value)
          cachedByValue = new Map(cachedRows.map((entry) => [entry.value, entry]))
        }
        return cachedRows
      }
      function values() {
        rows()
        return cachedValues
      }
      function row(value: string) {
        rows()
        return cachedByValue.get(value)
      }
      /** A node anywhere in the tree, drawn or not. */
      function node(value: string) {
        return find(items(), value)
      }
      /**
       * Each node's parent, from a walk of the whole tree. Built once for the frame that needs
       * it, so a redraw stays linear in the tree rather than in the rows times the tree.
       */
      function parents() {
        const generation = context.generation()
        if (generation !== cachedParentGeneration) {
          cachedParentGeneration = generation
          const map = new Map<string, string>()
          const pending = [...items()]
          const seen = new Set<TreeItem>()
          while (pending.length) {
            const item = pending.pop()
            if (!item || seen.has(item)) {
              continue
            }
            seen.add(item)
            for (const child of item.children ?? NO_ITEMS) {
              if (!map.has(child.value)) {
                map.set(child.value, item.value)
              }
              pending.push(child)
            }
          }
          cachedParents = map
        }
        return cachedParents
      }
      /** The nearest node above `value` that is a visible row, or `""` when there is none. */
      function visibleAbove(value: string) {
        const up = parents()
        let above = up.get(value)
        for (let steps = 0; above !== undefined && steps < up.size; steps++) {
          if (row(above)) {
            return above
          }
          above = up.get(above)
        }
        return ""
      }
      /** The highlighted row. When it's inside a folded branch, the branch's row. */
      function resolve(value: string) {
        return row(value) ? value : visibleAbove(value)
      }
      /**
       * The visible rows as the list engine reads them. A node's value resolves to its branch's
       * row while the branch is folded, so folding a branch over the highlight leaves it there.
       */
      const source: ListSource = {
        values,
        has: (value) => cachedByValue.has(value),
        isDisabled: (value) => row(value)?.disabled === true,
        labelOf: (value) => cachedByValue.get(value)?.label ?? value,
        rowIndexOf: (value) => {
          const index = hintedIndex(rows(), value, state.highlightIndex)
          state.highlightIndex = index
          return index
        },
        resolve,
      }
      /** The keys' navigation and the typeahead it reads typed letters with. */
      const typed = createTypeaheadState()
      const navigation = createNavigationState({ loop: () => context.props().loop ?? true })

      const hooks: ListKeyHooks = {
        onKey: branches,
        onPick: (value, key) => {
          select(value, key)
          return true
        },
        onMove: (value, key) => {
          state.highlighted.set(value, "list-navigation", key)
          state.reveal = true
          const at = current()
          if (at) {
            state.highlightIndex = hintedIndex(rows(), at, state.highlightIndex)
          }
        },
      }
      /** The row the keys are on: the highlighted row, or the first row when there is none. */
      function current() {
        const at = listResolved(source, state.highlighted)
        return at || (values()[0] ?? "")
      }
      /** The first row in view for a height, settling the view as the rows and highlight change. */
      function settle(viewportRows: number) {
        return listSettle(state, source, current(), context.props().anchor ?? "top", viewportRows)
      }
      /** What a wheel report does: scrolls the view, or moves the highlight with `wheelAsArrows`. */
      function wheel(key: Key, viewportRows: number, fallbackStep: number) {
        return listWheel(
          state,
          source,
          key,
          viewportRows,
          fallbackStep,
          context.props().wheelAsArrows === true,
          navigate,
        )
      }
      /** What a key does in the tree, as `Content` does with it. True when it did something. */
      function navigate(key: Key) {
        return listKeys(
          navigation,
          context.props().typeahead === false ? null : typed,
          source,
          current(),
          key,
          context.props().spaceSelects !== false,
          false,
          hooks,
        )
      }
      function isExpanded(value: string) {
        return state.expanded.get().includes(value)
      }
      function setExpanded(value: string, nextOpen: boolean, reason: string, key: Key | null) {
        const was = state.expanded.get()
        if (was.includes(value) === nextOpen) {
          return false
        }
        const next = nextOpen ? [...was, value] : was.filter((candidate) => candidate !== value)
        const changed = state.expanded.set(next, reason, key)
        // Folding a branch over the highlighted row leaves the highlight on the branch.
        const at = state.highlighted.get()
        if (!nextOpen && at !== "" && !row(at)) {
          state.highlighted.set(resolve(at) || (values()[0] ?? ""), reason, key)
        }
        return changed
      }
      function moveTo(value: string, reason: string, key: Key | null) {
        const changed = state.highlighted.set(value, reason, key)
        state.reveal = true
        return changed
      }
      function select(value: string, key: Key | null) {
        moveTo(value, "item-press", key)
        return state.value.set(value, key ? "item-press" : "imperative", key)
      }
      function open(value: string, key: Key | null = null) {
        return setExpanded(value, true, key ? "item-press" : "imperative", key)
      }
      function close(value: string, key: Key | null = null) {
        return setExpanded(value, false, key ? "item-press" : "imperative", key)
      }
      function toggle(value: string, key: Key | null = null) {
        return setExpanded(value, !isExpanded(value), key ? "item-press" : "imperative", key)
      }
      /** Right expands a node or moves to its first child; Left collapses it or moves to its parent. */
      function branches(key: Key, at: string) {
        const right = key.name === "right"
        if ((!right && key.name !== "left") || key.ctrl || key.alt) {
          return false
        }
        const all = rows()
        const index = hintedIndex(all, at, state.highlightIndex)
        const onRow = all[index]
        if (!onRow) {
          return false
        }
        if (right) {
          if (!onRow.hasChildren) {
            return false
          }
          if (!onRow.expanded) {
            setExpanded(onRow.value, true, "list-navigation", key)
            return true
          }
          const child = all[index + 1]
          if (child && child.parent === onRow.value) {
            moveTo(child.value, "list-navigation", key)
            state.highlightIndex = current() === child.value ? index + 1 : index
            return true
          }
          return false
        }
        if (onRow.hasChildren && onRow.expanded) {
          setExpanded(onRow.value, false, "list-navigation", key)
          return true
        }
        if (onRow.parent) {
          moveTo(onRow.parent, "list-navigation", key)
          return true
        }
        return false
      }
      return {
        items,
        /** The visible rows, in drawing order. */
        rows,
        /** The visible nodes' values, in drawing order. */
        values,
        /** A visible row, or undefined. */
        row,
        /** A node anywhere in the tree, or undefined. */
        node,
        current,
        /** The first row in view, as `Content` last drew it. */
        offset: () => state.offset,
        /** Settles the view for a height and returns the first row in view. */
        settle,
        /** What a wheel report does: scrolls the view, or moves the highlight with `wheelAsArrows`. */
        wheel,
        /** Whether a node is expanded. */
        isExpanded,
        /** Selects a node. */
        select,
        /** Moves the highlight to a visible node, and scrolls it into view. */
        highlight: (value: string) => moveTo(value, "imperative", null),
        /** Expands a node. */
        expand: (value: string) => open(value),
        /** Collapses a node. */
        collapse: (value: string) => close(value),
        /** Expands a collapsed node and collapses an expanded one. */
        toggle: (value: string, key: Key | null = null) => toggle(value, key),
        navigate,
      }
    },
    agent: (root) => ({
      state: {
        value: root.state.value.get(),
        highlighted: root.api.current(),
        expanded: root.state.expanded.get(),
      },
      items: root.api.rows().map((row) => ({ value: row.value, label: row.label })),
      actions: {
        select: (args) => {
          const value = args[0] ?? ""
          if (!root.api.node(value)) {
            return `no node "${value}"`
          }
          root.api.select(value, null)
          return ""
        },
        highlight: (args) => {
          const value = args[0] ?? ""
          if (!root.api.row(value)) {
            return `no visible node "${value}"`
          }
          root.api.highlight(value)
          return ""
        },
        expand: (args) => {
          const value = args[0] ?? ""
          if (!root.api.node(value)) {
            return `no node "${value}"`
          }
          root.api.expand(value)
          return ""
        },
        collapse: (args) => {
          const value = args[0] ?? ""
          if (!root.api.node(value)) {
            return `no node "${value}"`
          }
          root.api.collapse(value)
          return ""
        },
        toggle: (args) => {
          const value = args[0] ?? ""
          if (!root.api.node(value)) {
            return `no node "${value}"`
          }
          root.api.toggle(value)
          return ""
        },
      },
    }),
    slots: (slot, Root) => {
      const Item = slot("item", {
        style: (item) => {
          const theme = item.theme
          const selected = item.state.value.get() === item.value ? theme.selected : NONE
          if (item.props.disabled === true) {
            return mergeStyles(selected, theme.disabled)
          }
          if (item.api.current() !== item.value) {
            return selected
          }
          return item.focusWithin
            ? mergeStyles(selected, theme.highlight)
            : resting(item.frame, theme, selected, item.props.style)
        },
        press: (item, key) => {
          const onRow = item.api.row(item.value)
          if (!onRow) {
            return
          }
          const marker = item.rect.x + onRow.depth * item.spacing.indent
          const across = Math.max(
            1,
            widthOf(
              onRow.expanded ? item.glyphs.expanded : item.glyphs.collapsed,
              item.frame.cells.ambiguousWidth,
            ),
          )
          const mouse = key?.mouse
          if (
            onRow.hasChildren &&
            mouse?.action === "press" &&
            mouse.button === "left" &&
            mouse.x >= marker &&
            mouse.x < marker + across
          ) {
            item.api.toggle(item.value, key)
            return
          }
          item.api.select(item.value, key)
        },
        draw: (item) => {
          const onRow = item.api.row(item.value)
          if (!onRow) {
            return
          }
          const { expanded, collapsed } = item.glyphs
          const ambiguous = item.frame.cells.ambiguousWidth
          const marker = onRow.hasChildren
            ? (onRow.expanded ? expanded : collapsed) + " ".repeat(item.spacing.gap)
            : " ".repeat(
                Math.max(widthOf(expanded, ambiguous), widthOf(collapsed, ambiguous)) +
                  item.spacing.gap,
              )
          const prefix = " ".repeat(onRow.depth * item.spacing.indent) + marker
          const { x, y, columns } = item.rect
          const room = Math.max(0, columns - widthOf(prefix, ambiguous))
          const label = truncate(onRow.label, room, "…", ambiguous)
          const padding = " ".repeat(
            Math.max(0, columns - widthOf(prefix, ambiguous) - widthOf(label, ambiguous)),
          )
          text(item.frame, x, y, prefix + label + padding, item.style, item.rect)
        },
      })
      const Content = slot("content", {
        focusable: true,
        keys: (key, content) => content.api.navigate(key),
        mouse: (key, content) => {
          const mouse = key.mouse
          if (
            mouse?.action !== "press" ||
            mouse.button !== "left" ||
            content.props.disabled === true ||
            content.drew.indexOf("item") >= 0
          ) {
            return false
          }
          // A body that draws no Items keeps the old click on a row by its position.
          const top = content.api.settle(content.rect.rows)
          const row = content.api.rows()[top + mouse.y - content.rect.y]
          if (!row) {
            return false
          }
          const marker = content.rect.x + row.depth * content.spacing.indent
          const across = Math.max(
            1,
            widthOf(
              row.expanded ? content.glyphs.expanded : content.glyphs.collapsed,
              content.frame.cells.ambiguousWidth,
            ),
          )
          if (row.hasChildren && mouse.x >= marker && mouse.x < marker + across) {
            content.api.toggle(row.value, key)
          } else {
            content.api.select(row.value, key)
          }
          return true
        },
        wheel: (key, content) => content.api.wheel(key, content.rect.rows, content.frame.wheelRows),
        draw: (content) => {
          const all = content.api.rows()
          const { x, y, columns, rows } = content.rect
          // The list engine settles the first row in view: it keeps the row the anchor names as
          // the rows change, and follows the highlight when the highlight moves.
          const offset = content.api.settle(rows)
          for (let row = 0; row < rows && offset + row < all.length; row++) {
            Item(content, { x, y: y + row, columns, rows: 1 }, null, all[offset + row])
          }
        },
      })
      return { Root, Content, Item }
    },
  })
}

type TreeComponent = ReturnType<typeof createTree>

let treeInstance: TreeComponent | undefined

function treeComponent(): TreeComponent {
  return (treeInstance ??= createTree())
}

/**
 * A tree to pick one node from. The keys move in the visible rows; Right expands a node or
 * moves to its first child, Left collapses it or moves to its parent; Enter or Space selects.
 * `Content` draws `items` and scrolls to the highlighted row; the wheel scrolls the view and
 * leaves the highlight. Give it a body to draw `Item`s of your own.
 * @experimental
 */
const Tree: TreeComponent = {
  Root(...args: Parameters<TreeComponent["Root"]>) {
    return treeComponent().Root(...args)
  },
  Content(...args: Parameters<TreeComponent["Content"]>) {
    return treeComponent().Content(...args)
  },
  Item(...args: Parameters<TreeComponent["Item"]>) {
    return treeComponent().Item(...args)
  },
}

export { Tree, type TreeItem, type TreeProps, type TreeRow, flattenTree }
