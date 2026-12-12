import { chmodSync, mkdirSync, readdirSync, statSync, unlinkSync } from "node:fs"
import { createConnection, createServer } from "node:net"
import { tmpdir } from "node:os"
import { join } from "node:path"
import {
  type AgentAction,
  type AgentApp,
  agentTools,
  type AgentStep,
  createAgent,
} from "./agent.ts"

/** What the app answers a request with: a tool's result, as JSON. */
type Handler = (tool: string, steps: AgentStep[]) => string

// A Unix socket path has a small limit (104 bytes on macOS, 108 on Linux), and on macOS the
// temporary directory takes half of it: a name too long for the room left gets a short, stable
// hash of itself, which the client computes the same way.
const SOCKET_PATH_LIMIT = 100
const SOCKET_FILE_LENGTH = 16

// FNV-1a, in eight hex digits: the same name takes the same directory in every process.
function hashOf(name: string) {
  let value = 0x811c9dc5
  for (let index = 0; index < name.length; index++) {
    value ^= name.charCodeAt(index)
    value = Math.imul(value, 0x01000193) >>> 0
  }
  return value.toString(16).padStart(8, "0")
}

// The directory's name under the root: the app's own, or a prefix and a hash when that wouldn't
// leave room for the socket.
function directoryNameOf(name: string, root: string) {
  const cleaned = name.replace(/[^a-zA-Z0-9._-]/g, "_")
  const room = SOCKET_PATH_LIMIT - root.length - 1 - SOCKET_FILE_LENGTH
  if (cleaned.length <= room) {
    return cleaned
  }
  const hash = hashOf(name)
  if (room <= hash.length) {
    return hash.slice(0, Math.max(1, room))
  }
  return `${cleaned.slice(0, room - hash.length - 1)}-${hash}`
}

// Each person's apps, each in a directory only they can open.
function directoryOf(name: string) {
  const uid = process.getuid?.() ?? 0
  const root = join(tmpdir(), `tui-agent-${uid}`)
  mkdirSync(root, { recursive: true, mode: 0o700 })
  chmodSync(root, 0o700)
  const directory = join(root, directoryNameOf(name, root))
  mkdirSync(directory, { recursive: true, mode: 0o700 })
  chmodSync(directory, 0o700)
  return directory
}

/** The socket an app's agents connect to. @internal */
function agentSocketPath(name: string) {
  return join(directoryOf(name), `${process.pid}.sock`)
}

/** Says why an app has no agent socket, where a person can see it. @internal */
function warnListen(name: string, error: unknown) {
  const message = error instanceof Error ? error.message : String(error)
  process.stderr.write(`tui: ${name} can't listen for agents: ${message}\n`)
}

// scriptc builds a TextDecoder as a dynamic object; outside `lines`, it stays off the hot path.
function createDecoder() {
  return new TextDecoder()
}

/** One request a line, one answer a line. Chunks arrive as bytes, and a character can span two. */
function lines(onLine: (line: string) => void) {
  const decoder = createDecoder()
  let buffer = ""
  return (chunk: Uint8Array) => {
    buffer += decoder.decode(chunk, { stream: true })
    let end = buffer.indexOf("\n")
    while (end >= 0) {
      const line = buffer.slice(0, end).trim()
      buffer = buffer.slice(end + 1)
      if (line) {
        onLine(line)
      }
      end = buffer.indexOf("\n")
    }
  }
}

/** A JSON value, as a request can hold one: read with the checks below, never as a type it claims. */
type Json = string | number | boolean | null | Json[] | { [key: string]: Json }
type JsonObject = { [key: string]: Json }

function parseJson(source: string): Json {
  return JSON.parse(source) as Json
}
function objectOf(value: Json | undefined): JsonObject | null {
  return value !== null && value !== undefined && typeof value === "object" && !Array.isArray(value)
    ? value
    : null
}
function stringOf(value: Json | undefined) {
  return typeof value === "string" ? value : ""
}
function textOf(value: Json) {
  return typeof value === "string" ? value : JSON.stringify(value)
}

function stepOf(value: Json): AgentStep {
  const step = objectOf(value)
  if (!step) {
    return { ref: "", action: "", args: [] }
  }
  const args = step.args
  return {
    ref: stringOf(step.ref),
    action: stringOf(step.action),
    args: Array.isArray(args) ? args.map((arg) => textOf(arg)) : [],
  }
}

