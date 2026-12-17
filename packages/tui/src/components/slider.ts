import { text } from "../app/frame.ts"
import { instanceStyle, mergeStyles } from "../app/theme.ts"
import { cellOfValue, snapToStep, valueAtCellValue } from "../behaviors/range.ts"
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
import { skippable } from "./control.ts"

const NONE: StyleInput = {}

/** @experimental */
interface SliderProps extends RootProps {
  /** The value, controlled. */
  value?: number
  defaultValue?: number
  /** Reasons: `list-navigation`, `item-press` or `imperative`. */
  onValueChange?: (value: number, details: ChangeDetails) => void
  /** The low end. 0 unless set. */
  min?: number
  /** The high end. 100 unless set. */
  max?: number
  /** How far a key moves it. 1 unless set. */
  step?: number
  /** The value as text, beside the track: a unit or a name for it. The number itself unless set. */
  format?: (value: number) => string
  /** Whether the value is drawn beside the track. It is unless this is false. */
  showValue?: boolean
  /** Whether it takes keys and clicks. A disabled slider draws with the `disabled` role and Tab skips it. */
  disabled?: boolean
}

/** The range a slider moves in: `min`, `max` and a positive `step`. */
function bounds(props: SliderProps) {
  const min = Number.isFinite(props.min) ? (props.min as number) : 0
  const high = Number.isFinite(props.max) ? (props.max as number) : 100
  const max = high > min ? high : min + 1
  const step = typeof props.step === "number" && props.step > 0 ? props.step : 1
  return { min, max, step }
}

function clamp(value: number, min: number, max: number) {
  return Math.max(min, Math.min(max, value))
}

