import assert from "node:assert/strict"
import { test } from "node:test"
import { createAgent } from "../src/agent/agent.ts"
import {
  createTestApp,
  Form,
  type FormField,
  type Frame,
  Input,
  Textarea,
  text,
} from "../src/index.ts"

function privacySnapshot(agent: "secret" | "hidden") {
  const app = createTestApp({
    columns: 20,
    rows: 6,
    view: (frame: Frame) =>
      Form.Root(
        frame,
        {
          id: "private",
          agent,
          fields: [
            { name: "user", label: "User", defaultValue: "ada" },
            { name: "token", label: "Token", defaultValue: "s3cret" },
          ],
          onSubmit: () => {},
        },
        (root) => Form.Content(root, { x: 0, y: 0, columns: 20, rows: 6 }),
      ),
  })
  return createAgent(app).snapshot()
}

const fields: readonly FormField[] = [
  { name: "name", label: "Name", required: true },
  { name: "slug", label: "Slug", defaultValue: "ada", readOnly: true },
  { name: "id", label: "ID", defaultValue: "42", disabled: true },
]

test("a form submits only when its required field is valid, and focuses the error", () => {
  const submitted: Record<string, string>[] = []
  let canceled = 0
  const app = createTestApp({
    columns: 40,
    rows: 10,
    view: (frame: Frame) =>
      Form.Root(
        frame,
        {
          id: "profile",
          fields,
          onSubmit: (values) => submitted.push(values),
          onCancel: () => canceled++,
        },
        (root) => Form.Content(root, frame.rect),
      ),
  })
  assert.equal(app.focused(), "profile:name/field")
  assert.deepEqual(app.screen().slice(0, 6), ["Name *", "", "Slug", "ada", "ID", "42"])
  app.press("enter")
  assert.deepEqual(submitted, [])
  assert.equal(app.focused(), "profile:name/field")
  assert.deepEqual(app.screen().slice(0, 7), ["Name *", "", "Required", "Slug", "ada", "ID", "42"])
  app.type("Ada")
  assert.deepEqual(app.screen().slice(0, 6), ["Name *", "Ada", "Slug", "ada", "ID", "42"])
  app.press("enter")
  assert.deepEqual(submitted, [{ name: "Ada", slug: "ada", id: "42" }])
  assert.deepEqual(Object.keys(submitted[0] ?? {}), ["name", "slug", "id"])
  app.press("escape")
  assert.equal(canceled, 1)
})

test("disabled and readonly fields are skipped by Tab, and their values still render", () => {
  const app = createTestApp({
    columns: 40,
    rows: 8,
    view: (frame: Frame) => {
      const form = { x: 0, y: 0, columns: 40, rows: 6 }
      Form.Root(
        frame,
        {
          id: "settings",
          fields: [
            { name: "name", label: "Name" },
            { name: "slug", label: "Slug", defaultValue: "ada", readOnly: true },
            { name: "id", label: "ID", defaultValue: "42", disabled: true },
          ],
          onSubmit: () => {},
        },
        (root) => Form.Content(root, form),
      )
      Input.Root(frame, { id: "outside" }, (root) =>
        Input.Field(root, { x: 0, y: 6, columns: 40, rows: 1 }),
      )
    },
  })
  assert.equal(app.focused(), "settings:name/field")
  app.press("tab")
  assert.equal(app.focused(), "outside/field", "Slug and ID are skipped")
  app.type("x")
  assert.deepEqual(app.screen().slice(0, 7), ["Name", "", "Slug", "ada", "ID", "42", "x"])
  app.press("tab")
  assert.equal(app.focused(), "settings:name/field")
})

test("the first invalid field takes the focus, and a field's error clears once it is valid", () => {
  const submitted: Record<string, string>[] = []
  const ref: { error: (name: string) => string | null } = { error: () => null }
  const app = createTestApp({
    columns: 30,
    rows: 8,
    view: (frame: Frame) =>
      Form.Root(
        frame,
        {
          id: "account",
          fields: [
            { name: "user", label: "User", defaultValue: "ada" },
            {
              name: "email",
              label: "Email",
              required: true,
              validate: (value) => (value.includes("@") ? null : "Enter an email address"),
            },
            { name: "password", label: "Password", required: true },
          ],
          onSubmit: (values) => submitted.push(values),
        },
        (root) => {
          ref.error = root.api.error
          Form.Content(root, frame.rect)
        },
      ),
  })
  app.press("enter")
  assert.deepEqual(submitted, [])
  assert.equal(app.focused(), "account:email/field")
  assert.equal(ref.error("user"), null)
  assert.equal(ref.error("email"), "Required")
  assert.equal(ref.error("password"), "Required")
  app.type("ada@example.com")
  assert.equal(ref.error("email"), null)
  assert.equal(ref.error("password"), "Required")
  app.press("enter")
  assert.equal(app.focused(), "account:password/field")
  app.type("secret")
  app.press("enter")
  assert.deepEqual(submitted, [{ user: "ada", email: "ada@example.com", password: "secret" }])
})

