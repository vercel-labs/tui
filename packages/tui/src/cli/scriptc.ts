import { spawn, spawnSync } from "node:child_process"
import { existsSync, readFileSync, realpathSync, statSync } from "node:fs"
import { createRequire } from "node:module"
import { totalmem } from "node:os"
import { delimiter, dirname, isAbsolute, join, relative, resolve, sep } from "node:path"
import { fileURLToPath } from "node:url"
import {
  addCommand,
  packageManager,
  rebuildCommand,
  type PackageManager,
} from "./package-manager.ts"
import { jsonWriter, outputWriter } from "./text.ts"
import { hostPackageName, provisionToolchain, type Registry } from "./toolchain.ts"

// The compiler release a new project gets pinned to, and the one this command was tested against.
const SCRIPTC_VERSION = "0.6.0"
// scriptc 0.5's bin is a shell stub until its install script copies the compiler in, about 455
// bytes. scriptc 0.6 ships a launcher instead, which materializes the compiler on first use.
const STUB_BYTES = 4096

/** An error the command line prints as one `tui:` line. @internal */
class CommandError extends Error {
  exitCode: number

  constructor(message: string, exitCode = 1) {
    super(message)
    this.name = "CommandError"
    this.exitCode = exitCode
  }
}

/** Where scriptc is, and how to start it. @internal */
type Scriptc = {
  command: string
  packageDirectory: string | null
  version: string | null
  override: boolean
  // The host's native package this install is missing: tui downloads it from the npm registry.
  missing: { packageName: string; version: string } | null
}

/** The package directories a `scriptc` import resolves from, project first. @internal */
function packageDirectories(cwd: string) {
  const directories: string[] = []
  const bases = [join(cwd, "package.json"), fileURLToPath(import.meta.url)]
  for (const base of bases) {
    try {
      const manifest = createRequire(base).resolve("scriptc/package.json")
      directories.push(dirname(manifest))
    } catch {
      // The next base may resolve it, through workspaces or a PnP peer.
    }
  }
  return directories
}

/** The materialized compiler in a scriptc package, or null while the package is a stub. @internal */
function materializedBinary(directory: string) {
  const binary = join(directory, "bin", "scriptc.exe")
  try {
    const stat = statSync(binary)
    if (stat.size <= STUB_BYTES) {
      return null
    }
    if (process.platform !== "win32" && (stat.mode & 0o111) === 0) {
      return null
    }
    return binary
  } catch {
    return null
  }
}

/**
 * The launcher a scriptc package declares as its `scriptc` bin, or null when it declares the
 * compiler itself. scriptc 0.6 starts with no `bin/scriptc.exe`: its launcher materializes the
 * compiler on first use, so a fresh install is started through the launcher.
 * @internal
 */
function packageLauncher(directory: string) {
  try {
    const manifest = JSON.parse(readFileSync(join(directory, "package.json"), "utf8")) as {
      bin?: string | Record<string, string>
    }
    const declared = typeof manifest.bin === "string" ? manifest.bin : manifest.bin?.scriptc
    if (!declared) {
      return null
    }
    const launcher = resolve(directory, declared)
    if (launcher === join(directory, "bin", "scriptc.exe") || !existsSync(launcher)) {
      return null
    }
    return launcher
  } catch {
    return null
  }
}

/** A path shown relative to the project when it is inside it. @internal */
function shownPath(cwd: string, path: string) {
  const shown = relative(cwd, path)
  if (shown && !shown.startsWith("..") && !isAbsolute(shown)) {
    return shown.split(sep).join("/")
  }
  return path
}

/**
 * How to fetch a scriptc compiler whose install script a package manager skipped, named for the
 * package manager the project uses.
 * @internal
 */
function installHint(cwd: string, directory: string, manager: PackageManager) {
  const script = join(directory, "scripts", "install-native.mjs")
  const shown = shownPath(cwd, script)
  const quoted = /\s/.test(shown) ? `"${shown}"` : shown
  return `scriptc is installed but its compiler is missing. Run: ${rebuildCommand(manager) ?? `node ${quoted}`}`
}

/**
 * The host's native package when the installed scriptc does not have it, or null when it does.
 * Package managers that skip optional dependencies, and pruned installs, leave it out.
 * @internal
 */
function missingPlatformPackage(directory: string, version: string | null) {
  const packageName = hostPackageName()
  if (!packageName || !version) {
    return null
  }
  try {
    const manifest = createRequire(join(directory, "package.json")).resolve(
      `${packageName}/package.json`,
    )
    const installed = (JSON.parse(readFileSync(manifest, "utf8")) as { version?: string }).version
    if (installed === version) {
      return null
    }
  } catch {
    // Not resolvable from scriptc, so it is not installed beside it.
  }
  return { packageName, version }
}

