import assert from "node:assert/strict"
import { existsSync, mkdirSync, rmSync, symlinkSync, utimesSync } from "node:fs"
import { createConnection, createServer } from "node:net"
import { dirname, join } from "node:path"
import { test } from "node:test"
import { agentSocketPath, ask, listenForAgents } from "../src/agent/serve.ts"

// The longest path a Unix socket takes, without the trailing NUL: 104 bytes on macOS, 108 on
// Linux. The socket has to fit under the smaller one on every platform.
const LIMIT = process.platform === "darwin" ? 104 : 108

// A name like one built from a UUID, long enough to overflow the path on macOS.
const LONG_NAME = `workspace-files-${"a".repeat(17)}-3f2a9c1e-7b4d-4e2a-9c3f-5d6e7f8a9b0c`

const SKIP = process.platform === "win32" ? "no Unix socket paths on Windows" : false

function soon(check: () => boolean, attempts = 200) {
  return new Promise<boolean>((resolve) => {
    let left = attempts
    function poll() {
      if (check()) {
        resolve(true)
      } else if (left <= 0) {
        resolve(false)
      } else {
        left--
        setTimeout(poll, 10)
      }
    }
    poll()
  })
}

async function listening(path: string) {
  if (!(await soon(() => existsSync(path)))) {
    throw new Error(`no socket at ${path}`)
  }
}

function request(path: string, body: string) {
  return new Promise<string>((resolve, reject) => {
    const socket = createConnection(path)
    let answer = ""
    socket.on("data", (chunk: Uint8Array) => {
      answer += new TextDecoder().decode(chunk)
      if (answer.includes("\n")) {
        socket.end()
        resolve(answer.trim())
      }
    })
    socket.on("error", reject)
    socket.write(`${body}\n`)
  })
}

// Resolves with the promise's answer, or with a sentinel when the promise is still waiting: an
// ask that hangs fails its test instead of hanging the run.
function within<T>(promise: Promise<T>, sentinel: T, ms = 2000) {
  return Promise.race([
    promise,
    new Promise<T>((resolve) => {
      setTimeout(() => resolve(sentinel), ms).unref()
    }),
  ])
}

// A socket in the same directory as an app's own, from a process that isn't this one.
function beside(path: string, pid: number) {
  return join(dirname(path), `${pid}.sock`)
}

const SNAPSHOT = JSON.stringify({ tool: "snapshot", input: { steps: [] } })
const ACT = JSON.stringify({
  tool: "act",
  input: { steps: [{ ref: "root", action: "press", args: ["enter"] }] },
})
// What a `within` that ran out of time gives back, in place of an ask that hasn't answered.
const WAITING = { answer: "still waiting", unknown: false }

// A peer that hangs up without an answer: it reads the request so its own end is seen, then ends
// the connection without writing a line.
function deafServer() {
  return createServer((socket) => {
    socket.resume()
    socket.end()
  })
}

function closeServer(server: ReturnType<typeof createServer>) {
  return new Promise<void>((resolve) => server.close(() => resolve()))
}

test(
  "a long agent name keeps its socket under the path limit and its client finds it",
  { skip: SKIP },
  async () => {
    assert.ok(LONG_NAME.length > 40, "the name is long enough to overflow the path")
    const path = agentSocketPath(LONG_NAME)
    assert.ok(path.length < LIMIT, `${path} is ${path.length} bytes`)
    assert.ok(path.includes("-"), "a long name gets a short hashed directory")

    const stop = listenForAgents(LONG_NAME, () => JSON.stringify({ ok: true }))
    try {
      await listening(path)
      assert.equal(
        await request(path, JSON.stringify({ tool: "snapshot", input: { steps: [] } })),
        '{"ok":true}',
      )
      assert.equal(
        (await ask(LONG_NAME, JSON.stringify({ tool: "snapshot", input: { steps: [] } }))).answer,
        '{"ok":true}',
        "the client's lookup reaches the same directory",
      )
    } finally {
      stop()
    }
    assert.equal(existsSync(path), false, "stopping removes the socket")
  },
)

test("a name that fits keeps its own directory", { skip: SKIP }, () => {
  const path = agentSocketPath("files")
  assert.match(path, /[\\/]files[\\/]/)
})

test(
  "a socket that can't be made is reported instead of crashing the app",
  { skip: SKIP },
  async () => {
    // A directory where the socket file goes makes listen fail with EADDRINUSE.
    const name = `blocked-${process.pid}-${Date.now()}`
    const path = agentSocketPath(name)
    mkdirSync(path, { recursive: true })
    const errors: unknown[] = []
    const stop = listenForAgents(
      name,
      () => "",
      (error) => errors.push(error),
    )
    try {
      assert.ok(await soon(() => errors.length > 0, 100), "the error reached the reporter")
      assert.match(
        String(errors[0] instanceof Error ? errors[0].message : errors[0]),
        /EADDRINUSE|EACCES|EEXIST|EISDIR/,
      )
    } finally {
      stop()
      rmSync(path, { recursive: true, force: true })
    }
  },
)

test(
  "a peer that closes without answering ends the ask instead of hanging it",
  { skip: SKIP },
  async () => {
    const name = `deaf-${process.pid}-${Date.now()}`
    const deaf = beside(agentSocketPath(name), process.pid + 1)
    const server = deafServer()
    await new Promise<void>((resolve) => server.listen(deaf, resolve))
    try {
      assert.deepEqual(
        await within(ask(name, SNAPSHOT), WAITING),
        { answer: "", unknown: false },
        "the ask ends with no answer once every socket is done",
      )
    } finally {
      await closeServer(server)
      rmSync(deaf, { force: true })
    }
  },
)

