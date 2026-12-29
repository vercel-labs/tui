import assert from "node:assert/strict"
import { test } from "node:test"
import { agentTools, createAgent } from "../src/agent/agent.ts"
import {
  Button,
  capturePointer,
  type ChangeSource,
  createDrag,
  createTestApp,
  definePrimitive,
  Dialog,
  type Frame,
  Input,
  Listbox,
  split,
  text,
} from "../src/index.ts"

const files = [
  { value: "readme", label: "README.md" },
  { value: "license", label: "LICENSE" },
  { value: "package", label: "package.json" },
]

function setup() {
  const state = { query: "", file: "", confirming: false, token: "secret-value" }
  const sources: ChangeSource[] = []
  function view(frame: Frame) {
    const [top, middle, bottom] = split(frame.rect, "rows", [1, -1, 1])
    Input.Root(
      frame,
      {
        id: "search",
        label: "Search",
        value: state.query,
        placeholder: "Filter",
        onValueChange: (value, details) => {
          state.query = value
          sources.push(details.source)
        },
      },
      (root) => Input.Field(root, top),
    )
    Listbox.Root(
      frame,
      {
        id: "files",
        label: "Files",
        items: files.filter((file) => file.label.toLowerCase().includes(state.query)),
        value: state.file,
        onValueChange: (value, details) => {
          state.file = value
          sources.push(details.source)
        },
      },
      (root) => Listbox.Content(root, middle),
    )
    Input.Root(
      frame,
      {
        id: "token",
        agent: "secret",
        value: state.token,
        onValueChange: (value) => (state.token = value),
      },
      (root) => Input.Field(root, bottom),
    )
    Input.Root(frame, { id: "internal", agent: "hidden" }, (root) => Input.Field(root, bottom))
    Dialog.Root(
      frame,
      {
        id: "confirm",
        open: state.confirming,
        title: "Delete?",
        onOpenChange: (open) => (state.confirming = open),
      },
      (root) => Dialog.Content(root, { x: 2, y: 1, columns: 20, rows: 3 }),
    )
  }
  const app = createTestApp({ columns: 30, rows: 6, view })
  return { app, state, sources }
}

test("a snapshot lists the components with their state, items and actions", () => {
  const { app } = setup()
  const { components, screen } = createAgent(app).snapshot()
  assert.deepEqual(
    components.map((component) => component.ref),
    ["search", "files", "token", "confirm"],
    "a hidden component is left out",
  )
  const list = components[1]
  assert.equal(list.component, "listbox")
  assert.equal(list.label, "Files")
  assert.deepEqual(list.state, {
    value: "",
    highlighted: "readme",
    selectedValues: [],
    selectionMode: "single",
    disabled: false,
  })
  assert.deepEqual(list.items, files)
  assert.deepEqual(list.actions, ["select", "toggle", "highlight"])
  assert.equal(components[0].focused, true)
  assert.equal(screen[1], " README.md")
})

test("a secret component's values read redacted", () => {
  const { app } = setup()
  const agent = createAgent(app)
  const token = agent.snapshot().components[2]
  assert.deepEqual(token.state, { value: "[redacted]", placeholder: "[redacted]" })
  const result = agent.act({ steps: [{ ref: "token", action: "setValue", args: ["other"] }] })
  assert.equal(result.ok, true)
  assert.deepEqual(result.changes, [{ ref: "token", key: "value", value: "[redacted]" }])
})

test("a snapshot masks secret text and blanks hidden text, while the screen keeps it", () => {
  const app = createTestApp({
    columns: 20,
    rows: 4,
    view: (frame: Frame) => {
      Input.Root(frame, { id: "public", defaultValue: "public" }, (root) =>
        Input.Field(root, { x: 0, y: 0, columns: 20, rows: 1 }),
      )
      Input.Root(frame, { id: "secret", agent: "secret", defaultValue: "s3cret" }, (root) =>
        Input.Field(root, { x: 0, y: 1, columns: 8, rows: 1 }),
      )
      Input.Root(frame, { id: "hidden", agent: "hidden", defaultValue: "gone" }, (root) =>
        Input.Field(root, { x: 0, y: 2, columns: 6, rows: 1 }),
      )
    },
  })
  const { screen } = createAgent(app).snapshot()
  assert.equal(screen[0], "public")
  assert.equal(screen[1], "########")
  assert.equal(screen[2], "")
  assert.equal(JSON.stringify(screen).includes("s3cret"), false)
  assert.equal(JSON.stringify(screen).includes("gone"), false)
  assert.deepEqual(app.screen().slice(0, 3), ["public", "s3cret", "gone"])
})

test("a snapshot rounds a secret part's fractional rect out to whole cells", () => {
  const app = createTestApp({
    columns: 12,
    rows: 2,
    view: (frame: Frame) =>
      Input.Root(frame, { id: "secret", agent: "secret", defaultValue: "s3cret" }, (root) =>
        Input.Field(root, { x: 0.5, y: 0.25, columns: 7, rows: 0.25 }),
      ),
  })
  const { screen } = createAgent(app).snapshot()
  assert.equal(screen[0], "########", "the cell it starts in and the half cell after it")
  assert.equal(JSON.stringify(screen).includes("s3cret"), false)
  assert.equal(app.screen()[0], "s3cret")
})

test("a snapshot covers the row a negative fractional origin draws", () => {
  const app = createTestApp({
    columns: 12,
    rows: 2,
    view: (frame: Frame) =>
      Input.Root(frame, { id: "secret", agent: "secret", defaultValue: "s3cret" }, (root) =>
        Input.Field(root, { x: -0.5, y: -0.5, columns: 7, rows: 0.25 }),
      ),
  })
  const { screen } = createAgent(app).snapshot()
  assert.equal(screen[0], "#######", "the renderer draws row 0, so row 0 is private")
  assert.equal(JSON.stringify(screen).includes("s3cret"), false)
  assert.equal(app.screen()[0], "s3cret")
})