test("a custom validator's message shows until the value passes", () => {
  const app = createTestApp({
    columns: 30,
    rows: 6,
    view: (frame: Frame) =>
      Form.Root(
        frame,
        {
          id: "host",
          fields: [
            {
              name: "port",
              label: "Port",
              defaultValue: "80",
              validate: (value) => (/^\d+$/.test(value) ? null : "Use a number"),
            },
          ],
          onSubmit: () => {},
        },
        (root) => Form.Content(root, frame.rect),
      ),
  })
  app.press("enter")
  assert.deepEqual(app.screen().slice(0, 3), ["Port", "80", ""])
  app.type("x")
  app.press("enter")
  assert.deepEqual(app.screen().slice(0, 3), ["Port", "80x", "Use a number"])
  app.press("backspace")
  assert.deepEqual(app.screen().slice(0, 3), ["Port", "80", ""])
})

test("controlled values follow the owner, and onValuesChange sees field order", () => {
  let values: Record<string, string> = { first: "", second: "two" }
  const changes: Record<string, string>[] = []
  const app = createTestApp({
    columns: 30,
    rows: 6,
    view: (frame: Frame) =>
      Form.Root(
        frame,
        {
          id: "owned",
          fields: [
            { name: "first", label: "First" },
            { name: "second", label: "Second" },
            { name: "third", label: "Third" },
          ],
          values,
          onValuesChange: (next) => {
            changes.push(next)
            values = next
          },
          onSubmit: () => {},
        },
        (root) => Form.Content(root, frame.rect),
      ),
  })
  app.type("one")
  assert.equal(values.first, "one")
  assert.deepEqual(changes.at(-1), { first: "one", second: "two", third: "" })
  assert.deepEqual(app.screen().slice(0, 6), ["First", "one", "Second", "two", "Third", ""])
})

test("maxLength stops an input and a textarea at their limit", () => {
  const app = createTestApp({
    columns: 20,
    rows: 4,
    view: (frame: Frame) => {
      Input.Root(frame, { id: "short", maxLength: 3 }, (root) =>
        Input.Field(root, { x: 0, y: 0, columns: 20, rows: 1 }),
      )
      Textarea.Root(frame, { id: "long", maxLength: 4 }, (root) =>
        Textarea.Field(root, { x: 0, y: 1, columns: 20, rows: 2 }),
      )
    },
  })
  app.type("abcd")
  assert.equal(app.screen()[0], "abc")
  app.press("tab")
  app.type("abcdef")
  assert.deepEqual(app.screen().slice(1, 3), ["abcd", ""])
})

test("maxLength rejects an insertion that would push existing text out", () => {
  const state = { input: "abcd", area: "abcd", inputChanges: 0, areaChanges: 0 }
  const app = createTestApp({
    columns: 20,
    rows: 4,
    view: (frame: Frame) => {
      Input.Root(
        frame,
        {
          id: "input",
          value: state.input,
          maxLength: 4,
          onValueChange: (value) => {
            state.input = value
            state.inputChanges++
          },
        },
        (root) => Input.Field(root, { x: 0, y: 0, columns: 20, rows: 1 }),
      )
      Textarea.Root(
        frame,
        {
          id: "area",
          value: state.area,
          maxLength: 4,
          onValueChange: (value) => {
            state.area = value
            state.areaChanges++
          },
        },
        (root) => Textarea.Field(root, { x: 0, y: 1, columns: 20, rows: 2 }),
      )
    },
  })
  app.press("home")
  app.type("x")
  assert.equal(state.input, "abcd")
  assert.equal(state.inputChanges, 0)
  app.press("tab")
  app.press("home")
  app.type("y")
  assert.equal(state.area, "abcd")
  assert.equal(state.areaChanges, 0)
})