test(
  "a socket that answers nothing is skipped for the one that answers",
  { skip: SKIP },
  async () => {
    const name = `behind-${process.pid}-${Date.now()}`
    const path = agentSocketPath(name)
    const deaf = beside(path, process.pid + 1)
    const server = deafServer()
    await new Promise<void>((resolve) => server.listen(deaf, resolve))
    // Newest, so the ask reaches the socket that says nothing before the app's own.
    utimesSync(deaf, new Date(), new Date(Date.now() + 60_000))
    const stop = listenForAgents(name, () => JSON.stringify({ ok: true }))
    try {
      await listening(path)
      assert.equal(
        (await within(ask(name, SNAPSHOT), WAITING)).answer,
        '{"ok":true}',
        "the running app answers after the silent socket",
      )
    } finally {
      stop()
      await closeServer(server)
      rmSync(deaf, { force: true })
    }
  },
)

test(
  "a socket removed between listing and asking is skipped, not thrown out of the ask",
  { skip: SKIP },
  async () => {
    const name = `removed-${process.pid}-${Date.now()}`
    const path = agentSocketPath(name)
    // A listed socket whose file is already gone: statSync follows it to ENOENT, as when an
    // instance quits while another asks for it.
    const gone = beside(path, process.pid + 2)
    symlinkSync(join(dirname(path), "quit.sock"), gone)
    const stop = listenForAgents(name, () => JSON.stringify({ ok: true }))
    try {
      await listening(path)
      assert.equal(
        (await within(ask(name, SNAPSHOT), WAITING)).answer,
        '{"ok":true}',
        "the app that is still running answers",
      )
    } finally {
      stop()
      rmSync(gone, { force: true })
    }
  },
)

test(
  "an act a peer takes without answering is not run again on the next instance",
  { skip: SKIP },
  async () => {
    const name = `taken-${process.pid}-${Date.now()}`
    const path = agentSocketPath(name)
    const deaf = beside(path, process.pid + 1)
    const server = deafServer()
    await new Promise<void>((resolve) => server.listen(deaf, resolve))
    const asked: string[] = []
    const stop = listenForAgents(name, (tool) => {
      asked.push(tool)
      return JSON.stringify({ ok: true })
    })
    // Newest, so the ask reaches the socket that takes the act before the app's own.
    utimesSync(deaf, new Date(), new Date(Date.now() + 60_000))
    try {
      await listening(path)
      assert.deepEqual(
        await within(ask(name, ACT), WAITING),
        { answer: "", unknown: true },
        "the act comes back with its outcome unknown",
      )
      assert.deepEqual(asked, [], "the app that kept running never ran the act")
      // A snapshot reads the app, so it still goes to the instance that answers.
      assert.equal(
        (await within(ask(name, SNAPSHOT), WAITING)).answer,
        '{"ok":true}',
        "a snapshot still reaches the instance that is running",
      )
      assert.deepEqual(asked, ["snapshot"], "the act was never replayed")
    } finally {
      stop()
      await closeServer(server)
      rmSync(deaf, { force: true })
    }
  },
)

test(
  "an act still reaches the running app when the newest socket has nobody behind it",
  { skip: SKIP },
  async () => {
    const name = `nobody-${process.pid}-${Date.now()}`
    const path = agentSocketPath(name)
    // Connected to nothing at all, so the ask never got as far as a peer taking it.
    const gone = beside(path, process.pid + 3)
    symlinkSync(join(dirname(path), "quit.sock"), gone)
    const stop = listenForAgents(name, () => JSON.stringify({ ok: true }))
    try {
      await listening(path)
      assert.deepEqual(
        await within(ask(name, ACT), WAITING),
        { answer: '{"ok":true}', unknown: false },
        "the app that is running takes the act, as nothing else did",
      )
    } finally {
      stop()
      rmSync(gone, { force: true })
    }
  },
)

test(
  "a client that hangs up before the answer doesn't take the listener down",
  { skip: SKIP },
  async () => {
    const name = `reset-${process.pid}-${Date.now()}`
    const path = agentSocketPath(name)
    // An answer bigger than the socket's buffers, so a client that leaves it unread fails the
    // app's write: a peer that quit is not the app's error.
    const answer = JSON.stringify({ ok: "x".repeat(1024 * 1024) })
    const crashes: unknown[] = []
    function record(error: unknown) {
      crashes.push(error)
    }
    // A socket with no `error` handler hands ECONNRESET to the process, which takes the app down.
    process.on("uncaughtException", record)
    const stop = listenForAgents(name, () => answer)
    async function hangUp(rounds: number) {
      const socket = createConnection(path)
      await new Promise<void>((resolve) => socket.on("connect", () => resolve()))
      socket.write(`${SNAPSHOT}\n`)
      await new Promise((resolve) => setTimeout(resolve, 20))
      socket.destroy()
      await new Promise((resolve) => setTimeout(resolve, 100))
      assert.equal(
        await within(request(path, SNAPSHOT), "no answer"),
        answer,
        "the app still answers after a peer hangs up mid-answer",
      )
      if (rounds > 1) {
        await hangUp(rounds - 1)
      }
    }
    try {
      await listening(path)
      await hangUp(3)
    } finally {
      process.off("uncaughtException", record)
      stop()
    }
    assert.deepEqual(crashes, [], "the app kept the peer's hang-up to itself")
  },
)
