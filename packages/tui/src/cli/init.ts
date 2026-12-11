import {
  closeSync,
  constants,
  existsSync,
  fstatSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  openSync,
  readdirSync,
  renameSync,
  rmSync,
  statSync,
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

const DIRECTORY_FLAGS =
  constants.O_RDONLY |
  ((constants as { O_DIRECTORY?: number }).O_DIRECTORY ?? 0) |
  ((constants as { O_NOFOLLOW?: number }).O_NOFOLLOW ?? 0)

/** The identity of a directory: its device and inode. @internal */
type Identity = { dev: bigint; ino: bigint }

/** @internal */
function sameIdentity(a: Identity, b: Identity) {
  return a.dev === b.dev && a.ino === b.ino
}

/** The identity of the current directory. @internal */
function currentIdentity() {
  const stat = statSync(".", { bigint: true })
  return { dev: stat.dev, ino: stat.ino }
}

/**
 * Opens a directory that is not a link and returns its handle and identity. The path is checked
 * again after opening, so a swap during the open is caught before anything is written.
 * @internal
 */
function holdDirectory(path: string) {
  const before = lstatSync(path, { bigint: true })
  if (before.isSymbolicLink() || !before.isDirectory()) {
    throw new Error(`refusing to write through "${path}": it is not a directory`)
  }
  const fd = openSync(path, DIRECTORY_FLAGS)
  const held = fstatSync(fd, { bigint: true })
  const identity = { dev: held.dev, ino: held.ino }
  const after = lstatSync(path, { bigint: true })
  if (
    after.isSymbolicLink() ||
    !after.isDirectory() ||
    !sameIdentity({ dev: after.dev, ino: after.ino }, identity)
  ) {
    closeSync(fd)
    throw new Error(`refusing to write through "${path}": it changed while opening`)
  }
  return { fd, identity }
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

/** The staged entries and whether each is a directory. @internal */
function stagedEntries(files: Map<string, string>) {
  const entries = new Map<string, boolean>()
  for (const path of files.keys()) {
    const parts = path.split(/[\\/]+/)
    const name = parts[0] ?? path
    entries.set(name, (entries.get(name) ?? false) || parts.length > 1)
  }
  return [...entries]
}

/** Moves a staged file into the held directory. @internal */
function placeFile(staging: string, name: string, beforeRename?: (name: string) => void) {
  if (pathExists(name)) {
    throw new Error(`refusing to overwrite ${name}`)
  }
  beforeRename?.(name)
  try {
    renameSync(join(staging, name), name)
  } catch (error) {
    if (pathExists(name)) {
      throw new Error(`refusing to overwrite ${name}`, { cause: error })
    }
    throw error
  }
}

/** Copies staged files into a real directory that is already inside the project. @internal */
function mergeContents(source: string, label: string) {
  for (const entry of readdirSync(source, { withFileTypes: true })) {
    const from = join(source, entry.name)
    const to = entry.name
    if (entry.isDirectory()) {
      let stat
      try {
        stat = lstatSync(to, { bigint: true })
      } catch {
        mkdirSync(to)
        stat = lstatSync(to, { bigint: true })
      }
      if (stat.isSymbolicLink() || !stat.isDirectory()) {
        throw new Error(`refusing to overwrite ${label}/${entry.name}`)
      }
      const held = holdDirectory(to)
      process.chdir(to)
      try {
        if (!sameIdentity(currentIdentity(), held.identity)) {
          throw new Error(`refusing to write through "${label}/${entry.name}": it changed`)
        }
        mergeContents(join("..", from), `${label}/${entry.name}`)
      } finally {
        process.chdir("..")
        closeSync(held.fd)
      }
    } else {
      if (pathExists(to)) {
        throw new Error(`refusing to overwrite ${label}/${entry.name}`)
      }
      renameSync(from, to)
    }
  }
}

/** Places a staged directory, merging into a real directory already inside the project. @internal */
function placeDirectory(
  staging: string,
  name: string,
  target: Identity,
  beforeRename?: (name: string) => void,
) {
  beforeRename?.(name)
  let stat
  try {
    stat = lstatSync(name, { bigint: true })
  } catch {
    renameSync(join(staging, name), name)
    return
  }
  if (stat.isSymbolicLink() || !stat.isDirectory()) {
    throw new Error(`refusing to overwrite ${name}`)
  }
  const held = holdDirectory(name)
  process.chdir(name)
  try {
    if (!sameIdentity(currentIdentity(), held.identity)) {
      throw new Error(`refusing to write through "${name}": it changed`)
    }
    mergeContents(join("..", staging, name), name)
  } finally {
    process.chdir("..")
    closeSync(held.fd)
  }
  if (!sameIdentity(currentIdentity(), target)) {
    throw new Error(`refusing to write through "${name}": the project changed`)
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
 * replace an existing file or write through a link. Returns the paths it wrote, relative to the
 * directory.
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

  const entries = stagedEntries(files)
  for (const [name, isDirectory] of entries) {
    const destination = join(target, name)
    let stat
    try {
      stat = lstatSync(destination, { bigint: true })
    } catch {
      continue
    }
    if (stat.isSymbolicLink()) {
      throw new Error(`refusing to write through ${destination}: it is a symbolic link`)
    }
    if (!isDirectory || !stat.isDirectory()) {
      throw new Error(`refusing to overwrite ${name}`)
    }
  }

  mkdirSync(target, { recursive: true })
  const originalCwd = process.cwd()
  let staging: string | undefined
  let targetFd: number | undefined
  try {
    const held = holdDirectory(target)
    targetFd = held.fd
    process.chdir(target)
    if (!sameIdentity(currentIdentity(), held.identity)) {
      throw new Error(`refusing to write through ${target}: it changed`)
    }
    staging = mkdtempSync(".tui-init-")
    const stagingDirectory = staging
    await Promise.all(
      [...files].map(async ([path, text]) => {
        const to = join(stagingDirectory, path)
        await mkdir(dirname(to), { recursive: true })
        await writeFile(to, text)
      }),
    )
    for (const [name, isDirectory] of entries) {
      if (isDirectory) {
        placeDirectory(stagingDirectory, name, held.identity, options.beforeRename)
      } else {
        placeFile(stagingDirectory, name, options.beforeRename)
      }
    }
  } finally {
    if (staging) {
      try {
        rmSync(staging, { recursive: true, force: true })
      } catch {
        // The staging directory is disposable.
      }
    }
    try {
      process.chdir(originalCwd)
    } catch {
      // The process exits after init; a failed restore cannot affect the writes above.
    }
    if (targetFd !== undefined) {
      closeSync(targetFd)
    }
  }
  return [...files.keys()]
}

export { scaffold }