test("a private cell beside a wide character masks or blanks the whole character", () => {
  const app = createTestApp({
    columns: 10,
    rows: 2,
    view: (frame: Frame) => {
      text(frame, 0, 0, "漢x")
      text(frame, 0, 1, "漢x")
      Input.Root(frame, { id: "hidden", agent: "hidden" }, (root) =>
        Input.Field(root, { x: 1, y: 0, columns: 1, rows: 1 }),
      )
      Input.Root(frame, { id: "secret", agent: "secret" }, (root) =>
        Input.Field(root, { x: 1, y: 1, columns: 1, rows: 1 }),
      )
    },
  })
  const { screen } = createAgent(app).snapshot()
  assert.equal(screen[0], "  x", "a hidden second cell blanks the whole character")
  assert.equal(screen[1], "##x", "a secret second cell masks the whole character")
  assert.deepEqual(app.screen().slice(0, 2), ["漢x", "漢x"])
})

test("act runs steps through actions and keys, and its changes report the agent", () => {
  const { app, state, sources } = setup()
  const result = createAgent(app).act({
    steps: [
      { ref: "Search", action: "type", args: ["e"] },
      { ref: "files", action: "press", args: ["down", "enter"] },
    ],
  })
  assert.equal(result.ok, true, result.error)
  assert.equal(state.query, "e")
  assert.equal(state.file, "license")
  assert.deepEqual(result.changes.at(-1), { ref: "files", key: "value", value: "license" })
  assert.ok(sources.every((source) => source === "agent"))
  assert.equal(result.snapshot.components.find((c) => c.ref === "files")?.focused, true)
})

test("a step that can't run says why, and the steps after it don't run", () => {
  const { app, state } = setup()
  const agent = createAgent(app)
  const result = agent.act({
    steps: [
      { ref: "files", action: "select", args: ["nothing"] },
      { ref: "files", action: "select", args: ["license"] },
    ],
  })
  assert.equal(result.ok, false)
  assert.equal(result.error, 'files select: no item "nothing"')
  assert.equal(state.file, "")
  assert.match(
    agent.act({ steps: [{ ref: "files", action: "explode", args: [] }] }).error,
    /listbox has no action "explode"; it has select, toggle, highlight, focus, press, type/,
  )
  assert.equal(
    agent.act({ steps: [{ ref: "nowhere", action: "focus", args: [] }] }).error,
    'nowhere focus: no component "nowhere"',
  )
})

test("allow can refuse a step before it runs", () => {
  const { app, state } = setup()
  const agent = createAgent(app, { allow: (action) => action.component !== "dialog" })
  const result = agent.act({ steps: [{ ref: "confirm", action: "open", args: [] }] })
  assert.equal(result.error, "confirm open: refused")
  assert.equal(state.confirming, false)
})

test("an agent opens and closes a dialog like a person does", () => {
  const { app, state } = setup()
  const agent = createAgent(app)
  assert.equal(agent.act({ steps: [{ ref: "confirm", action: "open", args: [] }] }).ok, true)
  assert.equal(state.confirming, true)
  assert.equal(app.screen()[1], " R╭ Delete? ─────────╮")
  const closed = agent.act({ steps: [{ ref: "", action: "press", args: ["escape"] }] })
  assert.deepEqual(closed.changes, [{ ref: "confirm", key: "open", value: false }])
  assert.equal(state.confirming, false)
})

test("the tools are snapshot and act", () => {
  assert.deepEqual(
    agentTools.map((tool) => tool.name),
    ["snapshot", "act"],
  )
})

test("a component ref that matches another component's part id never delegates to it", () => {
  const state = { allowed: "", denied: "" }
  const app = createTestApp({
    columns: 20,
    rows: 2,
    view: (frame) => {
      const [top, bottom] = split(frame.rect, "rows", [1, -1])
      // The denied component's part id is "safe/field".
      Input.Root(
        frame,
        {
          id: "safe",
          label: "Denied",
          value: state.denied,
          onValueChange: (value) => (state.denied = value),
        },
        (root) => Input.Field(root, top),
      )
      // Its id is the denied component's part id.
      Input.Root(
        frame,
        {
          id: "safe/field",
          label: "Allowed",
          value: state.allowed,
          onValueChange: (value) => (state.allowed = value),
        },
        (root) => Input.Field(root, bottom),
      )
    },
  })
  const agent = createAgent(app, { allow: (action) => action.ref !== "safe" })
  const result = agent.act({ steps: [{ ref: "safe/field", action: "type", args: ["ok"] }] })
  assert.equal(result.ok, true, result.error)
  assert.equal(state.allowed, "ok")
  assert.equal(state.denied, "")
  assert.equal(app.focused(), "safe/field/field")
})

test("an agent rejects a name that matches two components", () => {
  const values = { one: "", two: "" }
  const app = createTestApp({
    columns: 20,
    rows: 2,
    view: (frame) => {
      const [top, bottom] = split(frame.rect, "rows", [1, -1])
      Input.Root(
        frame,
        {
          id: "one",
          label: "Field",
          value: values.one,
          onValueChange: (value) => (values.one = value),
        },
        (root) => Input.Field(root, top),
      )
      Input.Root(
        frame,
        {
          id: "two",
          label: "Field",
          value: values.two,
          onValueChange: (value) => (values.two = value),
        },
        (root) => Input.Field(root, bottom),
      )
    },
  })
  const result = createAgent(app).act({
    steps: [{ ref: "Field", action: "type", args: ["x"] }],
  })
  assert.equal(result.ok, false)
  assert.equal(result.error, 'Field type: ambiguous "Field"')
  assert.deepEqual(values, { one: "", two: "" })
})