function stepsOf(input: Json | undefined): AgentStep[] {
  const steps = objectOf(input)?.steps
  return Array.isArray(steps) ? steps.map((step) => stepOf(step)) : []
}

/**
 * Takes requests from `yourapp mcp` on a socket only this user can open, while the app runs.
 * Returns a function that stops. A socket that can't be made is reported through `onError` and
 * leaves the app running, instead of taking it down with an unhandled `error`.
 * @internal
 */
function listenForAgents(
  name: string,
  handle: Handler,
  onError: (error: unknown) => void = (error) => warnListen(name, error),
) {
  let path = ""
  let server: ReturnType<typeof createServer> | null = null
  let listening = false
  let stopped = false
  function stop() {
    if (stopped) {
      return
    }
    stopped = true
    process.off("exit", stop)
    if (server) {
      server.close()
      server = null
    }
    if (listening) {
      listening = false
      try {
        unlinkSync(path)
      } catch {
        // Already gone.
      }
    }
  }
  try {
    path = agentSocketPath(name)
  } catch (error) {
    onError(error)
    return stop
  }
  try {
    unlinkSync(path)
  } catch {
    // Nothing was there.
  }
  server = createServer((socket) => {
    // A client that hangs up before the answer is written fails its own socket: the app keeps
    // running instead of taking the error down with it.
    socket.on("error", () => {
      socket.destroy()
    })
    socket.on(
      "data",
      lines((line) => {
        let request: Json = null
        try {
          request = parseJson(line)
        } catch {
          socket.write(`${JSON.stringify({ error: "not JSON" })}\n`)
          return
        }
        const asked = objectOf(request)
        socket.write(`${handle(stringOf(asked?.tool), stepsOf(asked?.input))}\n`)
      }),
    )
  })
  // A path too long or already taken, or a socket that later fails: say so once, then let go.
  server.on("error", (error) => {
    onError(error)
    stop()
  })
  server.listen(path, () => {
    try {
      chmodSync(path, 0o600)
      listening = true
    } catch (error) {
      onError(error)
      stop()
    }
  })
  process.on("exit", stop)
  return stop
}

// A listed socket can be gone by the time it's read: a file removed as it's found sorts last
// rather than throwing out of the listing.
function socketMtime(path: string) {
  try {
    return statSync(path).mtimeMs
  } catch {
    return 0
  }
}

// Whether a request changes the app: running it twice is not the same as running it once.
function changesApp(request: string) {
  try {
    return stringOf(objectOf(parseJson(request))?.tool) === "act"
  } catch {
    return false
  }
}

/**
 * What an ask found: the answer, and whether a request that changes the app went out without one.
 * An empty answer with `unknown` set means the app may have taken the request.
 */
type AskOutcome = {
  answer: string
  unknown: boolean
}

/**
 * Asks the newest running instance, and clears out the sockets of ones that quit. A snapshot can
 * go to the next instance when this one hangs up; an act can't, since running it again could
 * apply it twice.
 */
function ask(name: string, request: string) {
  const directory = directoryOf(name)
  const changes = changesApp(request)
  const sockets = readdirSync(directory)
    .filter((file) => file.endsWith(".sock"))
    .map((file) => join(directory, file))
    .toSorted((a, b) => socketMtime(b) - socketMtime(a))
  return new Promise<AskOutcome>((resolve) => {
    function next(index: number) {
      const path = sockets[index]
      if (!path) {
        resolve({ answer: "", unknown: false })
        return
      }
      const socket = createConnection(path)
      let settled = false
      let connected = false
      // One answer settles a socket: a line. A peer that quits first sends no data at all, so a
      // close, an end, or an error settles it too, and the next socket gets the request.
      function settle(answer: string | null) {
        if (settled) {
          return
        }
        settled = true
        if (answer !== null) {
          socket.end()
          resolve({ answer, unknown: false })
          return
        }
        socket.destroy()
        if (!connected) {
          // Nobody accepted it: the file is left from an instance that quit.
          try {
            unlinkSync(path)
          } catch {
            // Already gone.
          }
        } else if (changes) {
          // A peer took the request and quit before answering it: whether it ran is unknown, and
          // the next instance must not run it again.
          resolve({ answer: "", unknown: true })
          return
        }
        next(index + 1)
      }
      socket.on("connect", () => {
        connected = true
      })
      socket.on(
        "data",
        lines((line) => settle(line)),
      )
      socket.on("end", () => settle(null))
      socket.on("close", () => settle(null))
      socket.on("error", () => settle(null))
      socket.write(`${request}\n`)
    }
    next(0)
  })
}

