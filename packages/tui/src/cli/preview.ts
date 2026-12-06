import { type ChildProcess, spawn } from "node:child_process"
import { preparedExample } from "./run.ts"
import { createScreen, type Screen } from "./screen.ts"

// How long a selection rests before its example starts: holding an arrow key starts none.
const SETTLE = 110

/**
 * What a previewed example loads first: its output is a pipe to the launcher, so it's told it
 * has a terminal of the pane's size, and it quits when the launcher goes away.
 */
function preload(columns: number, rows: number) {
  const code = [
    "const o=process.stdout,i=process.stdin",
    `Object.defineProperties(o,{isTTY:{value:true},columns:{value:${columns}},rows:{value:${rows}}})`,
    "Object.defineProperty(i,'isTTY',{value:true})",
    "i.setRawMode=()=>i",
    "i.on('end',()=>process.exit(0))",
    "o.on('error',()=>process.exit(0))",
  ].join(";")
  return `data:text/javascript,${encodeURIComponent(code)}`
}

/** An example running in a pane: what it has drawn, and whether it still runs. @internal */
interface Preview {
  name: string
  screen: Screen
  /** The rows at the top of its screen that the pane leaves out. */
  header: number
  /** `starting` until it draws, `live` while it runs, `ended` once it quits. */
  state: "starting" | "live" | "ended"
}

/**
 * Runs the example the launcher is on in a child process and keeps what it draws, so the pane
 * shows the example itself, running. One example runs at a time; it gets no keys.
 * @internal
 */
function createPreviews(onChange: () => void) {
  let wanted = ""
  let current: Preview | null = null
  let last: Preview | null = null
  let child: ChildProcess | null = null
  let timer: ReturnType<typeof setTimeout> | null = null
  let started = false

  function kill() {
    if (child) {
      child.removeAllListeners()
      child.stdout?.removeAllListeners()
      child.stdout?.destroy()
      child.stdin?.destroy()
      child.kill("SIGKILL")
      child = null
    }
  }

  async function start(name: string, columns: number, rows: number, header: number) {
    const key = `${name} ${columns} ${rows} ${header}`
    const preview: Preview = {
      name,
      screen: createScreen(columns, rows + header),
      header,
      state: "starting",
    }
    let file: string
    try {
      file = await preparedExample(name)
    } catch {
      if (key === wanted) {
        kill()
        preview.state = "ended"
        current = preview
        onChange()
      }
      return
    }
    if (key !== wanted) {
      return
    }
    kill()
    current = preview
    const env: Record<string, string | undefined> = { ...process.env, TERM: "xterm-256color" }
    delete env.TMUX
    const spawned = spawn(process.execPath, ["--import", preload(columns, rows + header), file], {
      stdio: ["pipe", "pipe", "ignore"],
      env,
    })
    child = spawned
    spawned.stdin?.on("error", () => {})
    spawned.stdout?.on("data", (chunk: Uint8Array) => {
      preview.screen.write(chunk)
      last = preview
      if (preview.state === "starting") {
        preview.state = "live"
      }
      onChange()
    })
    const ended = () => {
      if (child === spawned) {
        child = null
      }
      preview.screen.end()
      preview.state = "ended"
      onChange()
    }
    spawned.on("error", ended)
    spawned.on("exit", ended)
    onChange()
  }

  return {
    /** The example in the pane, or null before the first one starts. */
    current: () => current,
    /** The example that drew most recently, which may have stopped since. */
    last: () => last,
    /**
     * Shows `name` in `columns` by `rows`, once the selection has rested on it. The example runs
     * `header` rows taller than that, and those rows at its top aren't shown.
     */
    show(name: string, columns: number, rows: number, header: number = 0) {
      const key = `${name} ${columns} ${rows} ${header}`
      if (key === wanted) {
        return
      }
      wanted = key
      if (timer) {
        clearTimeout(timer)
      }
      // The first one starts at once: it's what the launcher opens with.
      timer = setTimeout(
        () => {
          timer = null
          void start(name, columns, rows, header)
        },
        started ? SETTLE : 0,
      )
      started = true
    },
    /** Stops the example and shows nothing. */
    stop() {
      wanted = ""
      if (timer) {
        clearTimeout(timer)
        timer = null
      }
      kill()
      current = null
      last = null
    },
  }
}

/** @internal */
type Previews = ReturnType<typeof createPreviews>

export { createPreviews, type Preview, type Previews }
