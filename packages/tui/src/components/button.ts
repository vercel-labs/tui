import { text } from "../app/frame.ts"
import { instanceStyle, mergeStyles } from "../app/theme.ts"
import { createPress } from "../behaviors/press.ts"
import { definePrimitive, type PrimitiveContext, type RootProps } from "../primitive/primitive.ts"
import type { Key } from "../terminal/keys.ts"
import { truncate, widthOf } from "../text/text.ts"
import { skippable } from "./control.ts"

/** @experimental */
interface ButtonProps extends RootProps {
  /** Whether it takes keys and clicks. A disabled button draws with the `disabled` role and Tab skips it. */
  disabled?: boolean
  /** Enter or Space while focused, or a click. `key` is null when the program or an agent presses it. */
  onPress?: (key: Key | null) => void
}

function createButton() {
  return definePrimitive({
    name: "button",
    raised: true,
    state: (context: PrimitiveContext<ButtonProps>) => ({
      activation: createPress({
        disabled: () => context.props().disabled === true,
        onPress: (key) => {
          context.props().onPress?.(key)
        },
      }),
    }),
    api: (context, state) => ({
      /** Presses it, as Enter does. False when it's disabled or has no `onPress`. */
      press: () => (context.props().onPress ? state.activation.press(null) : false),
    }),
    agent: (root) => ({
      state: { disabled: root.props.disabled === true, label: root.props.label ?? "" },
      items: [],
      actions: {
        press: () => {
          if (root.props.disabled === true) {
            return "it is disabled"
          }
          return root.api.press() ? "" : "it has no onPress"
        },
      },
    }),
    slots: (slot, Root) => {
      const live = slot("content", {
        focusable: true,
        keys: (key, part) => part.state.activation.keys(key),
        mouse: (key, part) => part.state.activation.mouse(key),
        draw: (part) => drawButton(part),
      })
      const off = slot("content", { draw: (part) => drawButton(part) })
      type ButtonPart = Parameters<typeof live>[0]
      function drawButton(part: ButtonPart) {
        const theme = part.theme
        const { buttonStart, buttonEnd } = part.glyphs
        const ambiguous = part.frame.cells.ambiguousWidth
        const pad = " ".repeat(part.spacing.padding)
        const label = truncate(
          part.props.label ?? "",
          Math.max(
            0,
            part.rect.columns -
              widthOf(buttonStart, ambiguous) -
              widthOf(buttonEnd, ambiguous) -
              part.spacing.padding * 2,
          ),
          "…",
          ambiguous,
        )
        const base =
          part.props.disabled === true
            ? theme.disabled
            : part.focused
              ? mergeStyles(theme.primary, theme.highlight)
              : theme.primary
        const style = part.props.style ? instanceStyle(base, part.props.style) : base
        text(
          part.frame,
          part.rect.x,
          part.rect.y,
          // On a surface the fill says it's a button: the brackets leave their room empty.
          (part.raised ? " ".repeat(widthOf(buttonStart, ambiguous)) : buttonStart) +
            pad +
            label +
            pad +
            (part.raised ? " ".repeat(widthOf(buttonEnd, ambiguous)) : buttonEnd),
          style,
          part.rect,
        )
      }
      return { Root, Content: skippable(live, off) }
    },
  })
}

type ButtonComponent = ReturnType<typeof createButton>

let buttonInstance: ButtonComponent | undefined

function buttonComponent(): ButtonComponent {
  return (buttonInstance ??= createButton())
}

/**
 * An action. Enter or Space while it has the focus, or a click, calls `onPress`. `label` is drawn
 * inside brackets when `Content` is given no body.
 * @experimental
 */
const Button: ButtonComponent = {
  Root(...args: Parameters<ButtonComponent["Root"]>) {
    return buttonComponent().Root(...args)
  },
  Content(...args: Parameters<ButtonComponent["Content"]>) {
    return buttonComponent().Content(...args)
  },
}

export { Button, type ButtonProps }