/** The nearest `node_modules/.bin/scriptc` at or above a directory, or null. @internal */
function binShim(cwd: string) {
  const names = process.platform === "win32" ? ["scriptc.cmd", "scriptc.exe"] : ["scriptc"]
  let directory = resolve(cwd)
  for (;;) {
    for (const name of names) {
      const path = join(directory, "node_modules", ".bin", name)
      if (existsSync(path)) {
        return path
      }
    }
    const parent = dirname(directory)
    if (parent === directory) {
      return null
    }
    directory = parent
  }
}

/**
 * Whether a path is a directory or inside it. Both are real paths. @internal
 */
function isInside(root: string, path: string) {
  const inside = relative(root, path)
  return inside === "" || (!inside.startsWith("..") && !isAbsolute(inside))
}

/**
 * A command on PATH, or null. Only absolute entries are used, and entries that resolve inside
 * the project are skipped: a downloaded project must not be able to answer a tool lookup by
 * planting a file.
 * @internal
 */
function onPath(name: string, env: NodeJS.ProcessEnv, cwd = process.cwd()) {
  const names = process.platform === "win32" ? [`${name}.exe`, `${name}.cmd`, name] : [name]
  let project: string
  try {
    project = realpathSync(cwd)
  } catch {
    project = resolve(cwd)
  }
  for (const entry of (env.PATH ?? "").split(delimiter)) {
    const directory = entry.replace(/^"|"$/g, "")
    if (!directory || !isAbsolute(directory)) {
      continue
    }
    let real: string
    try {
      real = realpathSync(resolve(directory))
    } catch {
      continue
    }
    if (isInside(project, real)) {
      continue
    }
    for (const candidate of names) {
      const path = join(real, candidate)
      if (existsSync(path)) {
        return path
      }
    }
  }
  return null
}

/** Reads the version a scriptc package installed. @internal */
function packageVersion(directory: string) {
  try {
    const manifest = JSON.parse(readFileSync(join(directory, "package.json"), "utf8")) as {
      version?: string
    }
    return manifest.version ?? null
  } catch {
    return null
  }
}

/**
 * Finds scriptc. `TUI_SCRIPTC` wins; then the project's install, then the install beside the
 * tui package (which is how Yarn PnP finds the dependency); then `node_modules/.bin`; then
 * `PATH`. An install whose compiler is missing is reported with the one command that fixes it,
 * in the package manager the project uses.
 * @internal
 */
function findScriptc(options: { cwd?: string; env?: NodeJS.ProcessEnv } = {}) {
  const cwd = resolve(options.cwd ?? process.cwd())
  const env = options.env ?? process.env
  const override = env.TUI_SCRIPTC
  if (override) {
    const path = resolve(cwd, override)
    if (!existsSync(path)) {
      throw new CommandError(`TUI_SCRIPTC points to "${override}", which does not exist.`)
    }
    return {
      command: path,
      packageDirectory: null,
      version: null,
      override: true,
      missing: null,
    }
  }
  for (const directory of packageDirectories(cwd)) {
    const binary = materializedBinary(directory)
    if (binary) {
      return {
        command: binary,
        packageDirectory: directory,
        version: packageVersion(directory),
        override: false,
        missing: null,
      }
    }
    const launcher = packageLauncher(directory)
    if (launcher) {
      const version = packageVersion(directory)
      return {
        command: launcher,
        packageDirectory: directory,
        version,
        override: false,
        missing: missingPlatformPackage(directory, version),
      }
    }
    throw new CommandError(installHint(cwd, directory, packageManager(cwd, env)))
  }
  const shim = binShim(cwd)
  if (shim) {
    return { command: shim, packageDirectory: null, version: null, override: false, missing: null }
  }
  const found = onPath("scriptc", env, cwd)
  if (found) {
    return { command: found, packageDirectory: null, version: null, override: false, missing: null }
  }
  throw new CommandError(
    `scriptc is not installed. Add it with: ${addCommand(packageManager(cwd, env))}`,
  )
}

