import type { Frame } from "../app/frame.ts"
import { installFocusTransaction } from "./focus-transaction.ts"
import { cellText } from "../cells/cells.ts"
import {
  type AgentChange,
  type AgentEntry,
  type AgentValue,
  REDACTED,
  runAsAgent,
} from "../primitive/primitive.ts"

/**
 * An app an agent drives: `runApp`'s or `createTestApp`'s.
 * @experimental
 */
interface AgentApp {
  frame: Frame
  press: (shortcut: string) => void
  type: (text: string) => void
  screen: () => string[]
  settle: () => void
}

/**
 * One component as an agent sees it.
 * @experimental
 */
interface AgentComponent {
  /** What a step's `ref` takes: its id. Stable while it's drawn every frame. */
  ref: string
  /** The component, like `"listbox"`. */
  component: string
  /** Its `label` prop, or "". */
  label: string
  /** Its values, like `value` and `open`, and more it reports, like `placeholder`. */
  state: Record<string, AgentValue>
  /** The items it takes, like a listbox's. */
  items: readonly { value: string; label: string }[]
  /** The actions a step can run on it, besides `focus`, `press` and `type`. */
  actions: string[]
  /** Whether it has the keys. */
  focused: boolean
}

/**
 * The app as an agent sees it: its components, and the screen as text.
 * @experimental
 */
interface AgentSnapshot {
  components: AgentComponent[]
  /**
   * The screen, line by line, without trailing spaces: the cells under a secret part read as `#`,
   * and the cells under a hidden part read as spaces.
   */
  screen: string[]
}

/**
 * One step for `act`: a component's ref or label, and an action with its arguments. Every
 * component takes `focus`, `press` with shortcuts like `"enter"`, and `type` with text; a step
 * with no ref presses or types into whatever has the keys.
 * @experimental
 */
interface AgentStep {
  ref: string
  action: string
  args: readonly string[]
}

/**
 * A step resolved to its component, for `allow` to decide.
 * @experimental
 */
interface AgentAction {
  ref: string
  component: string
  label: string
  action: string
  args: readonly string[]
}

/**
 * What `act` did: whether every step ran, the changes they made, and the app after.
 * @experimental
 */
interface AgentResult {
  ok: boolean
  /** Why the step that failed didn't run, or "". Steps after it don't run. */
  error: string
  /** The changes the steps made, as the components' change callbacks heard them. */
  changes: AgentChange[]
  snapshot: AgentSnapshot
}

const MASK = "#"
const BUILT_IN = ["focus", "press", "type"]

/**
 * The screen as text, with the cells under a secret part masked and the cells under a hidden part
 * blanked. Only the snapshot is changed; the app's own screen keeps what it draws.
 */
function screenFor(frame: Frame) {
  const { cells, privateParts } = frame
  const { columns, rows } = cells
  const privacy = new Uint8Array(columns * rows)
  for (const part of privateParts) {
    const level = part.privacy === "hidden" ? 2 : 1
    // Outward, then clipped to the screen: cover every cell the rect touches.
    const left = Math.max(0, Math.floor(part.rect.x))
    let top = Math.max(0, Math.floor(part.rect.y))
    const right = Math.min(columns, Math.ceil(part.rect.x + part.rect.columns))
    let bottom = Math.min(rows, Math.ceil(part.rect.y + part.rect.rows))
    // The renderer starts at `y | 0` and draws each row at `y + row`, so a negative fraction can
    // draw rows that the rounded rect ends above.
    const count = Math.max(1, Math.ceil(part.rect.rows))
    const first = part.rect.y | 0
    const last = (part.rect.y + count - 1) | 0
    if (last >= 0 && first < rows) {
      top = Math.min(top, Math.max(0, first))
      bottom = Math.max(bottom, Math.min(rows, last + 1))
    }
    for (let y = top; y < bottom; y++) {
      const row = y * columns
      for (let x = left; x < right; x++) {
        const at = row + x
        if (level > (privacy[at] ?? 0)) {
          privacy[at] = level
        }
      }
    }
  }
  const lines: string[] = []
  for (let y = 0; y < rows; y++) {
    let line = ""
    const row = y * columns
    for (let x = 0; x < columns; x++) {
      const at = row + x
      const width = cells.widths[at] ?? 1
      if (width === 0) {
        continue
      }
      // A wide character is one glyph over two cells: any private cell under it covers it whole.
      let level = privacy[at] ?? 0
      for (let step = 1; step < width && x + step < columns; step++) {
        const inside = privacy[at + step] ?? 0
        if (inside > level) {
          level = inside
        }
      }
      if (level === 2) {
        line += " ".repeat(width)
      } else if (level === 1) {
        line += MASK.repeat(width)
      } else {
        line += cellText(cells, at)
      }
    }
    lines.push(line.trimEnd())
  }
  return lines
}

function redact(state: Record<string, AgentValue>) {
  const out: Record<string, AgentValue> = {}
  for (const name of Object.keys(state)) {
    out[name] = REDACTED
  }
  return out
}