test("type checks the receiving component before each character", () => {
  const state = { allowed: "", denied: "" }
  const app = createTestApp({
    columns: 24,
    rows: 2,
    view: (frame) => {
      const [top, bottom] = split(frame.rect, "rows", [1, -1])
      Input.Root(
        frame,
        {
          id: "allowed",
          label: "Allowed",
          value: state.allowed,
          onValueChange: (value) => {
            state.allowed = value
            if (value) {
              frame.focus("denied")
            }
          },
        },
        (root) => Input.Field(root, top),
      )
      Input.Root(
        frame,
        {
          id: "denied",
          label: "Denied",
          value: state.denied,
          onValueChange: (value) => (state.denied = value),
        },
        (root) => Input.Field(root, bottom),
      )
    },
  })
  const result = createAgent(app, { allow: (action) => action.ref !== "denied" }).act({
    steps: [{ ref: "allowed", action: "type", args: ["ab"] }],
  })
  assert.equal(result.ok, false)
  assert.equal(result.error, "allowed type: refused")
  assert.deepEqual(state, { allowed: "a", denied: "" })
})

test("press checks the receiving component before each shortcut", () => {
  const state = { allowed: "", denied: "" }
  const app = createTestApp({
    columns: 20,
    rows: 2,
    view: (frame) => {
      const [top, bottom] = split(frame.rect, "rows", [1, -1])
      Input.Root(
        frame,
        { id: "allowed", value: state.allowed, onValueChange: (value) => (state.allowed = value) },
        (root) => Input.Field(root, top),
      )
      Input.Root(
        frame,
        { id: "denied", value: state.denied, onValueChange: (value) => (state.denied = value) },
        (root) => Input.Field(root, bottom),
      )
    },
  })
  const result = createAgent(app, { allow: (action) => action.ref !== "denied" }).act({
    steps: [{ ref: "allowed", action: "press", args: ["tab", "x"] }],
  })
  assert.equal(result.ok, false)
  assert.equal(result.error, "allowed press: refused")
  assert.deepEqual(state, { allowed: "", denied: "" })
  assert.equal(app.focused(), "allowed/field")
})

test("a hidden component that takes the keys is denied unless the policy allows it", () => {
  const state = { allowed: "", denied: "" }
  const app = createTestApp({
    columns: 20,
    rows: 3,
    view: (frame) => {
      const [first, second, third] = split(frame.rect, "rows", [1, 1, -1])
      Input.Root(frame, { id: "start" }, (root) => Input.Field(root, first))
      Input.Root(
        frame,
        {
          id: "allowed",
          value: state.allowed,
          onValueChange: (value) => (state.allowed = value),
          onFocus: () => frame.focus("denied"),
        },
        (root) => Input.Field(root, second),
      )
      Input.Root(
        frame,
        {
          id: "denied",
          agent: "hidden",
          value: state.denied,
          onValueChange: (value) => (state.denied = value),
        },
        (root) => Input.Field(root, third),
      )
    },
  })
  const calls: string[] = []
  const result = createAgent(app, {
    allow: (action) => {
      calls.push(action.ref)
      return action.ref !== "denied"
    },
  }).act({ steps: [{ ref: "allowed", action: "type", args: ["x"] }] })
  assert.equal(result.ok, false)
  assert.equal(result.error, "allowed type: refused")
  assert.deepEqual(state, { allowed: "x", denied: "" })
  assert.deepEqual(calls, ["allowed", "start", "denied"])
})

test("a focus step refuses when its onFocus redirects to a denied component", () => {
  let deniedFocus = 0
  const state = { allowed: "", denied: "" }
  const app = createTestApp({
    columns: 20,
    rows: 3,
    view: (frame) => {
      const [first, second, third] = split(frame.rect, "rows", [1, 1, -1])
      Input.Root(frame, { id: "start" }, (root) => Input.Field(root, first))
      Input.Root(
        frame,
        {
          id: "allowed",
          value: state.allowed,
          onValueChange: (value) => (state.allowed = value),
          onFocus: () => frame.focus("denied"),
        },
        (root) => Input.Field(root, second),
      )
      Input.Root(
        frame,
        {
          id: "denied",
          agent: "hidden",
          value: state.denied,
          onValueChange: (value) => (state.denied = value),
          onFocus: () => {
            deniedFocus++
            state.denied = "focused"
          },
        },
        (root) => Input.Field(root, third),
      )
    },
  })
  assert.equal(app.focused(), "start/field")
  const result = createAgent(app, { allow: (action) => action.ref !== "denied" }).act({
    steps: [{ ref: "allowed", action: "focus", args: [] }],
  })
  assert.equal(result.ok, false)
  assert.equal(result.error, "allowed focus: refused")
  assert.equal(deniedFocus, 0)
  assert.equal(state.denied, "")
  assert.equal(app.focused(), "start/field")
})