/** Sets the compiler's Node.js heap without discarding the caller's own Node options. @internal */
function scriptcEnv(env: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv {
  const options = env.NODE_OPTIONS ?? ""
  if (options.includes("--max-old-space-size")) {
    return { ...env }
  }
  const megabytes = Math.min(8192, Math.max(2048, Math.floor(totalmem() / 1024 / 1024 / 2)))
  return { ...env, NODE_OPTIONS: `${options} --max-old-space-size=${megabytes}`.trim() }
}

/** Quotes one argument for a Windows command line. @internal */
function quoteWindows(value: string) {
  return /[\s"&|<>^]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value
}

/** The process and arguments that start scriptc, through `cmd.exe` for a `.cmd` shim. @internal */
function commandLine(tool: Scriptc, args: readonly string[]) {
  if (process.platform === "win32" && /\.(cmd|bat)$/i.test(tool.command)) {
    const line = [quoteWindows(tool.command), ...args.map(quoteWindows)].join(" ")
    return {
      command: process.env.ComSpec ?? "cmd.exe",
      args: ["/d", "/s", "/c", line],
      verbatim: true,
    }
  }
  if (/\.(mjs|cjs|js)$/i.test(tool.command)) {
    return { command: process.execPath, args: [tool.command, ...args], verbatim: false }
  }
  return { command: tool.command, args: [...args], verbatim: false }
}

/** A spawn failure as the one line that explains how to fix it. @internal */
function spawnMessage(tool: Scriptc, error: NodeJS.ErrnoException) {
  if (error.code === "EACCES") {
    return `cannot run ${tool.command}: permission denied. Check that the compiler and its tools are executable.`
  }
  if (error.code === "ENOENT") {
    return `cannot run ${tool.command}: the file is missing. Reinstall scriptc.`
  }
  return `cannot run scriptc: ${error.message}`
}

/**
 * The tool to start. A toolchain the package manager left out is downloaded from the npm registry
 * into the cache first, and the launcher that materializes the compiler from it is started.
 * @internal
 */
async function resolveToolchain(
  tool: Scriptc,
  options: { env?: NodeJS.ProcessEnv; registry?: Registry } = {},
) {
  if (!tool.missing || !tool.packageDirectory) {
    return tool
  }
  const { packageName, version } = tool.missing
  try {
    const command = await provisionToolchain({
      scriptcDirectory: tool.packageDirectory,
      packageName,
      version,
      env: options.env,
      registry: options.registry,
      onDownload: () => {
        process.stderr.write(
          `${packageName}@${version} is missing from this install. Downloading it from the npm registry.\n`,
        )
      },
    })
    return { ...tool, command, missing: null }
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    throw new CommandError(`could not download ${packageName}@${version}: ${message}`)
  }
}

/**
 * Runs scriptc, passing its output through unharmed except for terminal control, and resolves with
 * its exit code. With `json`, diagnostic values keep their characters as `\u` escapes instead.
 * @internal
 */
async function runScriptc(
  tool: Scriptc,
  args: readonly string[],
  options: { cwd?: string; env?: NodeJS.ProcessEnv; json?: boolean; registry?: Registry } = {},
) {
  const line = commandLine(
    await resolveToolchain(tool, { env: options.env, registry: options.registry }),
    args,
  )
  const child = spawn(line.command, line.args, {
    cwd: options.cwd,
    env: options.env,
    stdio: ["inherit", "pipe", "pipe"],
    windowsVerbatimArguments: line.verbatim,
  })
  child.stdout?.setEncoding("utf8")
  child.stderr?.setEncoding("utf8")
  const out = options.json ? jsonWriter(process.stdout) : outputWriter(process.stdout)
  const err = outputWriter(process.stderr)
  child.stdout?.on("data", out)
  child.stderr?.on("data", err)
  return await new Promise<number>((resolvePromise, reject) => {
    child.on("error", (error: NodeJS.ErrnoException) => {
      reject(new CommandError(spawnMessage(tool, error)))
    })
    child.on("close", (code, signal) => {
      if (signal === "SIGKILL") {
        reject(
          new CommandError(
            "the compiler was killed by the system (SIGKILL), likely out of memory. Free memory, then try again.",
          ),
        )
        return
      }
      resolvePromise(code ?? (signal ? 1 : 0))
    })
  })
}

/**
 * Runs scriptc with `--version`. `ran` is false when the file exists but cannot start, such as
 * without the execute bit, with a bad interpreter, or when it is not an executable at all.
 * @internal
 */
function scriptcVersion(tool: Scriptc, env: NodeJS.ProcessEnv = process.env) {
  const line = commandLine(tool, ["--version"])
  const result = spawnSync(line.command, line.args, {
    encoding: "utf8",
    env,
    timeout: 60000,
    windowsVerbatimArguments: line.verbatim,
  })
  if (result.status !== 0) {
    return { ran: false, version: null }
  }
  return {
    ran: true,
    version: /(\d+\.\d+\.\d+)/.exec(`${result.stdout}${result.stderr}`)?.[1] ?? null,
  }
}

export {
  CommandError,
  commandLine,
  findScriptc,
  installHint,
  isInside,
  materializedBinary,
  missingPlatformPackage,
  onPath,
  packageDirectories,
  resolveToolchain,
  runScriptc,
  SCRIPTC_VERSION,
  scriptcEnv,
  scriptcVersion,
  shownPath,
  type Scriptc,
}
