// @vitest-environment happy-dom
// oxlint-disable no-await-in-loop
import { act } from "react"
import { createRoot } from "react-dom/client"
import { afterEach, describe, expect, test, vi } from "vitest"
import { CommandToggle } from "../components/home/command-toggle"

const actEnvironment = globalThis as typeof globalThis & {
  IS_REACT_ACT_ENVIRONMENT?: boolean
}
actEnvironment.IS_REACT_ACT_ENVIRONMENT = true

const install = "npm install tui"
const skill = "npx skills add vercel-labs/tui"

const mounted: Array<{ root: ReturnType<typeof createRoot>; container: HTMLElement }> = []

async function mount() {
  const container = document.createElement("div")
  document.body.append(container)
  const root = createRoot(container)
  await act(async () => {
    root.render(<CommandToggle />)
  })
  mounted.push({ root, container })
  return container
}

afterEach(async () => {
  for (const { root, container } of mounted.splice(0)) {
    await act(async () => root.unmount())
    container.remove()
  }
  vi.unstubAllGlobals()
})

describe("command toggle", () => {
  test("keeps only the visible command selectable", async () => {
    const container = await mount()
    const radios = container.querySelectorAll<HTMLInputElement>('input[type="radio"]')
    const humans = container.querySelector('[data-command="For humans"]')
    const agents = container.querySelector('[data-command="For agents"]')

    expect(humans?.className).not.toContain("select-none")
    expect(humans?.className).not.toContain("pointer-events-none")
    expect(agents?.className).toContain("select-none")
    expect(agents?.className).toContain("pointer-events-none")

    await act(async () => {
      radios[1]?.click()
    })

    expect(agents?.className).not.toContain("select-none")
    expect(agents?.className).not.toContain("pointer-events-none")
    expect(humans?.className).toContain("select-none")
    expect(humans?.className).toContain("pointer-events-none")
  })

  test("shows the chosen command and copies it", async () => {
    const writes: string[] = []
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: {
        writeText: (command: string) => {
          writes.push(command)
          return Promise.resolve()
        },
      },
    })

    const container = await mount()
    const radios = container.querySelectorAll<HTMLInputElement>('input[type="radio"]')
    const commands = container.querySelectorAll("[data-command]")
    const group = container.querySelector('[role="radiogroup"]')
    const width = container.querySelector("[data-command-width]")
    const copy = container.querySelector<HTMLButtonElement>('button[aria-label="Copy command"]')

    expect(group?.getAttribute("aria-label")).toBe("Command type")
    expect(radios).toHaveLength(2)
    expect(radios[0]?.value).toBe("For humans")
    expect(radios[1]?.value).toBe("For agents")
    expect(radios[0]?.checked).toBe(true)
    expect(radios[1]?.checked).toBe(false)
    expect(width?.className).toContain("duration-200")
    expect(width?.className).toContain("motion-reduce:transition-none")
    expect(commands[0]?.textContent).toBe(install)
    expect(commands[0]?.getAttribute("aria-hidden")).toBeNull()
    expect(commands[0]?.className).toContain("opacity-100")
    expect(commands[1]?.textContent).toBe(skill)
    expect(commands[1]?.getAttribute("aria-hidden")).toBe("true")
    expect(commands[1]?.className).toContain("opacity-0")

    await act(async () => {
      radios[1]?.click()
    })

    expect(radios[0]?.checked).toBe(false)
    expect(radios[1]?.checked).toBe(true)
    expect(commands[0]?.getAttribute("aria-hidden")).toBe("true")
    expect(commands[0]?.className).toContain("opacity-0")
    expect(commands[1]?.getAttribute("aria-hidden")).toBeNull()
    expect(commands[1]?.className).toContain("opacity-100")

    await act(async () => {
      copy?.click()
    })

    expect(writes).toEqual([skill])
    expect(container.querySelector('[aria-live="polite"]')?.textContent).toBe("Copied")

    await act(async () => {
      radios[0]?.click()
      copy?.click()
    })

    expect(writes).toEqual([skill, install])
  })
})
