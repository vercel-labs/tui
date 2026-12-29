import { spawnSync } from "node:child_process"
import { existsSync, readFileSync } from "node:fs"
import { isAbsolute, join } from "node:path"
import { findEntry, moduleTypeHint } from "./entry.ts"
import { packageVersion } from "./files.ts"
import { findScriptc, onPath, SCRIPTC_VERSION, scriptcVersion, shownPath } from "./scriptc.ts"
import { jsonText, printable } from "./text.ts"

const DOCTOR_HELP = `Check the compiler, the native toolchain, the project, and the terminal.

Usage:
  npx tui doctor [options]

Options:
  --json   Print the report as JSON.
  -h, --help   Show this message.
`

type Tool = { name: string; text: string }

/**
 * The first version line of the first program found on PATH, or null. Tools are resolved to an
 * absolute path outside the project and started without a shell.
 * @internal
 */
function programVersion(
  env: NodeJS.ProcessEnv,
  names: readonly string[],
  args: readonly string[] = ["--version"],
  cwd = process.cwd(),
) {
  for (const name of names) {
    const path = onPath(name, env, cwd)
    if (!path) {
      continue
    }
    const result = spawnSync(path, args, {
      encoding: "utf8",
      env,
      shell: false,
      timeout: 30000,
    })
    if (result.status === 0) {
      const text = `${result.stdout ?? ""}${result.stderr ?? ""}`.split("\n")[0]?.trim()
      if (text) {
        return { name, text }
      }
    }
  }
  return null
}

/** A tool's name and version for the report. @internal */
function toolLabel(tool: Tool | null) {
  if (!tool) {
    return "missing"
  }
  const version = /(\d+\.\d+(?:\.\d+)?)/.exec(tool.text)?.[1]
  return version ? `${tool.name} ${version}` : tool.name
}

/** The linker scriptc will use: `SCRIPTC_LINKER`, `ld.lld`, or `ld`. @internal */
function findLinker(env: NodeJS.ProcessEnv, cwd = process.cwd()) {
  const setting = env.SCRIPTC_LINKER
  if (setting) {
    const path = isAbsolute(setting)
      ? existsSync(setting)
        ? setting
        : null
      : onPath(setting, env, cwd)
    return path ? { name: setting, text: path } : null
  }
  return programVersion(env, ["ld.lld", "ld"], ["--version"], cwd)
}

/** The platform's toolchain hint when something is missing. @internal */
function toolchainHint(platform: NodeJS.Platform) {
  if (platform === "win32") {
    return "Windows builds need zig on your PATH: https://ziglang.org/download/"
  }
  if (platform === "darwin") {
    return "native builds need Xcode Command Line Tools: xcode-select --install"
  }
  return "native builds need clang and a linker. On Debian or Ubuntu: sudo apt-get install clang lld binutils libc6-dev"
}

/** The project's entry, or null. @internal */
function projectEntry(cwd: string) {
  try {
    return shownPath(cwd, findEntry(cwd))
  } catch {
    return null
  }
}

/** Everything `tui doctor` reports. @internal */
function doctorReport(cwd: string, env: NodeJS.ProcessEnv) {
  const checks: { name: string; ok: boolean; detail: string | null }[] = []
  const version = packageVersion()

  const major = Number(process.versions.node.split(".")[0])
  const nodeOk = Number.isFinite(major) && major >= 24
  checks.push({
    name: "node",
    ok: nodeOk,
    detail: nodeOk ? null : `Node.js 24 or later is required (found ${process.version}).`,
  })

  let scriptc: {
    expected: string
    installed: string | null
    path: string | null
    override: boolean
    download: boolean
    error: string | null
  } = {
    expected: SCRIPTC_VERSION,
    installed: null,
    path: null,
    override: Boolean(env.TUI_SCRIPTC),
    download: false,
    error: null,
  }
  try {
    const tool = findScriptc({ cwd, env })
    // A toolchain the package manager left out is downloaded on the first build, so doctor names
    // the version scriptc reports rather than starting a download.
    const reported = tool.missing ? { ran: true, version: tool.version } : scriptcVersion(tool, env)
    scriptc = {
      ...scriptc,
      installed: reported.version ?? tool.version,
      path: tool.command,
      download: tool.missing !== null,
      error: reported.ran
        ? null
        : `scriptc at ${tool.command} did not run. Check that it is executable, or reinstall scriptc.`,
    }
  } catch (error) {
    scriptc = { ...scriptc, error: error instanceof Error ? error.message : String(error) }
  }
  checks.push({
    name: "scriptc",
    ok: scriptc.path !== null && scriptc.error === null,
    detail: scriptc.error,
  })

  const clang = programVersion(env, ["clang"], ["--version"], cwd)
  const linker = findLinker(env, cwd)
  const zig = process.platform === "win32" ? programVersion(env, ["zig"], ["version"], cwd) : null
  const override = env.SCRIPTC_LINKER
  const toolchainOk =
    process.platform === "win32"
      ? override
        ? linker !== null
        : zig !== null
      : clang !== null && (process.platform === "darwin" || linker !== null)
  const missingOverride =
    override && !linker ? `SCRIPTC_LINKER points to "${override}", which was not found.` : null
  checks.push({
    name: "toolchain",
    ok: toolchainOk,
    detail: toolchainOk ? null : (missingOverride ?? toolchainHint(process.platform)),
  })

  const manifest = join(cwd, "package.json")
  let project: {
    package: boolean
    name: string | null
    moduleType: boolean | null
    entry: string | null
  } = { package: false, name: null, moduleType: null, entry: null }
  if (existsSync(manifest)) {
    try {
      const parsed = JSON.parse(readFileSync(manifest, "utf8")) as {
        name?: string
        type?: string
      }
      project = {
        package: true,
        name: parsed.name ?? null,
        moduleType: parsed.type === "module" ? true : parsed.type === "commonjs" ? false : null,
        entry: projectEntry(cwd),
      }
    } catch {
      project = { package: true, name: null, moduleType: null, entry: null }
    }
    const blocked = project.entry === null ? null : moduleTypeHint(cwd, join(cwd, project.entry))
    checks.push({
      name: "project",
      ok: project.entry !== null && blocked === null,
      detail:
        project.entry === null
          ? "could not find an entry file. Add app.ts, or pass a file to tui build."
          : blocked,
    })
  }

  const terminal = {
    tty: Boolean(process.stdout.isTTY),
    term: env.TERM ?? null,
    colorTerm: env.COLORTERM ?? null,
    columns: process.stdout.columns ?? null,
    rows: process.stdout.rows ?? null,
  }

  return {
    ok: checks.every((check) => check.ok),
    tui: { version },
    scriptc,
    node: { version: process.version, supported: nodeOk },
    toolchain: {
      platform: process.platform,
      arch: process.arch,
      clang: clang ? toolLabel(clang) : null,
      linker: linker ? toolLabel(linker) : null,
      zig: zig ? toolLabel(zig) : null,
    },
    project,
    terminal,
    checks,
  }
}

