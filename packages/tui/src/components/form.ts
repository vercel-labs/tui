import { text } from "../app/frame.ts"
import {
  type ChangeDetails,
  controllable,
  type Controllable,
  definePrimitive,
  type PrimitiveContext,
  REDACTED,
  type RootProps,
} from "../primitive/primitive.ts"
import type { Key } from "../terminal/keys.ts"
import { prefixEnd } from "../text/text.ts"
import { Input, type InputProps } from "./input.ts"
import { Textarea, type TextareaProps } from "./textarea.ts"

/** A field a `Form` draws. @experimental */
interface FormField {
  /** The key its value takes in `values` and `onSubmit`. */
  name: string
  /** Drawn above the field. */
  label?: string
  /** One line of text, `"text"`, or several, `"textarea"`. `"text"` unless set. */
  type?: "text" | "textarea"
  /** Its text before anyone edits it. */
  defaultValue?: string
  /** Drawn dimmed while the field is empty. */
  placeholder?: string
  /** Drawn under the field while it has no error. */
  description?: string
  /** Whether an empty value is invalid. */
  required?: boolean
  /** Whether it takes no keys and Tab skips it. Its text is drawn as usual. */
  readOnly?: boolean
  /** Whether it takes no keys and Tab skips it. Its text is drawn dimmed. */
  disabled?: boolean
  /** The most characters it takes. Later ones are dropped. */
  maxLength?: number
  /** How many rows a textarea takes. 3 unless set. */
  rows?: number
  /**
   * What agents see of this field in snapshots and changes: `"secret"` reads its value as
   * `"[redacted]"`, `"hidden"` leaves it out. The stricter of this and the form's setting wins.
   */
  agent?: "secret" | "hidden"
  /** Checks the value: an error message, or null. Called at submit, and on a change after an error. */
  validate?: (value: string, values: Readonly<Record<string, string>>) => string | null
}

/** @experimental */
interface FormProps extends RootProps {
  /** Whether every field is disabled: Tab skips them, they take no edits, and the form won't submit. */
  disabled?: boolean
  /** The fields, in Tab and value order. */
  fields?: readonly FormField[]
  /** The values by field name, controlled. */
  values?: Readonly<Record<string, string>>
  /** The values fields start with, when `values` isn't given. */
  defaultValues?: Readonly<Record<string, string>>
  /** Reasons: `input-change` or `imperative`. */
  onValuesChange?: (values: Record<string, string>, details: ChangeDetails) => void
  /** Called with every value, in field order, when the form is valid. */
  onSubmit?: (values: Record<string, string>, key: Key | null) => void
  /** Escape, while it's given. */
  onCancel?: (key: Key | null) => void
}

const NO_FIELDS: readonly FormField[] = []
const REQUIRED = "Required"
const PRIVACY = ["", "secret", "hidden"] as const

function privacyLevel(agent: "secret" | "hidden" | undefined) {
  return agent === "hidden" ? 2 : agent === "secret" ? 1 : 0
}

/** The stricter of a form's and one of its fields' settings for agents. */
function privacyOf(form: "secret" | "hidden" | undefined, field: "secret" | "hidden" | undefined) {
  return PRIVACY[Math.max(privacyLevel(form), privacyLevel(field))] || undefined
}

function check(field: FormField, given: Readonly<Record<string, string>>, value: string) {
  if (field.disabled) {
    return null
  }
  if (field.required && value.trim() === "") {
    return REQUIRED
  }
  return field.validate ? field.validate(value, given) : null
}

