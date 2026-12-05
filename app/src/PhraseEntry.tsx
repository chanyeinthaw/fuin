// One word at a time, with a small grid above for jumping back to fix a word.
// A word is only accepted by tapping a suggestion or pressing Return; there is no auto-fill.
import { shell } from "@shell/sdk/native/promise"
import { Button, Typography } from "@shell/ui"
import { validateMnemonic } from "@scure/bip39"
import { wordlist } from "@scure/bip39/wordlists/english.js"
import { useEffect, useRef, useState } from "react"

const matches = (prefix: string) => (prefix ? wordlist.filter((word) => word.startsWith(prefix)).slice(0, 4) : [])

export interface PhraseState {
  readonly words: readonly (string | null)[]
  /** The phrase, once every word is filled and the BIP39 checksum passes. */
  readonly phrase: string | null
}

export function PhraseEntry({ onChange }: { onChange: (state: PhraseState) => void }) {
  const [words, setWords] = useState<(string | null)[]>(() => Array(12).fill(null))
  const [active, setActive] = useState(0)
  // True while fixing a word in an otherwise complete phrase.
  const [editing, setEditing] = useState(true)
  const [typed, setTyped] = useState("")
  const input = useRef<HTMLInputElement>(null)

  const complete = words.every((word) => word !== null)
  const valid = complete && validateMnemonic(words.join(" "), wordlist)
  const entering = !valid || editing
  const found = matches(typed)

  useEffect(() => onChange({ words, phrase: valid ? words.join(" ") : null }), [words, valid, onChange])
  useEffect(() => {
    if (entering) input.current?.focus()
    else input.current?.blur()
  }, [entering, active])

  const accept = (word: string) => {
    shell.haptics.selection()
    const next = words.map((slot, index) => (index === active ? word : slot))
    setWords(next)
    setTyped("")
    const empty = next.findIndex((slot) => slot === null)
    setEditing(empty !== -1)
    if (empty !== -1) setActive(empty)
  }

  const edit = (index: number) => {
    setActive(index)
    setTyped("")
    setEditing(true)
  }

  const setCount = (count: number) => {
    const next = Array.from({ length: count }, (_, index) => words[index] ?? null)
    setWords(next)
    const empty = next.findIndex((slot) => slot === null)
    setActive(empty === -1 ? Math.min(active, count - 1) : empty)
    setEditing(empty !== -1)
  }

  const onInput = (value: string) => {
    const lower = value.toLowerCase()
    // A pasted phrase fills the slots in order.
    if (/\s/.test(lower.trim())) {
      const pasted = lower.trim().split(/\s+/).filter((word) => wordlist.includes(word))
      const next = [...words]
      let index = active
      for (const word of pasted) if (index < next.length) next[index++] = word
      setWords(next)
      setTyped("")
      const empty = next.findIndex((slot) => slot === null)
      setEditing(empty !== -1)
      if (empty !== -1) setActive(empty)
      return
    }
    setTyped(lower.replace(/[^a-z]/g, ""))
  }

  return (
    <div className="flex flex-col">
      <div className="flex items-center justify-between">
        <Typography variant="subtitle" level={3} className="text-gray-500">
          Recovery phrase
        </Typography>
        <div className="flex rounded-lg bg-gray-100 p-0.5" role="group" aria-label="Number of words">
          {[12, 24].map((count) => (
            <button
              key={count}
              type="button"
              aria-pressed={words.length === count}
              onClick={() => setCount(count)}
              className="h-7 min-w-11 rounded-md text-[13px] font-medium text-gray-900 aria-pressed:bg-gray-0 aria-pressed:shadow-sm"
            >
              {count}
            </button>
          ))}
        </div>
      </div>

      <div className="mt-3 grid grid-cols-4 gap-1">
        {words.map((word, index) => (
          <button
            key={index}
            type="button"
            aria-label={`Word ${index + 1}${word ? `, ${word}` : ""}`}
            onPointerDown={(event) => event.preventDefault()}
            onClick={() => edit(index)}
            className={`flex h-[30px] items-center gap-1 overflow-hidden rounded-md px-1.5 text-left text-xs whitespace-nowrap text-gray-900 ${
              entering && index === active
                ? "bg-gray-0 shadow-[inset_0_0_0_1.5px_var(--color-gray-900)]"
                : word
                  ? "bg-gray-0"
                  : "bg-gray-100"
            }`}
          >
            <span className="text-[10px] text-gray-400 tabular-nums">{index + 1}</span>
            {word}
          </button>
        ))}
      </div>

      {entering && (
        <>
          <div className="relative mt-7 text-center">
            <Typography variant="body" level={3} className="text-gray-500">
              Word {active + 1}
            </Typography>
            <div aria-hidden className="mt-0.5 h-12 text-[38px] leading-[48px] font-semibold whitespace-pre text-gray-900">
              {typed}
              <span className="inline-block h-9 w-[3px] translate-y-[5px] bg-gray-900" />
              <span className="text-gray-300">{found[0]?.slice(typed.length)}</span>
            </div>
            {/* The real input sits invisibly over the word; 16px keeps iOS from zooming. */}
            <input
              ref={input}
              value={typed}
              onChange={(event) => onInput(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Enter") {
                  event.preventDefault()
                  if (found[0]) accept(found[0])
                } else if (event.key === "Backspace" && typed === "" && active > 0 && words[active] === null) {
                  event.preventDefault()
                  edit(active - 1)
                }
              }}
              aria-label={`Word ${active + 1}`}
              inputMode="text"
              enterKeyHint="next"
              autoComplete="off"
              autoCorrect="off"
              autoCapitalize="none"
              spellCheck={false}
              className="absolute inset-0 w-full text-base opacity-0 caret-transparent"
            />
          </div>

          <div className="mt-4 grid grid-cols-2 gap-2">
            {Array.from({ length: 4 }, (_, index) => {
              const word = found[index]
              return (
                <Button
                  key={index}
                  variant={index === 0 ? "primary" : "secondary"}
                  size="lg"
                  fullWidth
                  className={word ? "" : "invisible"}
                  onPointerDown={(event) => event.preventDefault()}
                  onClick={() => word && accept(word)}
                >
                  {word ?? "-"}
                </Button>
              )
            })}
          </div>

          <Typography variant="body" level={3} className="mt-2 min-h-5 text-center text-error-600" aria-live="polite">
            {complete && !valid ? "Invalid recovery phrase" : ""}
          </Typography>
        </>
      )}
    </div>
  )
}