test("maxLength truncates only the inserted text when there is room", () => {
  const state = { input: "abcd", area: "abcd" }
  const app = createTestApp({
    columns: 20,
    rows: 4,
    view: (frame: Frame) => {
      Input.Root(
        frame,
        {
          id: "input",
          value: state.input,
          maxLength: 5,
          onValueChange: (value) => (state.input = value),
        },
        (root) => Input.Field(root, { x: 0, y: 0, columns: 20, rows: 1 }),
      )
      Textarea.Root(
        frame,
        {
          id: "area",
          value: state.area,
          maxLength: 5,
          onValueChange: (value) => (state.area = value),
        },
        (root) => Textarea.Field(root, { x: 0, y: 1, columns: 20, rows: 2 }),
      )
    },
  })
  app.press("home")
  app.input("\x1b[200~XY\x1b[201~")
  assert.equal(state.input, "Xabcd")
  app.press("tab")
  app.press("home")
  app.input("\x1b[200~XY\x1b[201~")
  assert.equal(state.area, "Xabcd")
})

test("maxLength cuts a set field value at a whole character, rounded down", () => {
  const app = createTestApp({
    view: (frame: Frame) =>
      Form.Root(
        frame,
        { id: "limited", fields: [{ name: "name", maxLength: 2.5 }], onSubmit: () => {} },
        (root) => Form.Content(root, frame.rect),
      ),
  })
  const agent = createAgent(app)
  for (const [given, value] of [
    ["a😀", "a"],
    ["e\u0301x", "e\u0301"],
    ["abc", "ab"],
  ] as const) {
    agent.act({ steps: [{ ref: "limited", action: "setValue", args: ["name", given] }] })
    assert.equal(app.screen()[0], value, given)
  }
})

test("a secret form redacts its fields, and a hidden form hides them", () => {
  const secret = privacySnapshot("secret")
  const form = secret.components.find((component) => component.ref === "private")
  assert.equal(form?.state.user, "[redacted]")
  assert.equal(form?.state.token, "[redacted]")
  const field = secret.components.find((component) => component.ref === "private:user")
  assert.equal(field?.state.value, "[redacted]")
  assert.deepEqual(field?.items, [])
  const hidden = privacySnapshot("hidden")
  assert.equal(
    hidden.components.some((component) => component.ref.startsWith("private")),
    false,
  )
})

test("a field's own agent setting is at least as strict as the form's", () => {
  const app = createTestApp({
    columns: 20,
    rows: 8,
    view: (frame: Frame) =>
      Form.Root(
        frame,
        {
          id: "mixed",
          fields: [
            { name: "shown", label: "Shown", defaultValue: "one" },
            { name: "secret", label: "Secret", defaultValue: "two", agent: "secret" },
            { name: "hidden", label: "Hidden", defaultValue: "three", agent: "hidden" },
          ],
          onSubmit: () => {},
        },
        (root) => Form.Content(root, { x: 0, y: 0, columns: 20, rows: 8 }),
      ),
  })
  const snapshot = createAgent(app).snapshot()
  const form = snapshot.components.find((component) => component.ref === "mixed")
  assert.equal(form?.state.shown, "one")
  assert.equal(form?.state.secret, "[redacted]")
  assert.equal("hidden" in (form?.state ?? {}), false)
  assert.equal(
    snapshot.components.find((component) => component.ref === "mixed:shown")?.state.value,
    "one",
  )
  assert.equal(
    snapshot.components.find((component) => component.ref === "mixed:secret")?.state.value,
    "[redacted]",
  )
  assert.equal(
    snapshot.components.some((component) => component.ref === "mixed:hidden"),
    false,
  )
})