/** Prints the human-readable report. @internal */
function printReport(report: ReturnType<typeof doctorReport>) {
  const lines: [string, string][] = []
  lines.push(["tui", report.tui.version || "unknown"])
  const scriptcVersionText =
    report.scriptc.installed ?? (report.scriptc.path ? "unknown" : "not found")
  const download = report.scriptc.download ? ", downloaded on first build" : ""
  lines.push([
    "scriptc",
    `${printable(scriptcVersionText)} (tested with ${report.scriptc.expected}${download})`,
  ])
  if (report.scriptc.path) {
    lines.push(["", printable(report.scriptc.path)])
  }
  lines.push(["Node.js", report.node.version])
  const toolchain = [report.toolchain.clang, report.toolchain.linker, report.toolchain.zig]
    .filter((tool) => tool !== null)
    .join(", ")
  lines.push([
    "Toolchain",
    `${printable(toolchain) || "missing"} (${report.toolchain.platform}-${report.toolchain.arch})`,
  ])
  if (report.project.package) {
    const type =
      report.project.moduleType === null
        ? "no module type"
        : report.project.moduleType
          ? '"type": "module"'
          : '"type": "commonjs"'
    const entry = report.project.entry ? `, entry: ${printable(report.project.entry)}` : ""
    lines.push(["Project", `${printable(report.project.name ?? "unnamed")} (${type}${entry})`])
  }
  const size =
    report.terminal.columns && report.terminal.rows
      ? `, ${report.terminal.columns}x${report.terminal.rows}`
      : ""
  lines.push([
    "Terminal",
    `${printable(report.terminal.term ?? "unknown")}${report.terminal.colorTerm ? `, ${printable(report.terminal.colorTerm)}` : ""}${size}${report.terminal.tty ? " (TTY)" : ""}`,
  ])
  const width = Math.max(...lines.map(([label]) => label.length))
  console.log("tui doctor\n")
  for (const [label, text] of lines) {
    console.log(label ? `  ${label.padEnd(width)}  ${text}` : `  ${" ".repeat(width)}  ${text}`)
  }
  if (report.ok) {
    console.log("\nAll checks passed.")
  }
}

/** Runs `tui doctor`. @internal */
async function doctorCommand(args: readonly string[]) {
  if (args.includes("-h") || args.includes("--help")) {
    process.stdout.write(DOCTOR_HELP)
    return 0
  }
  let json = false
  for (const arg of args) {
    if (arg === "--json") {
      json = true
    } else if (arg.startsWith("-")) {
      process.stderr.write(`tui: unknown option ${printable(arg)}\n`)
      return 1
    }
  }
  const report = doctorReport(process.cwd(), process.env)
  if (json) {
    console.log(jsonText(report))
  } else {
    printReport(report)
    for (const check of report.checks) {
      if (!check.ok && check.detail) {
        console.error(`tui: ${printable(check.detail)}`)
      }
    }
  }
  return report.ok ? 0 : 1
}

export { DOCTOR_HELP, doctorCommand, doctorReport, programVersion }
