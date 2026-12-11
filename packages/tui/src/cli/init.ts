import { existsSync, lstatSync } from "node:fs"
import { readdir, readFile, writeFile } from "node:fs/promises"
import { basename, join, resolve } from "node:path"
import { fileInside, projectRoot } from "./contain.ts"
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
async function scaffold(directory: string, options: { example?: string } = {}) {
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

  const existing = [...files.keys()].filter((path) => pathExists(join(target, path)))
  if (existing.length > 0) {
    throw new Error(`refusing to overwrite ${existing.join(", ")}`)
  }
  const root = projectRoot(target)
  await Promise.all(
    [...files].map(async ([path, text]) => {
      await writeFile(fileInside(root, path), text)
    }),
  )
  return [...files.keys()]
}

export { scaffold }
