// Extracts every TypeScript code block from skills/tui and type-checks it against the source
// package. The blocks are complete modules, so a block that drifts from the API fails here.
import { spawnSync } from "node:child_process"
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises"
import { join, relative } from "node:path"
import { fileURLToPath } from "node:url"

const root = fileURLToPath(new URL("..", import.meta.url))
const skillDirectory = join(root, "skills", "tui")
const cacheDirectory = join(root, "node_modules", ".cache")
await mkdir(cacheDirectory, { recursive: true })
const workDirectory = await mkdtemp(join(cacheDirectory, "tui-skill-"))

const references = await readdir(join(skillDirectory, "references"))
const documents = [
  join(skillDirectory, "SKILL.md"),
  ...references
    .filter((name) => name.endsWith(".md"))
    .toSorted()
    .map((name) => join(skillDirectory, "references", name)),
]

const sources = await Promise.all(documents.map((document) => readFile(document, "utf8")))
const blocks = []
for (const [index, source] of sources.entries()) {
  const document = documents[index] ?? skillDirectory
  const pattern = /```ts\n([\s\S]*?)```/g
  for (const match of source.matchAll(pattern)) {
    const at = match.index ?? 0
    const line = source.slice(0, at).split("\n").length
    blocks.push({ code: match[1] ?? "", line, file: relative(root, document) })
  }
}

if (!blocks.length) {
  console.error("No TypeScript code blocks found in skills/tui")
  process.exit(1)
}

console.log(`Checking ${blocks.length} skill code blocks`)
await Promise.all(
  blocks.map(async (block, index) => {
    const name = `snippet-${index + 1}.ts`
    console.log(`  ${name}  ${block.file}:${block.line}`)
    await writeFile(join(workDirectory, name), `// ${block.file}:${block.line}\n${block.code}`)
  }),
)

const config = {
  compilerOptions: {
    allowImportingTsExtensions: true,
    module: "nodenext",
    moduleResolution: "nodenext",
    noEmit: true,
    paths: {
      tui: [join(root, "packages/tui/src/index.ts")],
      "tui/agent": [join(root, "packages/tui/src/agent/index.ts")],
      "tui/prompt": [join(root, "packages/tui/src/prompt/prompt.ts")],
    },
    skipLibCheck: true,
    strict: true,
    target: "es2024",
    types: ["node"],
    verbatimModuleSyntax: true,
  },
  include: ["snippet-*.ts"],
}
await writeFile(join(workDirectory, "tsconfig.json"), JSON.stringify(config, null, 2))

const result = spawnSync(
  process.execPath,
  [
    join(root, "node_modules", "typescript", "bin", "tsc"),
    "-p",
    join(workDirectory, "tsconfig.json"),
  ],
  { stdio: "inherit" },
)

if (result.status === 0) {
  await rm(workDirectory, { force: true, recursive: true })
} else {
  console.error(`Skill code blocks failed to type-check. Files are in ${workDirectory}`)
}
process.exit(result.status ?? 1)
