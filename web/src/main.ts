// Recovery-phrase entry page. The binary injects the session config into #config.
import { validateMnemonic } from "@scure/bip39";
import { wordlist } from "@scure/bip39/wordlists/english.js";
import { deriveFileKey, fingerprint, fromBase64, sealForSession } from "./crypto.ts";

interface Config {
  readonly op: "encrypt" | "decrypt";
  readonly id: string;
  readonly x25519: string;
  readonly mlkem768: string;
}

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const config: Config = JSON.parse($("config").textContent ?? "");
const words$ = $("words");
const word$ = $<HTMLInputElement>("word");
const suggestions$ = $("suggestions");
const phraseStatus$ = $("phrase-status");
const submit$ = $<HTMLButtonElement>("submit");
const submitStatus$ = $("submit-status");
const passphrase$ = $<HTMLInputElement>("passphrase");
const usePassphrase$ = $<HTMLInputElement>("use-passphrase");
const segments = [...document.querySelectorAll<HTMLButtonElement>(".segmented button")];

const label = config.op === "encrypt" ? "Encrypt" : "Decrypt";
$("title").textContent = label;
$("id").textContent = config.id;
submit$.textContent = label;

let words: (string | null)[] = Array(12).fill(null);
let active = 0;
let busy = false;

const phrase = () => words.join(" ");
const complete = () => words.every((word) => word !== null);
const valid = () => complete() && validateMnemonic(phrase(), wordlist);

const render = () => {
  words$.replaceChildren(
    ...words.map((word, index) => {
      const slot = document.createElement("button");
      slot.type = "button";
      slot.className = index === active ? "slot active" : "slot";
      slot.setAttribute("aria-label", `Word ${index + 1}${word ? `, ${word}` : ""}`);
      const n = document.createElement("span");
      n.className = "n";
      n.textContent = String(index + 1);
      const w = document.createElement("span");
      w.className = "w";
      w.textContent = word ?? "";
      slot.append(n, w);
      slot.addEventListener("click", () => {
        active = index;
        render();
        word$.focus();
      });
      return slot;
    }),
  );
  word$.placeholder = String(active + 1);
  phraseStatus$.textContent = complete() && !valid() ? "Invalid recovery phrase" : "";
  submit$.disabled = busy || !valid();
};

const matches = (prefix: string) => (prefix ? wordlist.filter((word) => word.startsWith(prefix)).slice(0, 6) : []);

const renderSuggestions = (list: readonly string[]) => {
  suggestions$.replaceChildren(
    ...list.map((word) => {
      const button = document.createElement("button");
      button.type = "button";
      button.textContent = word;
      // Keep focus (and the mobile keyboard) on the input while tapping.
      button.addEventListener("pointerdown", (event) => event.preventDefault());
      button.addEventListener("click", () => accept(word));
      return button;
    }),
  );
};

const accept = (word: string) => {
  words[active] = word;
  const next = words.findIndex((slot, index) => index > active && slot === null);
  active = next === -1 ? Math.min(active + 1, words.length - 1) : next;
  word$.value = "";
  renderSuggestions([]);
  render();
};

const onInput = () => {
  const value = word$.value.toLowerCase();
  const typed = value.trim().split(/\s+/).filter(Boolean);
  // Pasted or space-terminated input: take every complete word in order.
  if (/\s/.test(value)) {
    for (const word of typed) if (wordlist.includes(word)) accept(word);
    word$.value = "";
    renderSuggestions([]);
    return;
  }
  const found = matches(value);
  // BIP39 words are unique by prefix, so a single match is unambiguous.
  if (found.length === 1) return accept(found[0]);
  renderSuggestions(found);
};

word$.addEventListener("input", onInput);
word$.addEventListener("keydown", (event) => {
  if (event.key === "Enter") {
    event.preventDefault();
    const first = matches(word$.value.trim().toLowerCase())[0];
    if (first) accept(first);
    else if (valid()) $<HTMLFormElement>("form").requestSubmit();
  } else if (event.key === "Backspace" && word$.value === "") {
    event.preventDefault();
    if (words[active] === null && active > 0) active -= 1;
    words[active] = null;
    render();
  }
});

for (const segment of segments) {
  segment.addEventListener("click", () => {
    const count = Number(segment.dataset.count);
    words = Array.from({ length: count }, (_, index) => words[index] ?? null);
    active = Math.min(active, count - 1);
    for (const other of segments) other.setAttribute("aria-pressed", String(other === segment));
    render();
  });
}

usePassphrase$.addEventListener("change", () => {
  $("passphrase-row").hidden = !usePassphrase$.checked;
  if (usePassphrase$.checked) passphrase$.focus();
  else passphrase$.value = "";
});

const statusMessage = (status: number) =>
  status === 422 ? "Wrong recovery phrase" : status === 409 ? "Session closed" : "Request failed";

$<HTMLFormElement>("form").addEventListener("submit", async (event) => {
  event.preventDefault();
  if (!valid() || busy) return;
  busy = true;
  submitStatus$.textContent = "";
  render();
  const fileKey = await deriveFileKey(phrase(), passphrase$.value, config.id);
  const code = fingerprint(fileKey);
  const body = sealForSession(fileKey, { x25519: fromBase64(config.x25519), mlkem768: fromBase64(config.mlkem768) });
  fileKey.fill(0);
  const response = await fetch("/submit", { method: "POST", body: JSON.stringify(body) }).catch(() => null);
  busy = false;
  if (!response?.ok) {
    submitStatus$.textContent = statusMessage(response?.status ?? 0);
    render();
    return;
  }
  words = words.map(() => null);
  passphrase$.value = "";
  $("form").hidden = true;
  $("result-label").textContent = "Verification Code";
  $("code").textContent = code;
  $("result").hidden = false;
});

render();
word$.focus();
