import { spawn } from "node:child_process"
import { existsSync, mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { CURSOR_DEFAULT, LEAVE, MOUSE_OFF } from "../terminal/terminal.ts"
import {
  encodeDefine,
  executeBuild,
  entryName,
  type Optimization,
  windowsOutput,
  withNodeEnv,
} from "./build.ts"
import { entryArgument, findEntry, moduleTypeHint } from "./entry.ts"
import { CommandError } from "./scriptc.ts"
import { printable } from "./text.ts"

const RUN_HELP = `Build the app and run the executable.

Usage:
  npx tui run [entry] [options] [-- <args>]

Arguments after -- go to the app, so it can take flags of its own.

Options:
  --release              Optimize for release and strip symbols.
  --dev                  Build without optimizing, for a fast build. The default.
  --speed                Optimize for speed. The executable is larger.
  --strict               Fail on the findings that measure performance and static rules.
  --static               Link the C library into the executable. Linux only.
  --define <key=value>   Set a define. The value is read as a JSON string. Repeatable.
  -h, --help             Show this message.
`

/** The arguments for `tui run`. @internal */
function parseRunArguments(args: readonly string[]) {
  const positional: string[] = []
  const defines: string[] = []
  const program: string[] = []
  let optimize: Optimization = "dev"
  let mode: string | undefined
  let strip = false
  let staticLink = false
  let strict = false
  let help = false
  let rest = false

  const choose = (next: string) => {
    if (mode) {
      throw new CommandError("choose one of --release, --dev, and --speed")
    }
    mode = next
    optimize = next === "release" ? "release" : next === "speed" ? "speed" : "dev"
    strip = next !== "dev"
  }
  const value = (index: number, name: string) => {
    const next = args[index]
    if (next === undefined) {
      throw new CommandError(`${name} takes a value`)
    }
    return next
  }

  for (let index = 0; index < args.length; index++) {
    const arg = args[index]
    if (rest) {
      program.push(arg)
    } else if (arg === "--") {
      rest = true
    } else if (arg === "-h" || arg === "--help") {
      help = true
    } else if (arg === "--release") {
      choose("release")
    } else if (arg === "--dev") {
      choose("dev")
    } else if (arg === "--speed") {
      choose("speed")
    } else if (arg === "--strict") {
      strict = true
    } else if (arg === "--static") {
      staticLink = true
    } else if (arg === "--define") {
      defines.push(value(++index, arg))
    } else if (arg.startsWith("--define=")) {
      defines.push(arg.slice("--define=".length))
    } else if (arg.startsWith("-")) {
      throw new CommandError(`unknown option ${arg}`)
    } else {
      positional.push(arg)
    }
  }
  if (positional.length > 1) {
    throw new CommandError("takes one entry file")
  }
  return { positional, program, optimize, strip, staticLink, strict, defines, help }
}

/**
 * What a parent writes when it gives the terminal back: the app's modes, and the cursor's shape
 * when the app was stopped before it could give it back itself. @internal
 */
function restoreBytes(resetShape: boolean) {
  return LEAVE + MOUSE_OFF + (resetShape ? CURSOR_DEFAULT : "")
}

/** Writes the terminal-restore sequence on Windows, where the app's signal handlers never run. @internal */
function restoreTerminal(resetShape = false) {
  if (process.platform !== "win32" || !process.stdout.isTTY) {
    return
  }
  process.stdout.write(restoreBytes(resetShape))
}

/** Runs a built program in this terminal and resolves with its exit code. @internal */
async function runProgram(binary: string, args: readonly string[], cwd: string) {
  const child = spawn(binary, args, { cwd, stdio: "inherit" })
  let stoppedBy: "SIGINT" | "SIGTERM" | null = null
  const stop = (signal: "SIGINT" | "SIGTERM") => {
    stoppedBy = signal
    child.kill()
    // The app is killed before it can give its cursor shape back.
    restoreTerminal(true)
  }
  const onSigint = () => stop("SIGINT")
  const onSigterm = () => stop("SIGTERM")
  // Windows has no signal delivery to the child from the parent, so the parent restores the
  // terminal itself. On POSIX the child is in the foreground group and restores its own.
  if (process.platform === "win32") {
    process.once("SIGINT", onSigint)
    process.once("SIGTERM", onSigterm)
  }
  return await new Promise<number>((resolvePromise, reject) => {
    child.on("error", (error: NodeJS.ErrnoException) => {
      if (process.platform === "win32") {
        process.off("SIGINT", onSigint)
        process.off("SIGTERM", onSigterm)
        restoreTerminal()
      }
      reject(new CommandError(`cannot run ${binary}: ${error.message}`))
    })
    child.on("exit", (code, signal) => {
      if (process.platform === "win32") {
        process.off("SIGINT", onSigint)
        process.off("SIGTERM", onSigterm)
        // A child that ran its own restore has already given its cursor shape back.
        restoreTerminal(stoppedBy !== null)
      }
      if (stoppedBy === "SIGINT") {
        resolvePromise(130)
      } else if (stoppedBy) {
        resolvePromise(143)
      } else {
        resolvePromise(code ?? (signal ? 1 : 0))
      }
    })
  })
}

/** Runs `tui run`. @internal */
async function runNativeCommand(args: readonly string[]) {
  const cwd = process.cwd()
  const options = parseRunArguments(args)
  if (options.help) {
    process.stdout.write(RUN_HELP)
    return 0
  }
  const entry = findEntry(cwd, options.positional[0])
  const blocked = moduleTypeHint(cwd, entry)
  if (blocked) {
    throw new CommandError(blocked)
  }
  const name = entryName(entry)
  // The build output lives in a fresh private directory, so a project file cannot be swapped for
  // a link between the build and the run.
  const runDirectory = mkdtempSync(join(tmpdir(), "tui-run-"))
  const out = join(runDirectory, windowsOutput(name, process.platform))
  try {
    const code = await executeBuild(
      {
        entry: entryArgument(cwd, entry),
        out,
        optimize: options.optimize,
        strip: options.strip,
        static: options.staticLink,
        strict: options.strict,
        defines: withNodeEnv(
          options.defines.map(encodeDefine),
          options.optimize === "dev" ? "development" : "production",
        ),
        json: false,
      },
      cwd,
    )
    if (code !== 0) {
      return code
    }
    if (!existsSync(out)) {
      throw new CommandError(`the build did not write ${printable(out)}`)
    }
    process.stderr.write(`Running ${printable(out)}\n`)
    return await runProgram(out, options.program, cwd)
  } finally {
    try {
      rmSync(runDirectory, { recursive: true, force: true })
    } catch {
      // The app may still hold the executable on Windows; the temporary directory is disposable.
    }
  }
}

export { parseRunArguments, restoreBytes, restoreTerminal, RUN_HELP, runNativeCommand, runProgram }
