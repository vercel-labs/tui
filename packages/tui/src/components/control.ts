import type { PartFunction } from "../primitive/primitive.ts"

/**
 * Draws `enabled` when the control isn't disabled and `disabled` when it is. Both draw the same
 * part under the same name; the disabled one takes no focus, so Tab and clicks skip it.
 * @internal
 */
function skippable<State, Api, Props extends { disabled?: boolean }>(
  enabled: PartFunction<State, Api, Props>,
  disabled: PartFunction<State, Api, Props>,
) {
  return ((part, rect, body, item) => {
    const draw = part.props.disabled === true ? disabled : enabled
    draw(part, rect, body, item)
  }) as PartFunction<State, Api, Props>
}

export { skippable }