test("a step with no ref checks the receiver before each key", () => {
  const state = { allowed: "", denied: "" }
  const app = createTestApp({
    columns: 24,
    rows: 2,
    view: (frame) => {
      const [top, bottom] = split(frame.rect, "rows", [1, -1])
      Input.Root(
        frame,
        {
          id: "allowed",
          value: state.allowed,
          onValueChange: (value) => {
            state.allowed = value
            if (value) {
              frame.focus("denied")
            }
          },
        },
        (root) => Input.Field(root, top),
      )
      Input.Root(
        frame,
        {
          id: "denied",
          value: state.denied,
          onValueChange: (value) => (state.denied = value),
        },
        (root) => Input.Field(root, bottom),
      )
    },
  })
  const calls: string[] = []
  const result = createAgent(app, {
    allow: (action) => {
      calls.push(action.ref)
      return action.ref !== "denied"
    },
  }).act({ steps: [{ ref: "", action: "type", args: ["ab"] }] })
  assert.equal(result.ok, false)
  assert.equal(result.error, "keys type: refused")
  assert.deepEqual(state, { allowed: "a", denied: "" })
  assert.deepEqual(calls, ["", "allowed", "denied"])
})

test("a focus step refuses an app.focus redirect to a visible component", () => {
  let deniedFocus = 0
  const app = createTestApp({
    columns: 20,
    rows: 3,
    view: (frame) => {
      const [first, second, third] = split(frame.rect, "rows", [1, 1, -1])
      Input.Root(frame, { id: "start" }, (root) => Input.Field(root, first))
      Input.Root(frame, { id: "allowed", onFocus: () => app.focus("denied") }, (root) =>
        Input.Field(root, second),
      )
      Input.Root(
        frame,
        {
          id: "denied",
          onFocus: () => {
            deniedFocus++
          },
        },
        (root) => Input.Field(root, third),
      )
    },
  })
  const result = createAgent(app, { allow: (action) => action.ref !== "denied" }).act({
    steps: [{ ref: "allowed", action: "focus", args: [] }],
  })
  assert.equal(result.ok, false)
  assert.equal(result.error, "allowed focus: refused")
  assert.equal(deniedFocus, 0)
  assert.equal(app.focused(), "start/field")
})

test("a focus step refuses an app.focus redirect to a hidden component", () => {
  let deniedFocus = 0
  const state = { denied: "" }
  const app = createTestApp({
    columns: 20,
    rows: 3,
    view: (frame) => {
      const [first, second, third] = split(frame.rect, "rows", [1, 1, -1])
      Input.Root(frame, { id: "start" }, (root) => Input.Field(root, first))
      Input.Root(frame, { id: "allowed", onFocus: () => app.focus("denied") }, (root) =>
        Input.Field(root, second),
      )
      Input.Root(
        frame,
        {
          id: "denied",
          agent: "hidden",
          value: state.denied,
          onValueChange: (value) => (state.denied = value),
          onFocus: () => {
            deniedFocus++
            state.denied = "focused"
          },
        },
        (root) => Input.Field(root, third),
      )
    },
  })
  const result = createAgent(app, { allow: (action) => action.ref !== "denied" }).act({
    steps: [{ ref: "allowed", action: "focus", args: [] }],
  })
  assert.equal(result.ok, false)
  assert.equal(result.error, "allowed focus: refused")
  assert.equal(deniedFocus, 0)
  assert.equal(state.denied, "")
  assert.equal(app.focused(), "start/field")
})

test("a focus step follows a two-hop redirect and refuses the denied end", () => {
  let middleFocus = 0
  let deniedFocus = 0
  const app = createTestApp({
    columns: 20,
    rows: 4,
    view: (frame) => {
      const [first, second, third, fourth] = split(frame.rect, "rows", [1, 1, 1, -1])
      Input.Root(frame, { id: "start" }, (root) => Input.Field(root, first))
      Input.Root(frame, { id: "allowed", onFocus: () => app.focus("middle") }, (root) =>
        Input.Field(root, second),
      )
      Input.Root(
        frame,
        {
          id: "middle",
          onFocus: () => {
            middleFocus++
            app.focus("denied")
          },
        },
        (root) => Input.Field(root, third),
      )
      Input.Root(
        frame,
        {
          id: "denied",
          onFocus: () => {
            deniedFocus++
          },
        },
        (root) => Input.Field(root, fourth),
      )
    },
  })
  const result = createAgent(app, { allow: (action) => action.ref !== "denied" }).act({
    steps: [{ ref: "allowed", action: "focus", args: [] }],
  })
  assert.equal(result.ok, false)
  assert.equal(result.error, "allowed focus: refused")
  assert.equal(middleFocus, 1)
  assert.equal(deniedFocus, 0)
  assert.equal(app.focused(), "start/field")
})

function drawRedirect(move: "frame" | "app", hidden: boolean) {
  let deniedFocus = 0
  const state = { denied: "" }
  const app = createTestApp({
    columns: 20,
    rows: 3,
    view: (frame) => {
      const [first, second, third] = split(frame.rect, "rows", [1, 1, -1])
      Input.Root(frame, { id: "start" }, (root) => Input.Field(root, first))
      Input.Root(frame, { id: "allowed" }, (root) => Input.Field(root, second))
      Input.Root(
        frame,
        {
          id: "denied",
          agent: hidden ? "hidden" : undefined,
          value: state.denied,
          onValueChange: (value) => (state.denied = value),
          onFocus: () => {
            deniedFocus++
            state.denied = "focused"
          },
        },
        (root) => Input.Field(root, third),
      )
      if (frame.focused === "allowed/field") {
        if (move === "frame") {
          frame.focus("denied")
        } else {
          app.focus("denied")
        }
      }
    },
  })
  const result = createAgent(app, { allow: (action) => action.ref !== "denied" }).act({
    steps: [{ ref: "allowed", action: "focus", args: [] }],
  })
  return { app, result, state, deniedFocus }
}

