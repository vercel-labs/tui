import { text } from "../app/frame.ts"
import { mergeStyles, resting } from "../app/theme.ts"
import { createListNavigation } from "../behaviors/list-navigation.ts"
import {
  anchoredOffset,
  type ScrollAnchor,
  scrollIntoView,
  wheelKey,
  wheelOffset,
  wheelSteps,
} from "../behaviors/scroll.ts"
import type { ListKeysProps } from "../behaviors/list-keys.ts"
import { createTypeahead } from "../behaviors/typeahead.ts"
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
interface TreeItem {
  /** The node's value. A node's value is unique in the tree. */
  value: string
  /** What's drawn, and what typeahead matches; the value when empty. */
  label: string
  /** The nodes under this one, drawn when it's expanded. */
  children?: readonly TreeItem[]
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
}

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

/**
 * The visible rows of a tree, in drawing order: each root, then the children of the nodes in
 * `expanded`, depth first.
 * @experimental
 */
function flattenTree(items: readonly TreeItem[], expanded: readonly string[]) {
  const rows: TreeRow[] = []
  const open = new Set(expanded)
  function walk(
    list: readonly TreeItem[],
    depth: number,
    parent: string,
    ancestors: Set<TreeItem>,
  ) {
    for (const item of list) {
      // A node that contains itself would never end: draw it once.
      if (ancestors.has(item)) {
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
      })
      if (isOpen) {
        ancestors.add(item)
        walk(children, depth + 1, item.value, ancestors)
        ancestors.delete(item)
      }
    }
  }
  walk(items, 0, "", new Set())
  return rows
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
      /** The number of rows drawn last, to anchor the view as they change. */
      shownTotal: -1,
      /** The highlighted index drawn last: the view scrolls to it when it changes. */
      shown: -1,
      /** The height drawn last: a resize scrolls back to the highlight. */
      shownRows: -1,
      /** Whether the next draw scrolls the highlight into view, even when it didn't move. */
      reveal: false,
    }),
    api: (context, state) => {
      const navigation = createListNavigation({ loop: context.props().loop ?? true })
      const typeahead = createTypeahead()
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
            pending.push(...item.children)
          }
        }
        return undefined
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
      /**
       * The highlighted row. When it's inside a folded branch, the branch's row; when it isn't
       * in the tree, the first row.
       */
      function current() {
        const chosen = state.highlighted.get()
        if (chosen === "") {
          return values()[0] ?? ""
        }
        if (row(chosen)) {
          return chosen
        }
        return visibleAbove(chosen) || (values()[0] ?? "")
      }
      function labelOf(value: string) {
        return row(value)?.label ?? value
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
        if (!nextOpen && at !== "" && !row(at) && current() !== at) {
          state.highlighted.set(current(), reason, key)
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
      function navigate(key: Key) {
        const all = rows()
        if (!all.length) {
          return false
        }
        const at = current()
        const index = all.findIndex((candidate) => candidate.value === at)
        if (key.name === "right" && !key.ctrl && !key.alt) {
          const onRow = all[index]
          if (!onRow?.hasChildren) {
            return false
          }
          if (!onRow.expanded) {
            setExpanded(onRow.value, true, "list-navigation", key)
            return true
          }
          const child = all[index + 1]
          if (child && child.parent === onRow.value) {
            moveTo(child.value, "list-navigation", key)
            return true
          }
          return false
        }
        if (key.name === "left" && !key.ctrl && !key.alt) {
          const onRow = all[index]
          if (!onRow) {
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
        const moved = navigation.move(values(), at, key)
        if (moved !== null) {
          moveTo(moved, "list-navigation", key)
          return true
        }
        if (context.props().typeahead !== false) {
          const found = typeahead.find(values(), labelOf, at, key)
          if (found !== null) {
            moveTo(found, "list-navigation", key)
            return true
          }
        }
        const spaceSelects =
          context.props().spaceSelects !== false &&
          key.name === "char" &&
          key.text === " " &&
          !key.ctrl
        const picks = key.name === "enter" || spaceSelects
        if (picks && key.alone && at) {
          select(at, key)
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
        /** What a key does in the tree, as `Content` does with it. True when it did something. */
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
            widthOf(onRow.expanded ? item.glyphs.expanded : item.glyphs.collapsed),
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
          const marker = onRow.hasChildren
            ? (onRow.expanded ? expanded : collapsed) + " ".repeat(item.spacing.gap)
            : " ".repeat(Math.max(widthOf(expanded), widthOf(collapsed)) + item.spacing.gap)
          const prefix = " ".repeat(onRow.depth * item.spacing.indent) + marker
          const { x, y, columns } = item.rect
          const room = Math.max(0, columns - widthOf(prefix))
          const label = truncate(onRow.label, room)
          const padding = " ".repeat(Math.max(0, columns - widthOf(prefix) - widthOf(label)))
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
          const row = content.api.rows()[content.state.offset + mouse.y - content.rect.y]
          if (!row) {
            return false
          }
          const marker = content.rect.x + row.depth * content.spacing.indent
          const across = Math.max(
            1,
            widthOf(row.expanded ? content.glyphs.expanded : content.glyphs.collapsed),
          )
          if (row.hasChildren && mouse.x >= marker && mouse.x < marker + across) {
            content.api.toggle(row.value, key)
          } else {
            content.api.select(row.value, key)
          }
          return true
        },
        wheel: (key, content) => {
          if (content.props.wheelAsArrows) {
            const arrow = wheelKey(key)
            return arrow ? content.api.navigate(arrow) : false
          }
          const ticks = wheelSteps(key)
          if (ticks === 0 || content.rect.rows === 0) {
            return false
          }
          const all = content.api.rows()
          const next = wheelOffset(
            content.state.offset,
            ticks,
            content.rect.rows,
            all.length,
            content.frame.wheelRows,
          )
          if (next === content.state.offset) {
            return false
          }
          content.state.offset = next
          return true
        },
        draw: (content) => {
          const all = content.api.rows()
          const at = content.api.current()
          const index = Math.max(
            0,
            all.findIndex((row) => row.value === at),
          )
          const { x, y, columns, rows } = content.rect
          // Content changes keep the row the anchor names; the view still follows the highlight
          // when the highlight moves, not when the wheel moved the view away from it.
          let offset = anchoredOffset(
            content.state.offset,
            content.state.shownTotal,
            all.length,
            rows,
            content.props.anchor ?? "top",
          )
          content.state.shownTotal = all.length
          offset = Math.min(offset, Math.max(0, all.length - rows))
          if (
            content.state.reveal ||
            index !== content.state.shown ||
            rows !== content.state.shownRows
          ) {
            offset = scrollIntoView(offset, index, rows, all.length)
            content.state.reveal = false
            content.state.shown = index
            content.state.shownRows = rows
          }
          content.state.offset = offset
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