function actionFor(entry: AgentEntry, step: AgentStep): AgentAction {
  return {
    ref: entry.ref,
    component: entry.component,
    label: entry.label,
    action: step.action,
    args: step.args,
  }
}

function describe(entry: AgentEntry, focused: string): AgentComponent {
  const description = entry.describe()
  return {
    ref: entry.ref,
    component: entry.component,
    label: entry.label,
    state: entry.secret ? redact(description.state) : description.state,
    items: entry.secret ? [] : description.items,
    actions: Object.keys(description.actions),
    focused: entry.ref === focused,
  }
}

/**
 * The app's components for an AI agent, as two methods that are also its tools, with the same
 * names, input and output as `agentTools`: `snapshot` lists what's drawn with its state, and
 * `act` runs steps through each component's own actions or its keys. Every change reports the
 * source `"agent"` to the component's change callback, so the app can tell, and `allow` can
 * refuse a step before it runs. Components drawn with `agent: "hidden"` aren't listed, and the
 * values of ones with `agent: "secret"` read `"[redacted]"`. In a snapshot's `screen`, the cells
 * under a secret part read as `#`, and the cells under a hidden part read as spaces.
 *
 * @example
 * const agent = createAgent(app)
 * agent.snapshot().components // [{ ref: "files", component: "listbox", state: { value: "" }, ... }]
 * agent.act({ steps: [{ ref: "files", action: "select", args: ["README.md"] }] })
 * @experimental
 */
function createAgent(app: AgentApp, options: { allow?: (action: AgentAction) => boolean } = {}) {
  installFocusTransaction(app.frame)
  function entries() {
    app.settle()
    return app.frame.agents
  }

  /** The root of the part with the keys now, from the parts the frame draws. */
  function focusedRoot() {
    const part = app.frame.focusables.find((item) => item.id === app.frame.focused)
    return part ? part.root : ""
  }

  function snapshot(): AgentSnapshot {
    const list = entries()
    const focused = focusedRoot()
    return {
      components: list.map((entry) => describe(entry, focused)),
      screen: screenFor(app.frame),
    }
  }

  function find(ref: string) {
    const list = entries()
    return (
      list.find((entry) => entry.ref === ref) ?? list.find((entry) => entry.label === ref) ?? null
    )
  }

  /**
   * The component a step names, by its ref or label. "ambiguous" when a ref and a label, or two
   * labels, name different components.
   */
  function resolve(ref: string) {
    const list = entries()
    const exact = list.filter((entry) => entry.ref === ref)
    const labels = list.filter((entry) => entry.label === ref)
    if (exact.length > 1 || labels.length > 1) {
      return "ambiguous"
    }
    const byRef = exact[0]
    if (byRef) {
      return labels.some((entry) => entry.ref !== byRef.ref) ? "ambiguous" : byRef
    }
    return labels[0] ?? null
  }

  /**
   * Moves the focus to a component's own part: a part id that matches another component's ref
   * never shadows it.
   */
  function focus(entry: AgentEntry) {
    if (!app.frame.focusComponent(entry.ref)) {
      return `${entry.ref} takes no keys`
    }
    app.settle()
    return ""
  }

  function keys(step: AgentStep) {
    if (step.action === "press") {
      for (const shortcut of step.args) {
        app.press(shortcut)
      }
      return ""
    }
    if (step.action === "type") {
      app.type(step.args.join(""))
      return ""
    }
    return `"${step.action}" needs a ref`
  }

  /**
   * Whether the root that has the keys may receive this step's keys. A root the agent doesn't
   * list, like a hidden component, isn't in the policy's component list, so its ref and an empty
   * component are passed to `allow`, which must allow it by ref.
   */
  function permitted(root: string, step: AgentStep, approved: Set<string>) {
    if (approved.has(root)) {
      return true
    }
    if (!options.allow) {
      approved.add(root)
      return true
    }
    const listed = app.frame.agents.find((entry) => entry.ref === root)
    const allowed = options.allow({
      ref: root,
      component: listed ? listed.component : "",
      label: listed ? listed.label : "",
      action: step.action,
      args: step.args,
    })
    if (allowed) {
      approved.add(root)
    }
    return allowed
  }

  /** The policy for one step, with each root's answer kept so it is asked once. */
  function approver(step: AgentStep, entry: AgentEntry | null) {
    const approved = new Set<string>(entry ? [entry.ref] : [])
    const decided = new Map<string, boolean>()
    return (root: string) => {
      if (entry && root === entry.ref) {
        return true
      }
      const known = decided.get(root)
      if (known !== undefined) {
        return known
      }
      const allowed = permitted(root, step, approved)
      decided.set(root, allowed)
      return allowed
    }
  }

  /** Delivers a step's keys one at a time, judging the component that takes each one. */
  function deliver(step: AgentStep, mayTake: (root: string) => boolean) {
    // A dialog's own keys run before the focused part, so a key's route is judged by the same
    // step policy: a component the step doesn't allow doesn't see the key first.
    const outer = app.frame.keysFirstAllowed
    app.frame.keysFirstAllowed = mayTake
    try {
      if (step.action === "type") {
        for (const char of step.args.join("")) {
          if (!mayTake(focusedRoot())) {
            return "refused"
          }
          app.type(char)
          app.settle()
        }
        return ""
      }
      for (const shortcut of step.args) {
        const name = shortcut.split("+").pop() ?? ""
        if (name === "focus" || name === "blur") {
          return `not a key an agent can press: "${shortcut}"`
        }
        if (!mayTake(focusedRoot())) {
          return "refused"
        }
        app.press(shortcut)
        app.settle()
      }
      return ""
    } finally {
      app.frame.keysFirstAllowed = outer
    }
  }

  function runHeld(step: AgentStep, entry: AgentEntry | null, mayTake: (root: string) => boolean) {
    if (!step.ref) {
      return step.action === "press" || step.action === "type" ? deliver(step, mayTake) : keys(step)
    }
    if (!entry) {
      return `no component "${step.ref}"`
    }
    if (BUILT_IN.includes(step.action)) {
      const focused = focus(entry)
      if (focused) {
        return focused
      }
      return step.action === "focus" ? "" : deliver(step, mayTake)
    }
    const actions = entry.describe().actions
    const call = actions[step.action]
    if (!call) {
      return `${entry.component} has no action "${step.action}"; it has ${[...Object.keys(actions), ...BUILT_IN].join(", ")}`
    }
    const error = call(step.args)
    app.settle()
    return error
  }

  /** Runs one step as a focus transaction: callbacks stay queued until the policy checks them. */
  function transact(step: AgentStep, entry: AgentEntry | null, mayTake: (root: string) => boolean) {
    app.frame.beginFocusTransaction()
    let error = ""
    try {
      error = runHeld(step, entry, mayTake)
    } catch (failure) {
      app.frame.endFocusTransaction(mayTake, app.settle)
      throw failure
    }
    return app.frame.endFocusTransaction(mayTake, app.settle) ? error : "refused"
  }

  function run(step: AgentStep) {
    if (!step.ref) {
      const allowed =
        options.allow?.({
          ref: "",
          component: "",
          label: "",
          action: step.action,
          args: step.args,
        }) ?? true
      if (!allowed) {
        return "refused"
      }
      return transact(step, null, approver(step, null))
    }
    const entry = resolve(step.ref)
    if (entry === "ambiguous") {
      return `ambiguous "${step.ref}"`
    }
    if (!entry) {
      return `no component "${step.ref}"`
    }
    const action = actionFor(entry, step)
    if (options.allow && !options.allow(action)) {
      return "refused"
    }
    return transact(step, entry, approver(step, entry))
  }

  function act(input: { steps: readonly AgentStep[] }): AgentResult {
    const changes: AgentChange[] = []
    let error = ""
    for (const step of input.steps) {
      const result = runAsAgent(() => run(step))
      for (const change of result.changes) {
        const entry = find(change.ref)
        const secret = entry?.secret === true || result.secrets.has(change)
        changes.push({
          ref: change.ref,
          key: change.key,
          value: secret ? REDACTED : change.value,
        })
      }
      if (result.error) {
        error = `${step.ref || "keys"} ${step.action}: ${result.error}`
        break
      }
    }
    return { ok: error === "", error, changes, snapshot: snapshot() }
  }

  return { act, snapshot }
}