function createSlider() {
  return definePrimitive({
    name: "slider",
    state: (context: PrimitiveContext<SliderProps>) => ({
      value: controllable(
        context,
        "value",
        (props) => props.value,
        context.props().defaultValue ?? bounds(context.props()).min,
        (props, value, details) => props.onValueChange?.(value, details),
      ),
    }),
    api: (context, state) => {
      function setValue(value: number, reason: string, key: Key | null) {
        if (context.props().disabled === true || !Number.isFinite(value)) {
          return false
        }
        const { min, max, step } = bounds(context.props())
        return state.value.set(snapToStep(value, min, max, step), reason, key)
      }
      function navigate(key: Key) {
        if (context.props().disabled === true || key.ctrl || key.alt) {
          return false
        }
        const { min, max, step } = bounds(context.props())
        const current = clamp(state.value.get(), min, max)
        const page = step * 10
        let next = current
        if (key.name === "left" || key.name === "down") {
          next = current - step
        } else if (key.name === "right" || key.name === "up") {
          next = current + step
        } else if (key.name === "home") {
          next = min
        } else if (key.name === "end") {
          next = max
        } else if (key.name === "pageup") {
          next = current - page
        } else if (key.name === "pagedown") {
          next = current + page
        } else {
          return false
        }
        const value = snapToStep(next, min, max, step)
        if (value !== current) {
          setValue(value, "list-navigation", key)
        }
        return true
      }
      return {
        /** The value now. */
        value: () => state.value.get(),
        /** Sets the value, moved to the nearest step and kept in the range. */
        setValue: (value: number, key: Key | null = null) =>
          setValue(value, key ? "item-press" : "imperative", key),
        /** Moves by `amount` steps. */
        stepBy: (amount: number) =>
          setValue(state.value.get() + amount * bounds(context.props()).step, "imperative", null),
        /** What a key does to the slider, as `Content` does with it. True when it did something. */
        navigate,
      }
    },
    agent: (root) => ({
      state: {
        value: root.state.value.get(),
        min: bounds(root.props).min,
        max: bounds(root.props).max,
        disabled: root.props.disabled === true,
      },
      items: [],
      actions: {
        setValue: (args) => {
          const value = Number(args[0] ?? "")
          if (!Number.isFinite(value)) {
            return `not a number "${args[0] ?? ""}"`
          }
          if (root.props.disabled === true) {
            return "it is disabled"
          }
          root.api.setValue(value)
          return ""
        },
        stepBy: (args) => {
          const amount = Number(args[0] ?? "1")
          if (!Number.isFinite(amount)) {
            return `not a number "${args[0] ?? ""}"`
          }
          if (root.props.disabled === true) {
            return "it is disabled"
          }
          root.api.stepBy(amount)
          return ""
        },
      },
    }),
    slots: (slot, Root) => {
      const Track = slot("track", {
        // The knob's style, and the one a body draws with: the highlight is on it with the focus.
        style: (track) => {
          const theme = track.theme
          if (track.props.disabled === true) {
            return theme.disabled
          }
          return track.focusWithin ? mergeStyles(theme.primary, theme.highlight) : theme.primary
        },
        mouse: (key, track) => {
          const mouse = key.mouse
          const drags = mouse?.action === "press" || mouse?.action === "drag"
          const { columns } = track.rect
          if (!drags || mouse.button !== "left" || track.props.disabled === true || columns <= 0) {
            return false
          }
          const { min, max, step } = bounds(track.props)
          track.state.value.set(
            valueAtCellValue(mouse.x, mouse.y, track.rect, min, max, step),
            "item-press",
            key,
          )
          return true
        },
        draw: (track) => {
          const theme = track.theme
          const styleOf = (role: StyleInput) =>
            track.props.style ? instanceStyle(role, track.props.style) : role
          const disabled = track.props.disabled === true
          const { min, max } = bounds(track.props)
          const { x, y, columns: width } = track.rect
          if (width <= 0) {
            return
          }
          const knob = Math.min(
            width - 1,
            Math.max(0, cellOfValue(track.state.value.get(), min, max, width)),
          )
          const filledStyle = styleOf(disabled ? theme.disabled : theme.primary)
          let at = x
          if (knob > 0) {
            at = text(
              track.frame,
              at,
              y,
              track.glyphs.sliderFilled.repeat(knob),
              filledStyle,
              track.rect,
            )
          }
          at = text(track.frame, at, y, track.glyphs.sliderKnob, track.style, track.rect)
          text(
            track.frame,
            at,
            y,
            track.glyphs.sliderEmpty.repeat(Math.max(0, width - knob - 1)),
            styleOf(disabled ? theme.disabled : theme.muted),
            track.rect,
          )
        },
      })
      const live = slot("content", {
        focusable: true,
        keys: (key, part) => part.api.navigate(key),
        mouse: (key, part) => {
          const mouse = key.mouse
          const drags = mouse?.action === "press" || mouse?.action === "drag"
          if (
            !drags ||
            mouse.button !== "left" ||
            part.props.disabled === true ||
            part.drew.indexOf("track") >= 0
          ) {
            return false
          }
          const { columns } = part.rect
          if (columns <= 0) {
            return false
          }
          const { min, max, step } = bounds(part.props)
          part.state.value.set(
            valueAtCellValue(mouse.x, mouse.y, part.rect, min, max, step),
            "item-press",
            key,
          )
          return true
        },
        draw: (part) => drawSlider(part),
      })
      const off = slot("content", { draw: (part) => drawSlider(part) })
      type SliderPart = Parameters<typeof live>[0]
      function drawSlider(part: SliderPart) {
        const theme = part.theme
        const styleOf = (role: StyleInput) =>
          part.props.style ? instanceStyle(role, part.props.style) : role
        const disabled = part.props.disabled === true
        const gap = " ".repeat(part.spacing.gap)
        const value = part.state.value.get()
        const shown = part.props.format ? part.props.format(value) : String(value)
        const label = part.props.label ? part.props.label + gap : ""
        const { x, y } = part.rect
        const columns = Math.max(0, part.rect.columns)
        const labelWidth = Math.min(widthOf(label), columns)
        const valueRoom = Math.max(0, columns - labelWidth)
        // The value takes the room the label leaves it: drawn whole it would overdraw the label,
        // and one wider than the rect would lose its own first characters to the left edge. The
        // gap goes before any digit does. This runs every frame, so `shown` is measured once and
        // the gap, all ASCII spaces, counts its own width: `valueWidth` is what gets drawn.
        let valueText = ""
        let valueWidth = 0
        if (part.props.showValue !== false) {
          const shownWidth = widthOf(shown)
          const wholeWidth = gap.length + shownWidth
          if (wholeWidth <= valueRoom) {
            valueText = gap + shown
            valueWidth = wholeWidth
          } else {
            valueText = truncate(shown, valueRoom)
            valueWidth = widthOf(valueText)
          }
        }
        text(part.frame, x, y, label, styleOf(disabled ? theme.disabled : theme.muted), part.rect)
        // In a rect with no rows there is no track to draw or to click.
        if (part.rect.rows > 0) {
          Track(part, { x: x + labelWidth, y, columns: columns - labelWidth - valueWidth, rows: 1 })
        }
        const valueStyle = styleOf(
          disabled ? theme.disabled : part.focused ? mergeStyles(NONE, theme.highlight) : NONE,
        )
        text(part.frame, x + columns - valueWidth, y, valueText, valueStyle, part.rect)
      }
      return { Root, Content: skippable(live, off), Track }
    },
  })
}

type SliderComponent = ReturnType<typeof createSlider>

let sliderInstance: SliderComponent | undefined

function sliderComponent(): SliderComponent {
  return (sliderInstance ??= createSlider())
}

/**
 * A number in a range. Left and Down lower it, Right and Up raise it, Home and End go to
 * either end, and the page keys move by ten steps. A click on the track sets it.
 * @experimental
 */
const Slider: SliderComponent = {
  Root(...args: Parameters<SliderComponent["Root"]>) {
    return sliderComponent().Root(...args)
  },
  Content(...args: Parameters<SliderComponent["Content"]>) {
    return sliderComponent().Content(...args)
  },
  Track(...args: Parameters<SliderComponent["Track"]>) {
    return sliderComponent().Track(...args)
  },
}

export { Slider, type SliderProps }
