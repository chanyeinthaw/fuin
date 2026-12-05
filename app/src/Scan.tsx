// Snail only: Fuin opens on its own scan screen over Snail's embedded camera.
// The framed square is the tracked detection region; a fuin QR code inside it opens the session.
import { snail, SnailError } from "@snail/sdk"
import { Spinner } from "@snail/ui"
import { useEffect, useRef, useState } from "react"
import { loadSession, type Session } from "./session.ts"

export function Scan({ onSession }: { onSession: (session: Session) => void }) {
  const frame = useRef<HTMLDivElement>(null)
  const loading = useRef(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")

  useEffect(() => {
    // Clear the page background so the native preview shows through; restored on unmount.
    const root = document.documentElement
    root.style.background = document.body.style.background = "transparent"

    const start = () =>
      snail.camera
        .start({ detect: ["qr"], region: frame.current ?? undefined })
        .then(() => setError(""))
        .catch((cause: unknown) =>
          setError(cause instanceof SnailError && cause.code === "denied" ? "Camera access is off" : String((cause as Error).message)),
        )

    const offCode = snail.on("camera.code", async ({ value }) => {
      if (loading.current) return
      loading.current = true
      setBusy(true)
      try {
        const session = await loadSession(value)
        snail.haptics.notify("success")
        onSession(session)
      } catch (cause) {
        // The camera keeps running; the same code fires again once it leaves and re-enters the frame.
        snail.haptics.notify("error")
        void snail.ui.toast({ message: (cause as Error).message, kind: "error" })
      } finally {
        loading.current = false
        setBusy(false)
      }
    })
    const offVisibility = snail.on("visibility", (state) => state === "foreground" && void start())
    void start()

    return () => {
      offCode()
      offVisibility()
      void snail.camera.stop()
      root.style.background = document.body.style.background = ""
    }
  }, [onSession])

  return (
    <div className="fixed inset-0 flex flex-col px-4 pt-[max(env(safe-area-inset-top),16px)] pb-[max(env(safe-area-inset-bottom),16px)] text-white">
      <button
        type="button"
        aria-label="Close"
        onClick={() => snail.app.close()}
        className="flex size-11 items-center justify-center rounded-full bg-black/40 backdrop-blur"
      >
        <svg viewBox="0 0 24 24" className="size-5" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round">
          <path d="M6 6l12 12M18 6L6 18" />
        </svg>
      </button>

      <div className="flex flex-1 items-center justify-center">
        <div ref={frame} className="flex size-64 items-center justify-center rounded-3xl border-4 border-white/90">
          {busy && <Spinner />}
        </div>
      </div>

      <p className="min-h-6 text-center text-sm" aria-live="polite">
        {error}
      </p>
    </div>
  )
}
