import { shell } from "@shell/sdk/native/promise"
import { Button, CircularState, PasswordField, Spinner, Switch, Typography } from "@shell/ui"
import { useCallback, useEffect, useState } from "react"
import { deriveFileKey, fingerprint } from "./crypto.ts"
import { PhraseEntry, type PhraseState } from "./PhraseEntry.tsx"
import { EnterURL } from "./EnterURL.tsx"
import { Scan } from "./Scan.tsx"
import { loadSession, submit, type Session } from "./session.ts"

type Done = { kind: "encrypted"; code: string } | { kind: "decrypted" }

const submitError = {
  "wrong-phrase": "Wrong recovery phrase",
  closed: "Session closed",
  failed: "Couldn't reach fuin",
} as const

export function App() {
  const [session, setSession] = useState<Session | null>(null)
  const [done, setDone] = useState<Done | null>(null)
  const [loadError, setLoadError] = useState("")
  // Shell only: typing fuin's URL instead of scanning it.
  const [enteringURL, setEnteringURL] = useState(false)

  // Served by fuin in a browser: the session is on this origin.
  useEffect(() => {
    if (shell.available) return
    loadSession(location.href).then(setSession, (cause: Error) => setLoadError(cause.message))
  }, [])

  const restart = () => {
    setDone(null)
    setSession(null)
    setEnteringURL(false)
  }

  return (
    <main className="mx-auto flex h-dvh max-w-md flex-col overflow-hidden px-4 pt-[max(env(safe-area-inset-top),16px)] pb-[max(env(safe-area-inset-bottom),16px)] text-gray-900">
      {done ? (
        <Result done={done} onRestart={shell.available ? restart : undefined} />
      ) : session ? (
        <Unlock key={session.base} session={session} onDone={setDone} />
      ) : shell.available && enteringURL ? (
        <EnterURL onSession={setSession} onBack={() => setEnteringURL(false)} />
      ) : shell.available ? (
        <Scan onSession={setSession} onEnterURL={() => setEnteringURL(true)} />
      ) : (
        <div className="flex flex-1 items-center justify-center">
          {loadError ? (
            <Typography variant="body" level={2} className="text-error-600">
              {loadError}
            </Typography>
          ) : (
            <Spinner />
          )}
        </div>
      )}
    </main>
  )
}

function Unlock({ session, onDone }: { session: Session; onDone: (done: Done) => void }) {
  const [phrase, setPhrase] = useState<string | null>(null)
  const [usePassphrase, setUsePassphrase] = useState(false)
  const [passphrase, setPassphrase] = useState("")
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")
  const label = session.op === "encrypt" ? "Encrypt" : "Decrypt"

  const onPhrase = useCallback((state: PhraseState) => setPhrase(state.phrase), [])

  const send = async () => {
    if (!phrase || busy) return
    setBusy(true)
    setError("")
    const fileKey = await deriveFileKey(phrase, usePassphrase ? passphrase : "", session.id)
    const code = fingerprint(fileKey)
    const result = await submit(session, fileKey)
    fileKey.fill(0)
    setBusy(false)
    if (result !== "ok") {
      shell.haptics.notify("error")
      setError(submitError[result])
      return
    }
    shell.haptics.notify("success")
    setPassphrase("")
    onDone(session.op === "encrypt" ? { kind: "encrypted", code } : { kind: "decrypted" })
  }

  return (
    <div className="flex flex-1 flex-col">
      <div className="flex items-baseline justify-between gap-3">
        <Typography variant="heading" level={3}>
          {label}
        </Typography>
        <span className="truncate font-mono text-xs text-gray-500">{session.id}</span>
      </div>

      <div className="mt-5">
        <PhraseEntry onChange={onPhrase} />
      </div>

      {phrase && (
        <div className="mt-6 flex flex-col gap-4">
          <label className="flex min-h-11 items-center justify-between rounded-xl bg-gray-0 px-4">
            <Typography variant="body" level={2}>
              Passphrase
            </Typography>
            <Switch checked={usePassphrase} onChange={setUsePassphrase} />
          </label>
          {usePassphrase && (
            <PasswordField
              label="Passphrase"
              value={passphrase}
              onChange={(event) => setPassphrase(event.target.value)}
              autoComplete="off"
              autoCapitalize="none"
              autoCorrect="off"
            />
          )}
          <Button size="lg" fullWidth onClick={send} disabled={busy}>
            {busy ? <Spinner /> : label}
          </Button>
          <Typography variant="body" level={3} className="min-h-5 text-center text-error-600" aria-live="polite">
            {error}
          </Typography>
        </div>
      )}
    </div>
  )
}

function Result({ done, onRestart }: { done: Done; onRestart?: () => void }) {
  return (
    <div className="flex flex-1 flex-col items-center justify-center gap-4 text-center">
      <CircularState value="success" size="lg" />
      {done.kind === "encrypted" ? (
        <>
          <Typography variant="body" level={2} className="text-gray-500">
            Verification Code
          </Typography>
          <div className="font-mono text-[38px] font-semibold tracking-wider">{done.code}</div>
          <Typography variant="body" level={3} className="text-gray-500">
            Confirm in terminal
          </Typography>
        </>
      ) : (
        <Typography variant="heading" level={3}>
          Decrypted
        </Typography>
      )}
      {onRestart && (
        <Button variant="tertiary" size="lg" onClick={onRestart} className="mt-6">
          Scan Again
        </Button>
      )}
    </div>
  )
}
