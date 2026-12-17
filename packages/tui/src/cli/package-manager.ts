import { existsSync, readFileSync } from "node:fs"
import { join } from "node:path"

/** The package managers tui names in its hints. @internal */
type PackageManager = "npm" | "pnpm" | "yarn" | "bun"

// Lockfiles, in the order one is believed when a project has more than one.
const LOCKFILES: readonly (readonly [string, PackageManager])[] = [
  ["pnpm-lock.yaml", "pnpm"],
  ["bun.lock", "bun"],
  ["bun.lockb", "bun"],
  ["yarn.lock", "yarn"],
  ["package-lock.json", "npm"],
]

/** The package manager named by `npm_config_user_agent`, or null. */
function fromUserAgent(env: NodeJS.ProcessEnv) {
  const agent = env.npm_config_user_agent ?? ""
  const name = agent.slice(0, agent.indexOf("/") < 0 ? agent.length : agent.indexOf("/"))
  if (name === "npm" || name === "pnpm" || name === "yarn" || name === "bun") {
    return name
  }
  return null
}

/** The package manager a project's `packageManager` field names, or null. */
function fromManifest(cwd: string) {
  try {
    const manifest = JSON.parse(readFileSync(join(cwd, "package.json"), "utf8")) as {
      packageManager?: string
    }
    const name = (manifest.packageManager ?? "").split("@")[0]
    if (name === "npm" || name === "pnpm" || name === "yarn" || name === "bun") {
      return name
    }
  } catch {
    // No manifest, or one that is not JSON: the lockfile decides.
  }
  return null
}

/**
 * The package manager that installed the project: the one running this process, then the one a
 * lockfile names, then the one `package.json` names, then npm.
 * @internal
 */
function packageManager(cwd: string, env: NodeJS.ProcessEnv = process.env): PackageManager {
  const running = fromUserAgent(env)
  if (running) {
    return running
  }
  for (const [file, manager] of LOCKFILES) {
    if (existsSync(join(cwd, file))) {
      return manager
    }
  }
  return fromManifest(cwd) ?? "npm"
}

/** The command that adds scriptc as a development dependency. @internal */
function addCommand(manager: PackageManager) {
  if (manager === "pnpm") {
    return "pnpm add -D scriptc"
  }
  if (manager === "yarn") {
    return "yarn add -D scriptc"
  }
  if (manager === "bun") {
    return "bun add -d scriptc"
  }
  return "npm install -D scriptc"
}

/** The command that reruns a dependency's install script, or null when the manager has none. @internal */
function rebuildCommand(manager: PackageManager) {
  if (manager === "pnpm") {
    return "pnpm approve-builds, then pnpm rebuild scriptc"
  }
  if (manager === "npm") {
    return "npm rebuild scriptc"
  }
  return null
}

export {
  addCommand,
  fromManifest,
  fromUserAgent,
  packageManager,
  rebuildCommand,
  type PackageManager,
}