for (const move of ["frame", "app"] as const) {
  for (const hidden of [false, true]) {
    test(`a focus step refuses a draw-time ${move}.focus redirect (${hidden ? "hidden" : "visible"})`, () => {
      const { app, result, state, deniedFocus } = drawRedirect(move, hidden)
      assert.equal(result.ok, false)
      assert.equal(result.error, "allowed focus: refused")
      assert.equal(deniedFocus, 0)
      assert.equal(state.denied, "")
      assert.equal(app.focused(), "start/field")
    })
  }
}

test("a focus step follows exactly eight redirect callbacks", () => {
  const focusedCounts: number[] = Array.from({ length: 10 }, () => 0)
  let deniedFocus = 0
  const app = createTestApp({
    columns: 20,
    rows: 12,
    view: (frame) => {
      Input.Root(frame, { id: "start" }, (root) =>
        Input.Field(root, { ...frame.rect, y: 0, rows: 1 }),
      )
      for (let index = 0; index < 10; index++) {
        Input.Root(
          frame,
          {
            id: `a${index}`,
            onFocus: () => {
              focusedCounts[index]++
              app.focus(index < 9 ? `a${index + 1}` : "denied")
            },
          },
          (root) => Input.Field(root, { ...frame.rect, y: index + 1, rows: 1 }),
        )
      }
      Input.Root(
        frame,
        {
          id: "denied",
          onFocus: () => {
            deniedFocus++
          },
        },
        (root) => Input.Field(root, { ...frame.rect, y: 11, rows: 1 }),
      )
    },
  })
  const result = createAgent(app, { allow: (action) => action.ref !== "denied" }).act({
    steps: [{ ref: "a0", action: "focus", args: [] }],
  })
  assert.equal(result.ok, false)
  assert.equal(result.error, "a0 focus: refused")
  // Eight redirects run: a0 through a7. a8 and the denied end are never delivered.
  assert.deepEqual(focusedCounts, [1, 1, 1, 1, 1, 1, 1, 1, 0, 0])
  assert.equal(deniedFocus, 0)
  assert.equal(app.focused(), "start/field")
})

function keyedAdvance(useRef: boolean, move: "frame" | "app", hidden: boolean) {
  const state = { allowed: "", denied: "" }
  let deniedFocus = 0
  const app = createTestApp({
    columns: 24,
    rows: 2,
    view: (frame) => {
      const [top, bottom] = split(frame.rect, "rows", [1, -1])
      Input.Root(
        frame,
        {
          id: "allowed",
          value: state.allowed,
          onValueChange: (value) => {
            state.allowed = value
            if (value) {
              if (move === "frame") {
                frame.focus("denied")
              } else {
                app.focus("denied")
              }
            }
          },
        },
        (root) => Input.Field(root, top),
      )
      Input.Root(
        frame,
        {
          id: "denied",
          agent: hidden ? "hidden" : undefined,
          value: state.denied,
          onValueChange: (value) => (state.denied = value),
          onFocus: () => {
            deniedFocus++
            state.denied = "focused"
          },
        },
        (root) => Input.Field(root, bottom),
      )
    },
  })
  const step = useRef
    ? { ref: "allowed", action: "type", args: ["ab"] }
    : { ref: "", action: "type", args: ["ab"] }
  const result = createAgent(app, { allow: (action) => action.ref !== "denied" }).act({
    steps: [step],
  })
  return { app, result, state, deniedFocus }
}

for (const useRef of [true, false]) {
  for (const move of ["frame", "app"] as const) {
    for (const hidden of [false, true]) {
      test(`a ${useRef ? "ref'd" : "no-ref"} type step refuses auto-advance via ${move}.focus (${hidden ? "hidden" : "visible"})`, () => {
        const { app, result, state, deniedFocus } = keyedAdvance(useRef, move, hidden)
        assert.equal(result.ok, false)
        assert.equal(result.error, useRef ? "allowed type: refused" : "keys type: refused")
        assert.deepEqual(state, { allowed: "a", denied: "" })
        assert.equal(deniedFocus, 0)
        assert.equal(app.focused(), "allowed/field")
      })
    }
  }
}

test("restoring a pre-focused part does not fire its onFocus again", () => {
  let deniedOne = 0
  let deniedTwo = 0
  const app = createTestApp({
    columns: 20,
    rows: 3,
    view: (frame) => {
      const [first, second, third] = split(frame.rect, "rows", [1, 1, -1])
      Input.Root(
        frame,
        {
          id: "denied1",
          onFocus: () => {
            deniedOne++
          },
        },
        (root) => Input.Field(root, first),
      )
      Input.Root(frame, { id: "allowed", onFocus: () => frame.focus("denied2") }, (root) =>
        Input.Field(root, second),
      )
      Input.Root(
        frame,
        {
          id: "denied2",
          agent: "hidden",
          onFocus: () => {
            deniedTwo++
          },
        },
        (root) => Input.Field(root, third),
      )
    },
  })
  assert.equal(app.focused(), "denied1/field")
  assert.equal(deniedOne, 1)
  const result = createAgent(app, { allow: (action) => action.ref !== "denied2" }).act({
    steps: [{ ref: "allowed", action: "focus", args: [] }],
  })
  assert.equal(result.ok, false)
  assert.equal(result.error, "allowed focus: refused")
  assert.equal(deniedOne, 1)
  assert.equal(deniedTwo, 0)
  assert.equal(app.focused(), "denied1/field")
})