// The tools capability, which has no options to give.
const noOptions: Record<string, string> = {}

const PROTOCOL_VERSIONS = ["2025-11-25", "2025-06-18", "2025-03-26", "2024-11-05"]

const annotations: Record<string, { readOnlyHint: boolean; destructiveHint: boolean }> = {
  snapshot: { readOnlyHint: true, destructiveHint: false },
  act: { readOnlyHint: false, destructiveHint: true },
}

function send(message: string) {
  process.stdout.write(`${message}\n`)
}
function reply(id: Json, result: string) {
  send(`{"jsonrpc":"2.0","id":${JSON.stringify(id)},"result":${result}}`)
}
function fail(id: Json, code: number, message: string) {
  send(JSON.stringify({ jsonrpc: "2.0", id, error: { code, message } }))
}
function text(content: string, isError: boolean) {
  return JSON.stringify({ content: [{ type: "text", text: content }], isError })
}

/**
 * `yourapp mcp`: an MCP server on stdin and stdout whose tools drive the app running in a
 * terminal. It never takes the terminal itself.
 * @internal
 */
function serveMcp(name: string) {
  async function call(id: Json, tool: string, input: Json | undefined) {
    if (tool !== "snapshot" && tool !== "act") {
      fail(id, -32602, `no tool "${tool}"`)
      return
    }
    const outcome = await ask(name, JSON.stringify({ tool, input }))
    if (outcome.unknown) {
      reply(
        id,
        text(
          `${name} quit before answering the act, so whether it ran is unknown. Take a snapshot once it's running again to see what changed.`,
          true,
        ),
      )
      return
    }
    if (!outcome.answer) {
      reply(
        id,
        text(`${name} isn't running. Start it in a terminal, then call ${tool} again.`, true),
      )
      return
    }
    reply(id, text(outcome.answer, false))
  }

  const read = lines((line) => {
    let parsed: Json = null
    try {
      parsed = parseJson(line)
    } catch {
      fail(null, -32700, "not JSON")
      return
    }
    const message = objectOf(parsed)
    if (!message || message.method === undefined) {
      return
    }
    const method = stringOf(message.method)
    const id = message.id ?? null
    const params = objectOf(message.params)
    if (id === null) {
      // A notification, like `notifications/initialized`: nothing to answer.
      return
    }
    if (method === "initialize") {
      const asked = stringOf(params?.protocolVersion)
      // The client's version when it's one this speaks, else the newest.
      const version = PROTOCOL_VERSIONS.includes(asked) ? asked : PROTOCOL_VERSIONS[0]
      reply(
        id,
        JSON.stringify({
          protocolVersion: version,
          capabilities: { tools: noOptions },
          serverInfo: { name, title: name, version: "0.0.0" },
          instructions: `Drives ${name}, a terminal app running on this computer, through its components. Call snapshot to see it, and act to use it.`,
        }),
      )
    } else if (method === "ping") {
      reply(id, "{}")
    } else if (method === "tools/list") {
      const tools = agentTools.map((tool) => ({
        name: tool.name,
        description: tool.description,
        inputSchema: tool.inputSchema,
        annotations: annotations[tool.name],
      }))
      reply(id, JSON.stringify({ tools }))
    } else if (method === "tools/call") {
      void call(id, stringOf(params?.name), params?.arguments)
    } else {
      fail(id, -32601, `no method "${method}"`)
    }
  })
  process.stdin.on("data", read)
}

/** @experimental */
interface AgentServerOptions {
  /** The app's command: `name mcp` is its MCP server. */
  name: string
  /** Decides each step an agent asks for, before it runs. */
  allow: (action: AgentAction) => boolean
}

/**
 * Lets AI agents use an app, given to `runApp` as its `agent`: `yourapp mcp` serves an MCP server
 * whose `snapshot` and `act` drive the app running in a terminal.
 * @experimental
 */
function agentServer(options: AgentServerOptions) {
  return {
    serve: () => {
      if (process.argv[2] !== "mcp") {
        return false
      }
      serveMcp(options.name)
      return true
    },
    listen: (app: AgentApp) => {
      const driver = createAgent(app, { allow: options.allow })
      listenForAgents(options.name, (tool, steps) =>
        JSON.stringify(tool === "act" ? driver.act({ steps }) : driver.snapshot()),
      )
    },
  }
}

export { agentServer, type AgentServerOptions, agentSocketPath, ask, listenForAgents, serveMcp }
