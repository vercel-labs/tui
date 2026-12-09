import { instanceStyle } from "../app/theme.ts"
import { paint } from "../app/frame.ts"
import { drawBox } from "../draw/box.ts"
import type { Key } from "../terminal/keys.ts"
import {
  type ChangeDetails,
  controllable,
  definePrimitive,
  type PrimitiveContext,
  type RootProps,
} from "../primitive/primitive.ts"

/** @experimental */
interface DialogProps extends RootProps {
  /** Whether it's open, controlled. */
  open?: boolean
  defaultOpen?: boolean
  /** Reasons: `escape-key` or `imperative`. */
  onOpenChange?: (open: boolean, details: ChangeDetails) => void
  /** Drawn in its border. */
  title?: string
  /**
   * Each key while it's open, before its parts and before Tab moves the focus: true when it
   * handled the key. Escape closes it unless this handled it.
   */
  keys?: (key: Key) => boolean
  /** Whether Escape closes it. True unless set. */
  dismissible?: boolean
}

function createDialog() {
  return definePrimitive({
    name: "dialog",
    raised: true,
    state: (context: PrimitiveContext<DialogProps>) => ({
      open: controllable(
        context,
        "open",
        (props) => props.open,
        context.props().defaultOpen ?? false,
        (props, open, details) => props.onOpenChange?.(open, details),
      ),
    }),
    api: (_context, state) => ({
      open: () => state.open.set(true, "imperative", null),
      close: () => state.open.set(false, "imperative", null),
    }),
    agent: (root) => ({
      state: { open: root.state.open.get(), title: root.props.title ?? "" },
      items: [],
      actions: {
        open: () => {
          root.api.open()
          return ""
        },
        close: () => {
          root.api.close()
          return ""
        },
      },
    }),
    slots: (slot, Root) => {
      const Content = slot("content", {
        trap: true,
        present: (content) => content.state.open.get(),
        keysFirst: (key, content) => content.props.keys?.(key) === true,
        keys: (key, content) => {
          if (key.name === "escape" && content.props.dismissible !== false) {
            content.state.open.set(false, "escape-key", key)
            return true
          }
          return false
        },
        decorate: (content) => {
          const theme = content.theme
          paint(content.frame, content.rect, content.style)
          const border = content.glyphs.border
          if (border === "none") {
            return content.rect
          }
          return drawBox(content.frame.cells, content.rect, {
            title: content.props.title ?? "",
            border,
            style: content.frame.styles.style(
              content.props.style ? instanceStyle(theme.border, content.props.style) : theme.border,
            ),
            titleStyle: content.frame.styles.style(
              content.props.style
                ? instanceStyle(theme.heading, content.props.style)
                : theme.heading,
            ),
          })
        },
      })
      return { Root, Content }
    },
  })
}

type DialogComponent = ReturnType<typeof createDialog>

let dialogInstance: DialogComponent | undefined

function dialogComponent(): DialogComponent {
  return (dialogInstance ??= createDialog())
}

/**
 * A box over everything else. While it's open, Tab moves only between its own parts, keys reach
 * nothing behind it, and Escape closes it. `keys` sees every key while it's open, before its
 * parts, so a dialog can own a key vocabulary of its own.
 * @experimental
 */
const Dialog: DialogComponent = {
  Root(...args: Parameters<DialogComponent["Root"]>) {
    return dialogComponent().Root(...args)
  },
  Content(...args: Parameters<DialogComponent["Content"]>) {
    return dialogComponent().Content(...args)
  },
}

export { Dialog, type DialogProps }
