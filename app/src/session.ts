// Where a session comes from and how a submission reaches the fuin binary.
// In a browser, fuin serves this page, so the session is at /session on the same origin.
// In Shell, the page is installed, so it scans fuin's QR code to find fuin first.
import { shell } from "@shell/sdk/native/promise"
import { fromBase64, sealForSession, type Submission } from "./crypto.ts"

export interface Session {
  readonly op: "encrypt" | "decrypt"
  readonly id: string
  readonly keys: { readonly x25519: Uint8Array; readonly mlkem768: Uint8Array }
  /** fuin's base URL, ending in "/". */
  readonly base: string
}

interface WireSession {
  op: Session["op"]
  id: string
  x25519: string
  mlkem768: string
}

const parse = (wire: WireSession, base: string): Session => ({
  op: wire.op,
  id: wire.id,
  keys: { x25519: fromBase64(wire.x25519), mlkem768: fromBase64(wire.mlkem768) },
  base,
})

// Shell pages run at miniapp://, so requests to fuin go through the host (no CORS).
const request = (url: string, init?: RequestInit) => (shell.available ? shell.net.fetch(url, init) : fetch(url, init))

/** Fetch the session from fuin at `url` (its QR code URL, or this page's own URL). */
export const loadSession = async (url: string): Promise<Session> => {
  const notFuin = new Error("Not a fuin code")
  if (!URL.canParse(url) || !url.startsWith("http")) throw notFuin
  const base = new URL("/", url).href
  const response = await request(`${base}session`).catch(() => null)
  if (!response) throw new Error("Couldn't reach fuin")
  if (!response.ok) throw notFuin
  try {
    return parse(await response.json(), base)
  } catch {
    throw notFuin
  }
}

export type SubmitResult = "ok" | "wrong-phrase" | "closed" | "failed"

export const submit = async (session: Session, fileKey: Uint8Array): Promise<SubmitResult> => {
  const body: Submission = sealForSession(fileKey, session.keys)
  const response = await request(`${session.base}submit`, { method: "POST", body: JSON.stringify(body) }).catch(
    () => null,
  )
  if (response?.ok) return "ok"
  return response?.status === 422 ? "wrong-phrase" : response?.status === 409 ? "closed" : "failed"
}
