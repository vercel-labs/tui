"use client"

import { useLayoutEffect, useRef, useState } from "react"
import { CopyIcon } from "./command"

const options = [
  { label: "For humans", command: "npm install tui" },
  { label: "For agents", command: "npx skills add vercel-labs/tui" },
] as const

type Label = (typeof options)[number]["label"]

/** The install and skill commands: plain tabs over a rounded pill that animates to each command. */
export function CommandToggle() {
  const [picked, setPicked] = useState<Label>("For humans")
  const [widths, setWidths] = useState<Record<Label, number> | null>(null)
  const sizers = useRef<Partial<Record<Label, HTMLSpanElement | null>>>({})
  const active = options.find((option) => option.label === picked) ?? options[0]

  useLayoutEffect(() => {
    const measure = () => {
      const humans = sizers.current["For humans"]?.getBoundingClientRect().width
      const agents = sizers.current["For agents"]?.getBoundingClientRect().width
      if (humans && agents) {
        setWidths({ "For humans": humans, "For agents": agents })
      }
    }
    measure()
    if (typeof ResizeObserver === "undefined") {
      return
    }
    const observer = new ResizeObserver(measure)
    for (const sizer of Object.values(sizers.current)) {
      if (sizer) {
        observer.observe(sizer)
      }
    }
    return () => observer.disconnect()
  }, [])

  return (
    <div className="flex flex-col items-start gap-2">
      <div aria-label="Command type" className="flex items-center" role="radiogroup">
        {options.map((option, index) => {
          const checked = picked === option.label
          return (
            <div className="flex items-center" key={option.label}>
              {index > 0 ? <span aria-hidden="true" className="h-4 w-px bg-gray-400" /> : null}
              <label className="cursor-pointer">
                <input
                  checked={checked}
                  className="peer sr-only"
                  name="install-command"
                  onChange={() => setPicked(option.label)}
                  type="radio"
                  value={option.label}
                />
                <span
                  className={`flex items-center rounded-sm py-2 text-[13px] font-medium transition-colors peer-focus-visible:shadow-[var(--ds-focus-ring)] sm:text-[14px] md:text-[15px] ${
                    index === 0 ? "pr-3" : "px-3"
                  } ${checked ? "text-gray-1000" : "text-gray-900 hover:text-gray-1000"}`}
                >
                  {option.label}
                </span>
              </label>
            </div>
          )
        })}
      </div>
      <div className="flex max-w-full items-center gap-1 rounded-full border border-gray-alpha-400 bg-background-100 py-1.5 pr-1.5 pl-3 sm:py-2 sm:pr-2.5 sm:pl-5 md:pr-2 md:pl-6 dark:bg-transparent">
        <span
          aria-hidden="true"
          className="pr-1 text-xs text-gray-500 sm:text-sm md:text-base lg:text-lg"
        >
          $
        </span>
        <span
          className="relative block overflow-hidden transition-[width] duration-200 ease-out motion-reduce:transition-none"
          data-command-width=""
          style={widths ? { width: `${widths[active.label]}px` } : undefined}
        >
          {options.map((option) => (
            <code
              aria-hidden="true"
              className="invisible absolute top-0 left-0 w-max whitespace-nowrap text-[10px] leading-5 min-[360px]:text-[11px] text-gray-1000 sm:text-[13px] md:text-[15px] md:leading-6 lg:text-[17px]"
              key={option.label}
              ref={(node) => {
                sizers.current[option.label] = node
              }}
            >
              {option.command}
            </code>
          ))}
          {options.map((option) => (
            <code
              aria-hidden={picked === option.label ? undefined : true}
              className={`absolute inset-0 whitespace-nowrap text-[10px] leading-5 min-[360px]:text-[11px] text-gray-1000 transition-opacity duration-150 ease-out motion-reduce:transition-none sm:text-[13px] md:text-[15px] md:leading-6 lg:text-[17px] ${
                picked === option.label
                  ? "opacity-100"
                  : "pointer-events-none opacity-0 select-none"
              }`}
              data-command={option.label}
              key={option.label}
            >
              {option.command}
            </code>
          ))}
          <code
            aria-hidden="true"
            className="invisible block whitespace-nowrap text-[10px] leading-5 min-[360px]:text-[11px] sm:text-[13px] md:text-[15px] md:leading-6 lg:text-[17px]"
          >
            {active.command}
          </code>
        </span>
        <CopyButton command={active.command} />
      </div>
    </div>
  )
}

function CopyButton({ command }: { command: string }) {
  const [copied, setCopied] = useState<string | null>(null)
  const isCopied = copied === command

  return (
    <button
      aria-label="Copy command"
      className="flex size-8 shrink-0 items-center justify-center rounded-full text-gray-900 transition-colors hover:bg-gray-alpha-200 hover:text-gray-1000 focus-visible:shadow-[var(--ds-focus-ring)] sm:size-9 md:size-10"
      onClick={() => {
        navigator.clipboard
          .writeText(command)
          .then(() => {
            setCopied(command)
            setTimeout(() => setCopied((current) => (current === command ? null : current)), 1500)
          })
          .catch(() => undefined)
      }}
      title={isCopied ? "Copied" : "Copy command"}
      type="button"
    >
      <CopyIcon copied={isCopied} />
      <span aria-live="polite" className="sr-only">
        {isCopied ? "Copied" : ""}
      </span>
    </button>
  )
}