function tabRedirect(hidden: boolean) {
  let deniedFocus = 0
  const state = { denied: "" }
  const app = createTestApp({
    columns: 20,
    rows: 2,
    view: (frame) => {
      const [top, bottom] = split(frame.rect, "rows", [1, -1])
      Input.Root(frame, { id: "allowed" }, (root) => Input.Field(root, top))
      Input.Root(
        frame,
        {
          id: "denied",
          agent: hidden ? "hidden" : undefined,
          value: state.denied,
          onValueChange: (value) => (state.denied = value),
          onFocus: () => {
            deniedFocus++
            state.denied = "focused"
          },
        },
        (root) => Input.Field(root, bottom),
      )
    },
  })
  const result = createAgent(app, { allow: (action) => action.ref !== "denied" }).act({
    steps: [{ ref: "allowed", action: "press", args: ["tab"] }],
  })
  return { app, result, state, deniedFocus }
}

for (const hidden of [false, true]) {
  test(`Tab pressed by an agent does not fire the denied component's onFocus (${hidden ? "hidden" : "visible"})`, () => {
    const { app, result, state, deniedFocus } = tabRedirect(hidden)
    assert.equal(result.ok, false)
    assert.equal(result.error, "allowed press: refused")
    assert.equal(deniedFocus, 0)
    assert.equal(state.denied, "")
    assert.equal(app.focused(), "allowed/field")
  })
}

function dialogOpen(hidden: boolean) {
  let childFocus = 0
  const state = { open: false, child: "" }
  const app = createTestApp({
    columns: 24,
    rows: 4,
    view: (frame) => {
      const [background, front] = split(frame.rect, "rows", [1, -1])
      Input.Root(frame, { id: "bg" }, (root) => Input.Field(root, background))
      Dialog.Root(
        frame,
        { id: "dialog", open: state.open, onOpenChange: (open) => (state.open = open) },
        (dialog) =>
          Dialog.Content(dialog, front, (content) => {
            Input.Root(
              frame,
              {
                id: "child",
                agent: hidden ? "hidden" : undefined,
                value: state.child,
                onValueChange: (value) => (state.child = value),
                onFocus: () => {
                  childFocus++
                  state.child = "focused"
                },
              },
              (root) => Input.Field(root, content.rect),
            )
          }),
      )
    },
  })
  const result = createAgent(app, { allow: (action) => action.ref !== "child" }).act({
    steps: [{ ref: "dialog", action: "open", args: [] }],
  })
  return { app, result, state, childFocus }
}

for (const hidden of [false, true]) {
  test(`a refused dialog open does not fire the denied child's onFocus (${hidden ? "hidden" : "visible"})`, () => {
    const { result, state, childFocus } = dialogOpen(hidden)
    assert.equal(result.ok, false)
    assert.equal(result.error, "dialog open: refused")
    assert.equal(childFocus, 0)
    assert.equal(state.child, "")
    assert.equal(state.open, true)
  })
}

test("an allowed action runs when an unrelated denied component keeps focus", () => {
  const state = { denied: "", allowed: "" }
  const app = createTestApp({
    columns: 20,
    rows: 2,
    view: (frame) => {
      const [top, bottom] = split(frame.rect, "rows", [1, -1])
      Input.Root(
        frame,
        { id: "denied", value: state.denied, onValueChange: (value) => (state.denied = value) },
        (root) => Input.Field(root, top),
      )
      Input.Root(
        frame,
        { id: "allowed", value: state.allowed, onValueChange: (value) => (state.allowed = value) },
        (root) => Input.Field(root, bottom),
      )
    },
  })
  assert.equal(app.focused(), "denied/field")
  const result = createAgent(app, { allow: (action) => action.ref !== "denied" }).act({
    steps: [{ ref: "allowed", action: "setValue", args: ["x"] }],
  })
  assert.equal(result.ok, true, result.error)
  assert.equal(state.allowed, "x")
  assert.equal(state.denied, "")
  assert.equal(app.focused(), "denied/field")
})

test("eight allowed focus moves in one press step do not exhaust a redirect chain", () => {
  const app = createTestApp({
    columns: 20,
    rows: 9,
    view: (frame) => {
      Input.Root(frame, { id: "start" }, (root) =>
        Input.Field(root, { ...frame.rect, y: 0, rows: 1 }),
      )
      for (let index = 0; index < 8; index++) {
        Input.Root(frame, { id: `field${index}` }, (root) =>
          Input.Field(root, { ...frame.rect, y: index + 1, rows: 1 }),
        )
      }
    },
  })
  const result = createAgent(app, { allow: () => true }).act({
    steps: [
      {
        ref: "field0",
        action: "press",
        args: ["tab", "tab", "tab", "tab", "tab", "tab", "tab", "tab"],
      },
    ],
  })
  assert.equal(result.ok, true, result.error)
  assert.equal(app.focused(), "start/field")
})

test("a throwing focus callback leaves the focus gate open", () => {
  let thirdFocus = 0
  const app = createTestApp({
    columns: 20,
    rows: 3,
    view: (frame) => {
      Input.Root(frame, { id: "first" }, (root) =>
        Input.Field(root, { ...frame.rect, y: 0, rows: 1 }),
      )
      Input.Root(
        frame,
        {
          id: "second",
          onFocus: () => {
            throw new Error("boom")
          },
        },
        (root) => Input.Field(root, { ...frame.rect, y: 1, rows: 1 }),
      )
      Input.Root(
        frame,
        {
          id: "third",
          onFocus: () => {
            thirdFocus++
          },
        },
        (root) => Input.Field(root, { ...frame.rect, y: 2, rows: 1 }),
      )
    },
  })
  const agent = createAgent(app)
  assert.throws(() => agent.act({ steps: [{ ref: "second", action: "focus", args: [] }] }), /boom/)
  assert.equal(app.focused(), "first/field")
  assert.equal(app.focus("third"), true)
  assert.equal(app.focused(), "third/field")
  assert.equal(thirdFocus, 1)
})

