import {
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  realpathSync,
  renameSync,
  rmSync,
} from "node:fs"
import { mkdir, readdir, readFile, writeFile } from "node:fs/promises"
import { basename, dirname, join, resolve } from "node:path"
import { exampleFile } from "./examples.ts"
import { examplesDirectory, packageVersion, toPackageImports } from "./files.ts"
import { SCRIPTC_VERSION } from "./scriptc.ts"

const APP = `import { runApp, text } from "tui"

runApp({
  view: (frame) => {
    text(frame, 0, 0, "Hello from tui")
    text(frame, 0, 2, "Press Ctrl+C to quit.", frame.theme.muted)
  },
})
`

/** @internal */
function packageJson(name: string) {
  const version = packageVersion()
  return `${JSON.stringify(
    {
      name,
      private: true,
      type: "module",
      scripts: {
        dev: "node app.ts",
        build: "tui build",
        check: "tui check",
        start: "tui run",
      },
      dependencies: {
        tui: version ? `^${version}` : "latest",
      },
      devDependencies: {
        scriptc: SCRIPTC_VERSION,
      },
    },
    null,
    2,
  )}\n`
}

/** The top-level entry a relative path belongs to. @internal */
function topLevel(path: string) {
  return path.split(/[\\/]+/)[0] ?? path
}

/**
 * Moves one staged entry into place. A link or directory that appeared in the window before the
 * rename is refused, and on POSIX a link that appears at the last moment is replaced by the
 * rename itself, never followed.
 * @internal
 */
function place(
  staging: string,
  target: string,
  name: string,
  beforeRename?: (name: string) => void,
) {
  const destination = join(target, name)
  if (pathExists(destination)) {
    throw new Error(`refusing to overwrite ${name}`)
  }
  beforeRename?.(name)
  try {
    renameSync(join(staging, name), destination)
  } catch (error) {
    if (pathExists(destination)) {
      throw new Error(`refusing to overwrite ${name}`, { cause: error })
    }
    throw error
  }
}

/** Whether a path exists, including a dangling symbolic link. @internal */
function pathExists(path: string) {
  try {
    lstatSync(path)
    return true
  } catch {
    return false
  }
}

/** A package name from a directory, in lowercase with only the characters npm allows. @internal */
function nameOf(directory: string) {
  const name = basename(directory)
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, "-")
    .replace(/^[._-]+|[._-]+$/g, "")
  return name || "tui-app"
}

/** The files an example needs: its own, and the shared modules it imports. @internal */
async function exampleFiles(directory: string, name: string) {
  const file = exampleFile(directory, name)
  const shared = join(directory, "shared")
  if (!file || !existsSync(file)) {
    throw new Error(`no example named "${name}"`)
  }
  const text = await readFile(file, "utf8")
  const files = new Map<string, string>([["app.ts", toPackageImports(text)]])
  if (/["']\.\/shared\//.test(text) && existsSync(shared)) {
    const entries = (await readdir(shared, { withFileTypes: true })).filter(
      (entry) => entry.isFile() && entry.name.endsWith(".ts"),
    )
    await Promise.all(
      entries.map(async (entry) => {
        const source = await readFile(join(shared, entry.name), "utf8")
        files.set(join("shared", entry.name), toPackageImports(source))
      }),
    )
  }
  return files
}

/**
 * Writes `app.ts` and `package.json` to a directory, or copies an example's files. Refuses to
 * replace a file that exists. Returns the paths it wrote, relative to the directory.
 * @internal
 */
async function scaffold(
  directory: string,
  options: {
    example?: string
    beforeRename?: (name: string) => void
  } = {},
) {
  const target = resolve(directory)
  const files = new Map<string, string>()
  if (options.example) {
    const examples = examplesDirectory()
    if (!examples) {
      throw new Error("cannot find the examples")
    }
    for (const [path, text] of await exampleFiles(examples, options.example)) {
      files.set(path, text)
    }
  } else {
    files.set("app.ts", APP)
  }
  files.set("package.json", packageJson(nameOf(target)))

  const names = [...new Set([...files.keys()].map((path) => topLevel(path)))]
  const existing = names.filter((name) => pathExists(join(target, name)))
  if (existing.length > 0) {
    throw new Error(`refusing to overwrite ${existing.join(", ")}`)
  }

  mkdirSync(target, { recursive: true })
  const root = realpathSync(target)
  let staging: string
  try {
    staging = mkdtempSync(join(dirname(root), ".tui-init-"))
  } catch {
    staging = mkdtempSync(join(root, ".tui-init-"))
  }
  try {
    await Promise.all(
      [...files].map(async ([path, text]) => {
        const to = join(staging, path)
        await mkdir(dirname(to), { recursive: true })
        await writeFile(to, text)
      }),
    )
    for (const name of names) {
      place(staging, root, name, options.beforeRename)
    }
  } finally {
    rmSync(staging, { recursive: true, force: true })
  }
  return [...files.keys()]
}

export { scaffold }
