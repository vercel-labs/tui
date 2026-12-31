import { text } from "../app/frame.ts"
import { mergeStyles } from "../app/theme.ts"
import {
  createNavigationState,
  hintedIndex,
  navigationMoveIndex,
} from "../behaviors/list-navigation.ts"
import {
  type ChangeDetails,
  controllable,
  definePrimitive,
  type PrimitiveContext,
  type RootProps,
} from "../primitive/primitive.ts"
import type { Key } from "../terminal/keys.ts"
import { widthOf } from "../text/text.ts"
import type { ListboxItem } from "./listbox.ts"

const NO_ITEMS: readonly ListboxItem[] = []

/** @experimental */
interface TabsProps extends RootProps {
  /** The tabs, drawn by `List` in a row. */
  items?: readonly ListboxItem[]
  /** The open tab's value, controlled. The first tab's when it's empty. */
  value?: string
  defaultValue?: string
  /** Reasons: `list-navigation`, `item-press` (a click) or `imperative`. */
  onValueChange?: (value: string, details: ChangeDetails) => void
  /** Whether Left and Right wrap from the last tab to the first. True unless set. */
  loop?: boolean
}

function createTabs() {
  return definePrimitive({
    name: "tabs",
    state: (context: PrimitiveContext<TabsProps>) => ({
      value: controllable(
        context,
        "value",
        (props) => props.value,
        context.props().defaultValue ?? "",
        (props, value, details) => props.onValueChange?.(value, details),
      ),
      /**
       * Where the open tab was found last: each read checks that the tab there is still the
       * open one.
       */
      highlightIndex: -1,
    }),
    api: (context, state) => {
      const navigation = createNavigationState({
        orientation: "horizontal",
        loop: () => context.props().loop ?? true,
      })
      function items() {
        return context.props().items ?? NO_ITEMS
      }
      /**
       * The open tab's index: the value's, or the first tab's when the tabs don't have it.
       * -1 when there are no tabs.
       */
      function openIndex() {
        const all = items()
        if (!all.length) {
          return -1
        }
        const found = hintedIndex(all, state.value.get(), state.highlightIndex)
        state.highlightIndex = found
        return found < 0 ? 0 : found
      }
      /** The open tab: the first when none is. */
      function value() {
        const all = items()
        const index = openIndex()
        return index < 0 ? "" : (all[index]?.value ?? "")
      }
      function open(next: string, key: Key | null) {
        const reason = key?.mouse ? "item-press" : key ? "list-navigation" : "imperative"
        return next !== value() && state.value.set(next, reason, key)
      }
      function move(key: Key) {
        const all = items()
        if (
          !all.length ||
          key.ctrl ||
          key.alt ||
          key.name === "pageup" ||
          key.name === "pagedown"
        ) {
          return false
        }
        // Navigation reads the tabs themselves, so an edit anywhere in an array
        // changed in place is seen on the next key without rebuilding its values.
        const index = navigationMoveIndex(navigation, all.length, openIndex(), key)
        if (index === null) {
          return false
        }
        const next = all[index]?.value
        if (next === undefined) {
          return false
        }
        open(next, key)
        if (state.value.get() === next) {
          state.highlightIndex = index
        }
        return true
      }
      return {
        items,
        value,
        /** Opens a tab. */
        open: (next: string, key: Key | null = null) => open(next, key),
        /** What a key does to the tabs, as `List` does with it. True when it took the key. */
        move,
      }
    },
    agent: (root) => ({
      state: { value: root.api.value() },
      items: root.api.items(),
      actions: {
        open: (args) => {
          const next = args[0] ?? ""
          if (!root.api.items().some((item) => item.value === next)) {
            return `no tab "${next}"`
          }
          root.api.open(next)
          return ""
        },
      },
    }),
    slots: (slot, Root) => {
      const Item = slot("item", {
        style: (item) => {
          const theme = item.theme
          const open = item.api.value() === item.value
          const chosen = open ? theme.active : theme.muted
          if (item.props.disabled === true) {
            return mergeStyles(chosen, theme.disabled)
          }
          return open && item.focusWithin ? mergeStyles(chosen, theme.highlight) : chosen
        },
        press: (item, key) => {
          if (item.props.disabled !== true) {
            item.api.open(item.value, key)
          }
        },
        draw: (item) => {
          const pad = " ".repeat(item.spacing.padding)
          text(item.frame, item.rect.x, item.rect.y, pad + item.label + pad, item.style, item.rect)
        },
      })
      const List = slot("list", {
        focusable: true,
        keys: (key, list) => list.api.move(key),
        mouse: (key, list) => {
          const mouse = key.mouse
          if (
            mouse?.action !== "press" ||
            mouse.button !== "left" ||
            list.props.disabled === true ||
            list.drew.indexOf("item") >= 0
          ) {
            return false
          }
          // A body that draws no Items keeps the old click on a tab by its column.
          const right = list.rect.x + list.rect.columns
          let column = list.rect.x
          for (const item of list.api.items()) {
            const width =
              widthOf(item.label || item.value, list.frame.cells.ambiguousWidth) +
              list.spacing.padding * 2
            if (column + width > right) {
              break
            }
            if (mouse.x >= column && mouse.x < column + width) {
              list.api.open(item.value, key)
              return true
            }
            column += width
          }
          return false
        },
        draw: (list) => {
          const { x, y, columns } = list.rect
          const right = x + columns
          let column = x
          // In a rect with no rows there are no tabs to draw or to click.
          const items = list.rect.rows > 0 ? list.api.items() : []
          for (const item of items) {
            const width =
              widthOf(item.label || item.value, list.frame.cells.ambiguousWidth) +
              list.spacing.padding * 2
            if (column + width > right) {
              break
            }
            Item(list, { x: column, y, columns: width, rows: 1 }, null, item)
            column += width
          }
        },
      })
      return { Root, List, Item }
    },
  })
}

type TabsComponent = ReturnType<typeof createTabs>

let tabsInstance: TabsComponent | undefined

function tabsComponent(): TabsComponent {
  return (tabsInstance ??= createTabs())
}

/**
 * A row of tabs, one open at a time. Left and Right open the one beside it, Home and End the
 * first and last; the view draws what `api.value()` says is open.
 * @experimental
 */
const Tabs: TabsComponent = {
  Root(...args: Parameters<TabsComponent["Root"]>) {
    return tabsComponent().Root(...args)
  },
  List(...args: Parameters<TabsComponent["List"]>) {
    return tabsComponent().List(...args)
  },
  Item(...args: Parameters<TabsComponent["Item"]>) {
    return tabsComponent().Item(...args)
  },
}

export { Tabs, type TabsProps }