function createForm() {
  return definePrimitive({
    name: "form",
    state: () => ({
      /** The value of each field, stored while `values` isn't given. */
      values: new Map<string, Controllable<string>>(),
      /** Each field's error, by name. */
      errors: new Map<string, string>(),
      /** The part to focus as the next frame is drawn. */
      pendingFocus: "",
    }),
    api: (context: PrimitiveContext<FormProps>, state) => {
      function fields() {
        return context.props().fields ?? NO_FIELDS
      }
      function fieldOf(name: string) {
        return fields().find((field) => field.name === name)
      }
      function initialOf(name: string) {
        const props = context.props()
        return (
          props.values?.[name] ?? props.defaultValues?.[name] ?? fieldOf(name)?.defaultValue ?? ""
        )
      }
      function controlOf(name: string) {
        let control = state.values.get(name)
        if (!control) {
          control = controllable(
            context,
            name,
            (props) => props.values?.[name],
            initialOf(name),
            (props, value, details) => {
              const next = values()
              next[name] = value
              props.onValuesChange?.(order(next), details)
            },
            () => privacyOf(context.props().agent, fieldOf(name)?.agent),
          )
          state.values.set(name, control)
        }
        return control
      }
      function valueOf(name: string) {
        return controlOf(name).get()
      }
      function values() {
        const out: Record<string, string> = {}
        for (const field of fields()) {
          out[field.name] = valueOf(field.name)
        }
        return out
      }
      function order(given: Readonly<Record<string, string>>) {
        const out: Record<string, string> = {}
        for (const field of fields()) {
          out[field.name] = given[field.name] ?? ""
        }
        return out
      }
      /** Checks a field again after a change, once it has an error. */
      function recheck(name: string, value: string) {
        if (!state.errors.has(name)) {
          return
        }
        const field = fieldOf(name)
        const given = values()
        given[name] = value
        const message = field ? check(field, given, value) : null
        if (message) {
          state.errors.set(name, message)
        } else {
          state.errors.delete(name)
        }
        context.redraw()
      }
      function focusOf(name: string) {
        return `${context.id}:${name}/field`
      }
      function cancel(key: Key | null) {
        const done = context.props().onCancel
        if (!done) {
          return false
        }
        done(key)
        return true
      }
      function submit(key: Key | null) {
        if (context.props().disabled === true) {
          return false
        }
        const given = values()
        const errors = new Map<string, string>()
        for (const field of fields()) {
          const message = check(field, given, given[field.name] ?? "")
          if (message) {
            errors.set(field.name, message)
          }
        }
        state.errors = errors
        if (errors.size > 0) {
          const first = fields().find(
            (field) => errors.has(field.name) && !field.disabled && !field.readOnly,
          )
          if (first) {
            state.pendingFocus = focusOf(first.name)
          }
          context.redraw()
          return true
        }
        const done = context.props().onSubmit
        if (!done) {
          return false
        }
        done(given, key)
        return true
      }
      return {
        fields,
        /** Every value, in field order. */
        values,
        /** The value of a field. */
        value: valueOf,
        /** A field's error, or null. */
        error: (name: string) => state.errors.get(name) ?? null,
        /** Every error, in field order. */
        errors: () => {
          const out: Record<string, string> = {}
          for (const field of fields()) {
            const message = state.errors.get(field.name)
            if (message) {
              out[field.name] = message
            }
          }
          return out
        },
        /** Sets a field's value. False when there's no such field, the form is disabled, or the change was canceled. */
        setValue: (name: string, value: string) => {
          if (context.props().disabled === true) {
            return false
          }
          const field = fieldOf(name)
          if (!field || field.disabled || field.readOnly) {
            return false
          }
          const max = field.maxLength
          const next = max !== undefined ? value.slice(0, prefixEnd(value, max)) : value
          if (!controlOf(name).set(next, "imperative", null)) {
            return false
          }
          recheck(name, next)
          return true
        },
        /** Runs the change a field reported, and clears its error once the value is valid again. */
        change: (name: string, value: string, details: ChangeDetails) => {
          if (context.props().disabled === true) {
            details.cancel()
            return false
          }
          if (!controlOf(name).set(value, details.reason, details.key)) {
            details.cancel()
            return false
          }
          recheck(name, value)
          return true
        },
        /** Submits the form, as Enter does. True when it handled it, valid or not. */
        submit: (key: Key | null) => submit(key),
        /** Calls `onCancel`, as Escape does. False when there's no `onCancel`. */
        cancel,
        /** Whether any field takes keys, so the form itself stays out of the Tab order. */
        hasEditable: () =>
          context.props().disabled !== true &&
          fields().some((field) => field.disabled !== true && field.readOnly !== true),
      }
    },
    keys: (key, part) => {
      if (part.props.disabled === true) {
        return false
      }
      if (key.name === "escape" && !key.ctrl && !key.alt && part.props.onCancel) {
        return part.api.cancel(key)
      }
      if (key.name === "enter" && !key.ctrl && !key.alt && !key.shift && key.alone) {
        return part.api.submit(key)
      }
      return false
    },
    agent: (root) => {
      const state: Record<string, string | number | boolean | readonly string[]> = {}
      const listed: { value: string; label: string }[] = []
      for (const field of root.api.fields()) {
        const privacy = privacyOf(root.props.agent, field.agent)
        if (privacy === "hidden") {
          continue
        }
        state[field.name] = privacy === "secret" ? REDACTED : root.api.value(field.name)
        listed.push({ value: field.name, label: field.label ?? field.name })
      }
      return {
        state,
        items: listed,
        actions: {
          setValue: (args) => {
            if (root.props.disabled === true) {
              return "it is disabled"
            }
            const name = args[0] ?? ""
            const field = root.api.fields().find((candidate) => candidate.name === name)
            if (!field) {
              return `no field "${name}"`
            }
            if (field.disabled || field.readOnly) {
              return `"${name}" can't be edited`
            }
            root.api.setValue(name, args[1] ?? "")
            return ""
          },
          submit: () => {
            if (root.props.disabled === true) {
              return "it is disabled"
            }
            return root.api.submit(null) ? "" : "it has no onSubmit"
          },
          cancel: () => (root.api.cancel(null) ? "" : "it has no onCancel"),
        },
      }
    },
    slots: (slot, Root) => {
      const Content = slot("content", {
        focusable: (content) => content.props.disabled !== true && !content.api.hasEditable(),
        draw: (content) => {
          const frame = content.frame
          const theme = frame.theme
          const { x, columns } = content.rect
          const bottom = content.rect.y + content.rect.rows
          if (content.state.pendingFocus) {
            frame.focused = content.state.pendingFocus
            content.state.pendingFocus = ""
          }
          let y = content.rect.y
          for (const field of content.api.fields()) {
            if (y >= bottom) {
              break
            }
            const top = y
            const error = content.api.error(field.name)
            const agent = privacyOf(content.props.agent, field.agent)
            const disabled = content.props.disabled === true || field.disabled === true
            if (field.label !== undefined) {
              const at = text(
                frame,
                x,
                y,
                field.label,
                error ? theme.destructive : theme.muted,
                content.rect,
              )
              if (field.required) {
                text(frame, at, y, " *", theme.destructive, content.rect)
              }
              y++
            }
            const rows = field.type === "textarea" ? Math.max(1, field.rows ?? 3) : 1
            const rect = {
              x,
              y,
              columns,
              rows: Math.max(0, Math.min(rows, bottom - y)),
            }
            const message = error ?? field.description
            const status = {
              x,
              y: y + rows,
              columns,
              rows: Math.max(0, Math.min(1, bottom - y - rows)),
            }
            const shown = message !== undefined && status.rows > 0
            const props: InputProps = {
              id: `${content.core.id}:${field.name}`,
              label: field.label ?? field.name,
              agent,
              value: content.api.value(field.name),
              placeholder: field.placeholder,
              description: field.description,
              error: error ?? undefined,
              required: field.required,
              maxLength: field.maxLength,
              disabled,
              readOnly: field.readOnly,
              focusable: content.props.focusable === false ? false : undefined,
              onValueChange: (value: string, details: ChangeDetails) =>
                content.api.change(field.name, value, details),
              onSubmit: (_value: string, key: Key | null) => content.api.submit(key),
              onKey: (key: Key) =>
                key.name === "escape" && !key.ctrl && !key.alt ? content.api.cancel(key) : false,
            }
            if (field.type === "textarea") {
              const textarea: TextareaProps = {
                ...props,
                defaultValue: field.defaultValue,
                submitShortcut: "mod+enter",
              }
              Textarea.Root(frame, textarea, (root) => {
                Textarea.Field(root, rect)
                if (shown) {
                  Textarea.Message(root, status)
                }
              })
            } else {
              const input: InputProps = { ...props, defaultValue: field.defaultValue }
              Input.Root(frame, input, (root) => {
                Input.Field(root, rect)
                if (shown) {
                  Input.Message(root, status)
                }
              })
            }
            y += rows + (shown ? 1 : 0)
            if (agent === "hidden") {
              // A hidden field leaves no trace for agents, label row included.
              frame.privateParts.push({
                rect: { x, y: top, columns, rows: Math.min(bottom, y) - top },
                privacy: "hidden",
              })
            }
          }
        },
      })
      return { Root, Content }
    },
  })
}

type FormComponent = ReturnType<typeof createForm>

let formInstance: FormComponent | undefined

function formComponent(): FormComponent {
  return (formInstance ??= createForm())
}

/**
 * A form of labeled fields that submits once, validates on submit, and shows each error under its
 * field. Enter submits from a text field, Ctrl+Enter from a textarea, and Escape cancels while
 * `onCancel` is given. The first invalid field takes the focus.
 * @experimental
 */
const Form: FormComponent = {
  Root(...args: Parameters<FormComponent["Root"]>) {
    return formComponent().Root(...args)
  },
  Content(...args: Parameters<FormComponent["Content"]>) {
    return formComponent().Content(...args)
  },
}

export { Form, type FormField, type FormProps }