test("a secret field's values never reach act results or form changes", () => {
  const app = createTestApp({
    columns: 30,
    rows: 8,
    view: (frame: Frame) =>
      Form.Root(
        frame,
        {
          id: "vault",
          fields: [
            { name: "shown", label: "Shown", defaultValue: "public" },
            { name: "secret", label: "Secret", defaultValue: "old-secret", agent: "secret" },
          ],
          onSubmit: () => {},
        },
        (root) => Form.Content(root, { x: 0, y: 0, columns: 30, rows: 8 }),
      ),
  })
  const agent = createAgent(app)
  const result = agent.act({ steps: [{ ref: "vault:secret", action: "type", args: ["X"] }] })
  assert.equal(result.ok, true, result.error)
  const changes = JSON.stringify(result.changes)
  assert.equal(changes.includes("old-secret"), false)
  assert.equal(changes.includes("old-secretX"), false)
  const formChanges = result.changes.filter((change) => change.ref === "vault")
  assert.ok(formChanges.length > 0, "the form reports the edit")
  assert.ok(formChanges.every((change) => change.value === "[redacted]"))
  const fieldChanges = result.changes.filter((change) => change.ref === "vault:secret")
  assert.ok(fieldChanges.length > 0)
  assert.ok(fieldChanges.every((change) => change.value === "[redacted]"))

  const publicResult = agent.act({
    steps: [{ ref: "vault:shown", action: "type", args: ["!"] }],
  })
  assert.deepEqual(publicResult.changes, [
    { ref: "vault", key: "shown", value: "public!" },
    { ref: "vault:shown", key: "value", value: "public!" },
  ])
})

test("a hidden field emits no changes", () => {
  const app = createTestApp({
    columns: 20,
    rows: 6,
    view: (frame: Frame) =>
      Form.Root(
        frame,
        {
          id: "vault",
          fields: [
            { name: "shown", label: "Shown", defaultValue: "public" },
            { name: "hidden", label: "Hidden", defaultValue: "secret", agent: "hidden" },
          ],
          onSubmit: () => {},
        },
        (root) => Form.Content(root, { x: 0, y: 0, columns: 20, rows: 6 }),
      ),
  })
  const agent = createAgent(app)
  const result = agent.act({
    steps: [
      { ref: "", action: "press", args: ["tab"] },
      { ref: "", action: "type", args: ["Z"] },
    ],
  })
  assert.equal(result.ok, true, result.error)
  assert.deepEqual(result.changes, [])
})

test("a hidden field leaves no trace in an agent snapshot", () => {
  const app = createTestApp({
    columns: 30,
    rows: 8,
    view: (frame: Frame) =>
      Form.Root(
        frame,
        {
          id: "mixed",
          fields: [
            { name: "shown", label: "Shown", defaultValue: "public-text" },
            {
              name: "hidden",
              label: "Hidden",
              defaultValue: "hidden-text",
              description: "hidden-note",
              agent: "hidden",
            },
            { name: "after", label: "After", defaultValue: "after-text" },
          ],
          onSubmit: () => {},
        },
        (root) => Form.Content(root, { x: 0, y: 0, columns: 30, rows: 8 }),
      ),
  })
  const { screen } = createAgent(app).snapshot()
  const drawn = JSON.stringify(screen)
  assert.equal(drawn.includes("Hidden"), false, "the label")
  assert.equal(drawn.includes("hidden-text"), false, "the value")
  assert.equal(drawn.includes("hidden-note"), false, "the description")
  assert.ok(screen.some((line) => line.includes("public-text")))
  assert.ok(screen.some((line) => line.includes("after-text")))
  assert.deepEqual(app.screen().slice(0, 7), [
    "Shown",
    "public-text",
    "Hidden",
    "hidden-text",
    "hidden-note",
    "After",
    "after-text",
  ])
})

test("a field's message stays inside Form.Content's rect", () => {
  const app = createTestApp({
    columns: 20,
    rows: 8,
    view: (frame: Frame) => {
      Form.Root(
        frame,
        {
          id: "short",
          fields: [
            { name: "first", label: "First", required: true },
            { name: "second", label: "Second", required: true },
          ],
          onSubmit: () => {},
        },
        (root) => Form.Content(root, { x: 0, y: 0, columns: 20, rows: 5 }),
      )
      text(frame, 0, 5, "BELOW")
    },
  })
  app.press("enter")
  assert.deepEqual(app.screen().slice(0, 7), [
    "First *",
    "",
    "Required",
    "Second *",
    "",
    "BELOW",
    "",
  ])
})