test("moving focus off a denied component does not deliver its onBlur", () => {
  let deniedBlur = 0
  let allowedFocus = 0
  const app = createTestApp({
    columns: 20,
    rows: 2,
    view: (frame) => {
      const [top, bottom] = split(frame.rect, "rows", [1, -1])
      Input.Root(
        frame,
        {
          id: "denied",
          onBlur: () => {
            deniedBlur++
          },
        },
        (root) => Input.Field(root, top),
      )
      Input.Root(
        frame,
        {
          id: "allowed",
          onFocus: () => {
            allowedFocus++
          },
        },
        (root) => Input.Field(root, bottom),
      )
    },
  })
  assert.equal(app.focused(), "denied/field")
  const result = createAgent(app, { allow: (action) => action.ref !== "denied" }).act({
    steps: [{ ref: "allowed", action: "focus", args: [] }],
  })
  assert.equal(result.ok, true, result.error)
  assert.equal(deniedBlur, 0)
  assert.equal(allowedFocus, 1)
  assert.equal(app.focused(), "allowed/field")
})

test("a throwing callback after a redirect restores the pre-step focus", () => {
  let deniedFocus = 0
  const app = createTestApp({
    columns: 20,
    rows: 3,
    view: (frame) => {
      Input.Root(frame, { id: "start" }, (root) =>
        Input.Field(root, { ...frame.rect, y: 0, rows: 1 }),
      )
      Input.Root(
        frame,
        {
          id: "allowed",
          onFocus: () => {
            frame.focus("denied")
            throw new Error("boom")
          },
        },
        (root) => Input.Field(root, { ...frame.rect, y: 1, rows: 1 }),
      )
      Input.Root(
        frame,
        {
          id: "denied",
          onFocus: () => {
            deniedFocus++
          },
        },
        (root) => Input.Field(root, { ...frame.rect, y: 2, rows: 1 }),
      )
    },
  })
  assert.throws(
    () => createAgent(app).act({ steps: [{ ref: "allowed", action: "focus", args: [] }] }),
    /boom/,
  )
  assert.equal(app.focused(), "start/field")
  app.frame.redraw()
  app.settle()
  assert.equal(deniedFocus, 0)
  assert.equal(app.focused(), "start/field")
})

test("focus callbacks keep the reason a Tab caused", () => {
  const events: string[] = []
  const app = createTestApp({
    columns: 20,
    rows: 2,
    view: (frame) => {
      const [top, bottom] = split(frame.rect, "rows", [1, -1])
      Input.Root(
        frame,
        {
          id: "first",
          onFocus: (details) => events.push(`focus ${details.reason}`),
          onBlur: (details) => events.push(`blur ${details.reason}`),
        },
        (root) => Input.Field(root, top),
      )
      Input.Root(
        frame,
        {
          id: "second",
          onFocus: (details) => events.push(`focus ${details.reason}`),
          onBlur: (details) => events.push(`blur ${details.reason}`),
        },
        (root) => Input.Field(root, bottom),
      )
    },
  })
  events.length = 0
  const result = createAgent(app).act({
    steps: [{ ref: "first", action: "press", args: ["tab"] }],
  })
  assert.equal(result.ok, true, result.error)
  assert.deepEqual(events, ["blur tab", "focus tab"])
})

test("dialog restoration keeps the restore reason", () => {
  const childReasons: string[] = []
  const backgroundReasons: string[] = []
  const state = { open: false }
  const app = createTestApp({
    columns: 24,
    rows: 4,
    view: (frame) => {
      const [background, front] = split(frame.rect, "rows", [1, -1])
      Input.Root(
        frame,
        {
          id: "bg",
          onFocus: (details) => backgroundReasons.push(details.reason),
        },
        (root) => Input.Field(root, background),
      )
      Dialog.Root(
        frame,
        { id: "dialog", open: state.open, onOpenChange: (open) => (state.open = open) },
        (dialog) =>
          Dialog.Content(dialog, front, (content) => {
            Input.Root(
              frame,
              { id: "child", onFocus: (details) => childReasons.push(details.reason) },
              (root) => Input.Field(root, content.rect),
            )
          }),
      )
    },
  })
  const agent = createAgent(app)
  childReasons.length = 0
  backgroundReasons.length = 0
  assert.equal(agent.act({ steps: [{ ref: "dialog", action: "open", args: [] }] }).ok, true)
  assert.deepEqual(childReasons, ["auto"])
  assert.equal(agent.act({ steps: [{ ref: "dialog", action: "close", args: [] }] }).ok, true)
  assert.deepEqual(backgroundReasons, ["restore"])
})

test("act redacts a secret change when its component hides in the change", () => {
  const state = { show: true, token: "" }
  const app = createTestApp({
    columns: 20,
    rows: 2,
    view: (frame: Frame) => {
      if (!state.show) {
        text(frame, 0, 0, "hidden")
        return
      }
      Input.Root(
        frame,
        {
          id: "token",
          label: "Token",
          agent: "secret",
          value: state.token,
          onValueChange: (value) => {
            state.token = value
            state.show = false
          },
        },
        (root) => Input.Field(root, { ...frame.rect, rows: 1 }),
      )
    },
  })
  const result = createAgent(app).act({
    steps: [{ ref: "token", action: "setValue", args: ["hunter2"] }],
  })
  assert.equal(result.ok, true, result.error)
  assert.deepEqual(result.changes, [{ ref: "token", key: "value", value: "[redacted]" }])
})

