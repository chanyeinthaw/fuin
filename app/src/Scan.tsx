// Snail only: Fuin opens on its own scan screen over Snail's embedded camera.
// The framed square is the tracked detection region; a fuin QR code inside it opens the session.
// Snail's top bar has the close button; the only control here is entering fuin's URL by hand.
import { snail, SnailError } from "@snail/sdk"
import { Button, Input } from "@snail/ui"
import { useCallback, useEffect, useRef, useState } from "react"
import { loadSession, type Session } from "./session.ts"

export function Scan({ onSession }: { onSession: (session: Session) => void }) {
  const frame = useRef<HTMLDivElement>(null)
  const loading = useRef(false)
  // Starting the camera can take a moment; the frame stays dimmed with a camera glyph until it's running.
  const [starting, setStarting] = useState(true)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")
  // Typing fuin's URL instead of scanning it; the camera keeps running behind the field.
  const [typing, setTyping] = useState(false)
  const [url, setURL] = useState("")

  /** Loads the session behind a scanned or typed URL; on failure the camera keeps scanning. */
  const open = useCallback(
    async (url: string) => {
      if (loading.current) return
      loading.current = true
      setBusy(true)
      try {
        const session = await loadSession(url.trim())
        snail.haptics.notify("success")
        onSession(session)
      } catch (cause) {
        // A scanned code fires again once it leaves and re-enters the frame.
        snail.haptics.notify("error")
        void snail.ui.toast({ message: (cause as Error).message, kind: "error" })
      } finally {
        loading.current = false
        setBusy(false)
      }
    },
    [onSession],
  )


  useEffect(() => {
    // Clear the page background so the native preview shows through; restored on unmount.
    const root = document.documentElement
    root.style.background = document.body.style.background = "transparent"

    const start = () => {
      setStarting(true)
      return snail.camera
        .start({ detect: ["qr"], region: frame.current ?? undefined })
        .then(() => setError(""))
        .catch((cause: unknown) =>
          setError(cause instanceof SnailError && cause.code === "denied" ? "Camera access is off" : String((cause as Error).message)),
        )
        .finally(() => setStarting(false))
    }

    const offCode = snail.on("camera.code", ({ value }) => void open(value))
    // Snail keeps the camera across backgrounding; restart only if something else stopped it.
    const offVisibility = snail.on("visibility", (state) => state === "foreground" && !snail.camera.active && void start())
    void start()

    return () => {
      offCode()
      offVisibility()
      void snail.camera.stop()
      root.style.background = document.body.style.background = ""
    }
  }, [open])

  return (
    <div className="fixed inset-0 flex flex-col items-center justify-center gap-6 px-4 text-white">
      <div
        ref={frame}
        aria-busy={starting || busy}
        className={`flex size-64 items-center justify-center rounded-3xl border-4 ${starting || busy ? "border-white/30 bg-black/30" : "border-white/90"}`}
      >
        {starting && (
          <svg viewBox="0 0 24 24" className="size-10 text-white/70" fill="none" stroke="currentColor" strokeWidth="1.5" aria-label="Starting camera">
            <path d="M3 8.5A1.5 1.5 0 0 1 4.5 7h2.3l1.4-2h7.6l1.4 2h2.3A1.5 1.5 0 0 1 21 8.5v9a1.5 1.5 0 0 1-1.5 1.5h-15A1.5 1.5 0 0 1 3 17.5z" />
            <circle cx="12" cy="13" r="3.5" />
          </svg>
        )}
      </div>
      <p
        className={`rounded-full bg-black/60 px-4 py-2 text-center text-sm backdrop-blur ${error ? "" : "invisible"}`}
        aria-live="polite"
      >
        {error || "-"}
      </p>
      {typing ? (
        <form
          className="flex w-full max-w-sm items-center gap-2"
          onSubmit={(event) => {
            event.preventDefault()
            if (url.trim()) void open(url)
          }}
        >
          <Input
            autoFocus
            value={url}
            onChange={(event) => setURL(event.target.value)}
            onBlur={() => !url.trim() && setTyping(false)}
            variant="floating-label"
            label="fuin URL"
            inputMode="url"
            enterKeyHint="go"
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck={false}
            className="grow text-gray-900"
          />
          <Button type="submit" size="lg" disabled={busy || !url.trim()}>
            Open
          </Button>
        </form>
      ) : (
        <button
          type="button"
          onClick={() => setTyping(true)}
          className="min-h-11 rounded-full bg-black/60 px-5 text-[15px] font-medium backdrop-blur"
        >
          Enter URL
        </button>
      )}
    </div>
  )
}
