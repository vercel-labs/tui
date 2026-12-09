import { text } from "../app/frame.ts"
import { focusStyle, instanceStyle } from "../app/theme.ts"
import {
  type ChangeDetails,
  controllable,
  definePrimitive,
  type PrimitiveContext,
  type RootProps,
} from "../primitive/primitive.ts"
import type { Key } from "../terminal/keys.ts"
import { truncate } from "../text/text.ts"
import { pressesKey, skippable } from "./control.ts"

/** @experimental */
interface SwitchProps extends RootProps {
  /** Whether it is on, controlled. */
  checked?: boolean
  defaultChecked?: boolean
  /** Reasons: `item-press` or `imperative`. */
  onCheckedChange?: (checked: boolean, details: ChangeDetails) => void
  /** Whether it takes keys and clicks. A disabled switch draws with the `disabled` role and Tab skips it. */
  disabled?: boolean
}

function createSwitch() {
  return definePrimitive({
    name: "switch",
    state: (context: PrimitiveContext<SwitchProps>) => ({
      checked: controllable(
        context,
        "checked",
        (props) => props.checked,
        context.props().defaultChecked ?? false,
        (props, checked, details) => props.onCheckedChange?.(checked, details),
      ),
    }),
    api: (context, state) => {
      const set = (checked: boolean) =>
        context.props().disabled === true ? false : state.checked.set(checked, "imperative", null)
      return {
        /** Whether it is on. */
        checked: () => state.checked.get(),
        /** Turns it on or off. False when it is disabled or the change was canceled. */
        setChecked: set,
        /** Turns it on when it is off, and off when it is on. */
        toggle: () => set(!state.checked.get()),
      }
    },
    agent: (root) => ({
      state: { checked: root.state.checked.get(), disabled: root.props.disabled === true },
      items: [],
      actions: {
        toggle: () => {
          if (root.props.disabled === true) {
            return "it is disabled"
          }
          root.api.toggle()
          return ""
        },
        setChecked: (args) => {
          const value = args[0] ?? ""
          if (root.props.disabled === true) {
            return "it is disabled"
          }
          if (value !== "true" && value !== "false") {
            return 'expected "true" or "false"'
          }
          root.api.setChecked(value === "true")
          return ""
        },
      },
    }),
    slots: (slot, Root) => {
      const live = slot("content", {
        focusable: true,
        keys: (key, part) => (pressesKey(key) ? toggle(part, key) : false),
        mouse: (key, part) => {
          const mouse = key.mouse
          if (mouse?.action !== "press" || mouse.button !== "left") {
            return false
          }
          toggle(part, key)
          return true
        },
        draw: (part) => drawSwitch(part),
      })
      const off = slot("content", { draw: (part) => drawSwitch(part) })
      type SwitchPart = Parameters<typeof live>[0]
      function toggle(part: SwitchPart, key: Key | null) {
        if (part.props.disabled === true) {
          return false
        }
        const reason = key ? "item-press" : "imperative"
        return part.state.checked.set(!part.state.checked.get(), reason, key)
      }
      function drawSwitch(part: SwitchPart) {
        const theme = part.theme
        const on = part.state.checked.get()
        const role = on ? theme.primary : theme.muted
        const base =
          part.props.disabled === true
            ? theme.disabled
            : part.focused
              ? focusStyle(role, theme.highlight)
              : role
        const style = part.props.style ? instanceStyle(base, part.props.style) : base
        const mark = on ? part.glyphs.switchOn : part.glyphs.switchOff
        const label = part.props.label ? " ".repeat(part.spacing.gap) + part.props.label : ""
        text(
          part.frame,
          part.rect.x,
          part.rect.y,
          truncate(mark + label, part.rect.columns),
          style,
          part.rect,
        )
      }
      return { Root, Content: skippable(live, off) }
    },
  })
}

type SwitchComponent = ReturnType<typeof createSwitch>

let switchInstance: SwitchComponent | undefined

function switchComponent(): SwitchComponent {
  return (switchInstance ??= createSwitch())
}

/**
 * One setting that is on or off. Space or Enter while it has the focus, or a click, changes it.
 * @experimental
 */
const Switch: SwitchComponent = {
  Root(...args: Parameters<SwitchComponent["Root"]>) {
    return switchComponent().Root(...args)
  },
  Content(...args: Parameters<SwitchComponent["Content"]>) {
    return switchComponent().Content(...args)
  },
}

export { Switch, type SwitchProps }
