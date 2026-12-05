// Shell only: type fuin's URL instead of scanning it. A plain page, with the camera stopped.
import { shell } from "@shell/sdk/native/promise"
import { Button, Input, Typography } from "@shell/ui"
import { useState } from "react"
import { loadSession, type Session } from "./session.ts"

export function EnterURL({ onSession, onBack }: { onSession: (session: Session) => void; onBack: () => void }) {
  // Prefilled so the phone keyboard only has to type the address.
  const [url, setURL] = useState("http://")
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")

  const open = async () => {
    if (busy) return
    setBusy(true)
    setError("")
    try {
      const session = await loadSession(url.trim())
      shell.haptics.notify("success")
      onSession(session)
    } catch (cause) {
      shell.haptics.notify("error")
      setError((cause as Error).message)
    } finally {
      setBusy(false)
    }
  }

  return (
    <form
      className="flex flex-1 flex-col"
      onSubmit={(event) => {
        event.preventDefault()
        void open()
      }}
    >
      <button type="button" onClick={onBack} className="-ml-1 flex min-h-11 items-center self-start px-1 text-[17px] text-gray-900">
        ‹ Scan
      </button>
      <Typography variant="heading" level={3} className="mt-2">
        Enter URL
      </Typography>
      <Input
        autoFocus
        className="mt-6"
        value={url}
        onChange={(event) => {
          setURL(event.target.value)
          setError("")
        }}
        error={Boolean(error)}
        inputMode="url"
        enterKeyHint="go"
        autoCapitalize="none"
        autoCorrect="off"
        spellCheck={false}
        aria-label="fuin URL"
      />
      <Typography variant="body" level={3} className="mt-2 min-h-5 text-error-600" aria-live="polite">
        {error}
      </Typography>
      <Button type="submit" size="lg" fullWidth className="mt-4" disabled={busy || url.trim().length <= "http://".length}>
        Open
      </Button>
    </form>
  )
}