test("act still reports a visible component's change in plain text", () => {
  const state = { token: "" }
  const app = createTestApp({
    columns: 20,
    rows: 2,
    view: (frame: Frame) =>
      Input.Root(
        frame,
        {
          id: "name",
          value: state.token,
          onValueChange: (value) => {
            state.token = value
          },
        },
        (root) => Input.Field(root, { ...frame.rect, rows: 1 }),
      ),
  })
  const result = createAgent(app).act({
    steps: [{ ref: "name", action: "setValue", args: ["plain"] }],
  })
  assert.deepEqual(result.changes, [{ ref: "name", key: "value", value: "plain" }])
})

const pressAt = (x: number, y: number) => `\x1b[<0;${x + 1};${y + 1}M`
const dragAt = (x: number, y: number) => `\x1b[<32;${x + 1};${y + 1}M`

/** A drag that keeps what it moved, and rolls it back only when its own cancel ends it. */
function dragUnderDialog() {
  const state = { size: 10, open: false, ended: 0 }
  const drag = createDrag({
    onMove: (sample) => {
      state.size += sample.stepX
    },
    onEnd: (_sample, canceled) => {
      state.ended++
      if (canceled) {
        state.size = 10
      }
    },
  })
  const Box = definePrimitive({
    name: "dragbox",
    state: () => ({}),
    api: () => ({ drag }),
    slots: (slot, Root) => {
      const Content = slot("content", {
        focusable: true,
        mouse: (key, part) => part.api.drag.mouse(key, part.frame),
      })
      return { Root, Content }
    },
  })
  const app = createTestApp({
    mouse: true,
    columns: 20,
    rows: 6,
    view: (frame) => {
      Box.Root(frame, { id: "box" }, (root) => Box.Content(root, frame.rect))
      Button.Root(frame, { id: "trigger", onPress: () => (state.open = true) }, (root) =>
        Button.Content(root, { x: 0, y: 5, columns: 12, rows: 1 }),
      )
      Dialog.Root(
        frame,
        { id: "dialog", open: state.open, onOpenChange: (open) => (state.open = open) },
        (dialog) => Dialog.Content(dialog, { x: 2, y: 2, columns: 16, rows: 3 }),
      )
    },
  })
  app.input(pressAt(3, 0))
  app.input(dragAt(6, 0))
  return { app, state, drag }
}

test("a denied capture owner gets no callback when a modal opens over it", () => {
  let canceled = 0
  const state = { open: false }
  const Scrub = definePrimitive({
    name: "capturebox",
    state: () => ({}),
    api: () => ({}),
    slots: (slot, Root) => ({
      Root,
      Content: slot("content", {
        focusable: true,
        mouse: (key, part) => {
          if (key.mouse?.action !== "press") {
            return false
          }
          capturePointer(part.frame, () => true, { onCancel: () => canceled++ })
          return true
        },
      }),
    }),
  })
  const app = createTestApp({
    mouse: true,
    columns: 20,
    rows: 6,
    view: (frame) => {
      Scrub.Root(frame, { id: "scrub" }, (root) => Scrub.Content(root, frame.rect))
      Dialog.Root(
        frame,
        { id: "dialog", open: state.open, onOpenChange: (open) => (state.open = open) },
        (dialog) => Dialog.Content(dialog, { x: 2, y: 2, columns: 16, rows: 3 }),
      )
    },
  })
  app.input(pressAt(3, 0))
  assert.notEqual(app.frame.captureKey, null, "the press took the capture")
  const agent = createAgent(app, { allow: (action) => action.ref !== "scrub" })
  assert.equal(agent.act({ steps: [{ ref: "dialog", action: "open", args: [] }] }).ok, true)
  assert.equal(app.frame.captureKey, null, "the modal ends the capture")
  assert.equal(canceled, 0, "the denied owner's onCancel never ran")
})

test("an allowed dialog action ends a denied drag without its onEnd, and the next press starts one", () => {
  const { app, state, drag } = dragUnderDialog()
  const agent = createAgent(app, { allow: (action) => action.ref !== "box" })
  assert.equal(agent.act({ steps: [{ ref: "dialog", action: "open", args: [] }] }).ok, true)
  assert.equal(app.frame.captureKey, null, "the capture ends so the dialog takes the pointer")
  assert.equal(state.ended, 0, "the denied drag's onEnd never ran")
  assert.equal(drag.isDragging(), false, "the denied drag forgets itself")
  drag.cancel()
  assert.equal(state.ended, 0, "canceling an abandoned drag does nothing")
  assert.equal(state.size, 13, "nothing rolled its drag back")
  state.open = false
  app.frame.redraw()
  app.settle()
  app.input(pressAt(3, 0))
  app.input(dragAt(5, 0))
  assert.equal(state.size, 15, "the press after the abandoned one starts a new drag")
})

test("a key a trigger presses ends a denied drag without its onEnd", () => {
  const { app, state, drag } = dragUnderDialog()
  const agent = createAgent(app, { allow: (action) => action.ref !== "box" })
  assert.equal(
    agent.act({ steps: [{ ref: "trigger", action: "press", args: ["enter"] }] }).ok,
    true,
  )
  assert.equal(state.open, true, "the trigger opened the dialog")
  assert.equal(app.frame.captureKey, null, "the capture ends so the dialog takes the pointer")
  assert.equal(state.ended, 0, "the denied drag's onEnd never ran")
  assert.equal(drag.isDragging(), false, "the denied drag forgets itself")
})

test("a step the policy allows ends the drag as its own cancel asks", () => {
  const { app, state } = dragUnderDialog()
  const agent = createAgent(app, { allow: () => true })
  assert.equal(agent.act({ steps: [{ ref: "dialog", action: "open", args: [] }] }).ok, true)
  assert.equal(state.ended, 1, "a component the policy allows runs its onCancel")
  assert.equal(state.size, 10, "its rollback ran")
})