test("an input's error is drawn in the destructive style, and its message replaces the description", () => {
  let error: string | undefined = "Too short"
  const app = createTestApp({
    columns: 20,
    rows: 2,
    view: (frame: Frame) =>
      Input.Root(
        frame,
        { id: "code", defaultValue: "ab", error, description: "Six digits" },
        (root) => {
          Input.Field(root, { x: 0, y: 0, columns: 20, rows: 1 })
          Input.Message(root, { x: 0, y: 1, columns: 20, rows: 1 })
        },
      ),
  })
  assert.deepEqual(app.screen(), ["ab", "Too short"])
  assert.equal(app.cell(0, 0).fg, 1)
  assert.equal(app.cell(0, 0).bold, true)
  assert.equal(app.cell(0, 1).fg, 1)
  error = undefined
  app.frame.redraw()
  assert.deepEqual(app.screen(), ["ab", "Six digits"])
  assert.equal(app.cell(0, 1).dim, true)
})

test("a disabled field is drawn muted and takes no edits", () => {
  const app = createTestApp({
    columns: 20,
    rows: 3,
    view: (frame: Frame) => {
      Input.Root(frame, { id: "readonly", defaultValue: "read", readOnly: true }, (root) =>
        Input.Field(root, { x: 0, y: 0, columns: 20, rows: 1 }),
      )
      Input.Root(frame, { id: "off", defaultValue: "off", disabled: true }, (root) =>
        Input.Field(root, { x: 0, y: 1, columns: 20, rows: 1 }),
      )
    },
  })
  assert.equal(app.focused(), "")
  assert.deepEqual(app.screen().slice(0, 2), ["read", "off"])
  assert.equal(app.cell(0, 0).dim, false)
  assert.equal(app.cell(0, 1).dim, true)
})

test("a disabled form takes no focus, edits, or submits", () => {
  const changes: Record<string, string>[] = []
  const submitted: Record<string, string>[] = []
  const app = createTestApp({
    columns: 30,
    rows: 6,
    view: (frame: Frame) =>
      Form.Root(
        frame,
        {
          id: "locked",
          disabled: true,
          fields: [{ name: "name", label: "Name", defaultValue: "Ada" }],
          onValuesChange: (values) => changes.push(values),
          onSubmit: (values) => submitted.push(values),
        },
        (root) => Form.Content(root, { x: 0, y: 0, columns: 30, rows: 6 }),
      ),
  })
  assert.equal(app.focused(), "")
  app.type("x")
  app.press("tab")
  app.press("enter")
  assert.deepEqual(changes, [])
  assert.deepEqual(submitted, [])
  assert.equal(app.screen()[1], "Ada")
  const agent = createAgent(app)
  const typed = agent.act({
    steps: [{ ref: "locked", action: "setValue", args: ["name", "Bob"] }],
  })
  assert.equal(typed.ok, false)
  assert.match(typed.error, /disabled/)
  const entered = agent.act({ steps: [{ ref: "locked", action: "submit", args: [] }] })
  assert.equal(entered.ok, false)
  assert.match(entered.error, /disabled/)
  assert.deepEqual(changes, [])
  assert.equal(app.screen()[1], "Ada")
})

test("an agent reads a form's values and can submit it", () => {
  const submitted: Record<string, string>[] = []
  const app = createTestApp({
    columns: 30,
    rows: 6,
    view: (frame: Frame) =>
      Form.Root(
        frame,
        {
          id: "profile",
          fields,
          onSubmit: (values) => submitted.push(values),
        },
        (root) => Form.Content(root, frame.rect),
      ),
  })
  const agent = createAgent(app)
  const result = agent.act({
    steps: [
      { ref: "profile", action: "setValue", args: ["name", "Ada"] },
      { ref: "profile", action: "submit", args: [] },
    ],
  })
  assert.equal(result.ok, true, result.error)
  assert.deepEqual(submitted, [{ name: "Ada", slug: "ada", id: "42" }])
})

test("a form with focusable: false takes no focus, typing or submissions", () => {
  const typed: string[] = []
  const submitted: Record<string, string>[] = []
  const app = createTestApp({
    columns: 24,
    rows: 6,
    view: (frame: Frame) =>
      Form.Root(
        frame,
        {
          id: "form",
          focusable: false,
          fields: [{ name: "name", label: "Name", defaultValue: "ok" }],
          onValuesChange: (values) => typed.push(values.name ?? ""),
          onSubmit: (values) => submitted.push(values),
        },
        (root) => Form.Content(root, frame.rect),
      ),
  })
  assert.equal(app.focused(), "")
  app.press("tab")
  assert.equal(app.focused(), "")
  app.type("x")
  assert.deepEqual(typed, [])
  app.press("enter")
  assert.deepEqual(submitted, [])
})