/**
 * `snapshot` and `act` as tools for a model: names, descriptions and input schemas. Run a call
 * with the agent's method of the same name.
 * @experimental
 */
interface ToolSchema {
  type: string
  properties?: Record<string, ToolSchema>
  items?: ToolSchema
  required?: readonly string[]
  additionalProperties?: boolean
}

interface AgentTool {
  name: string
  description: string
  inputSchema: ToolSchema
}

const agentTools: AgentTool[] = [
  {
    name: "snapshot",
    description:
      "Lists the terminal app's components with their state, items and actions, and the screen as text.",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
  },
  {
    name: "act",
    description:
      "Runs steps in order, each on a component by its ref or label: one of its actions, or focus, press (shortcuts like enter, down, ctrl+k) or type (text). A step with no ref presses or types into whatever has the keys. Stops at the first step that fails, and returns the changes and a new snapshot.",
    inputSchema: {
      type: "object",
      properties: {
        steps: {
          type: "array",
          items: {
            type: "object",
            properties: {
              ref: { type: "string" },
              action: { type: "string" },
              args: { type: "array", items: { type: "string" } },
            },
            required: ["ref", "action", "args"],
            additionalProperties: false,
          },
        },
      },
      required: ["steps"],
      additionalProperties: false,
    },
  },
]

export {
  type AgentAction,
  type AgentApp,
  type AgentChange,
  type AgentComponent,
  type AgentResult,
  type AgentSnapshot,
  type AgentStep,
  agentTools,
  createAgent,
}
