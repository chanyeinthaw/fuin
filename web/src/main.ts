// Recovery-phrase entry page: one word at a time, with a small grid for fixing words.
// The binary injects the session config into #config.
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
const grid$ = $("grid");
const word$ = $<HTMLInputElement>("word");
const typed$ = $("typed");
const picks$ = $("picks");
const entry$ = $("entry");
const finish$ = $<HTMLFormElement>("finish");
const submit$ = $<HTMLButtonElement>("submit");
const passphrase$ = $<HTMLInputElement>("passphrase");
const usePassphrase$ = $<HTMLInputElement>("use-passphrase");
const segments = [...$("count").querySelectorAll("button")];

const label = config.op === "encrypt" ? "Encrypt" : "Decrypt";
$("title").textContent = label;
$("id").textContent = config.id;
submit$.textContent = label;

let words: (string | null)[] = Array(12).fill(null);
let active = 0;
let busy = false;
// True while fixing a word in an otherwise complete phrase.
let editing = false;

const complete = () => words.every((word) => word !== null);
const valid = () => complete() && validateMnemonic(words.join(" "), wordlist);
const ready = () => valid() && !editing;
const matches = (prefix: string) => (prefix ? wordlist.filter((word) => word.startsWith(prefix)).slice(0, 4) : []);
const current = () => word$.value.trim().toLowerCase();

const renderGrid = () => {
  grid$.replaceChildren(
    ...words.map((word, index) => {
      const cell = document.createElement("button");
      cell.type = "button";
      cell.className = `cell${word ? "" : " empty"}${index === active && !ready() ? " active" : ""}`;
      cell.setAttribute("aria-label", `Word ${index + 1}${word ? `, ${word}` : ""}`);
      const n = document.createElement("i");
      n.textContent = String(index + 1);
      cell.append(n, word ?? "");
      // Keep the keyboard open while moving between words.
      cell.addEventListener("pointerdown", (event) => event.preventDefault());
      cell.addEventListener("click", () => edit(index));
      return cell;
    }),
  );
};

const renderEntry = () => {
  const typed = current();
  const found = matches(typed);
  $("entry-label").textContent = `Word ${active + 1}`;
  const ghost = found[0]?.slice(typed.length) ?? "";
  const caret = document.createElement("span");
  caret.className = "caret";
  const rest = document.createElement("span");
  rest.className = "ghost";
  rest.textContent = ghost;
  typed$.replaceChildren(typed, caret, rest);
  picks$.replaceChildren(
    ...Array.from({ length: 4 }, (_, index) => {
      const button = document.createElement("button");
      button.type = "button";
      const word = found[index];
      button.hidden = word === undefined;
      button.textContent = word ?? "";
      button.addEventListener("pointerdown", (event) => event.preventDefault());
      if (word) button.addEventListener("click", () => accept(word));
      return button;
    }),
  );
};

const render = () => {
  entry$.hidden = ready();
  finish$.hidden = !ready();
  $("phrase-status").textContent = complete() && !valid() ? "Invalid recovery phrase" : "";
  submit$.disabled = busy;
  renderGrid();
  renderEntry();
};

const edit = (index: number) => {
  active = index;
  editing = true;
  word$.value = "";
  render();
  word$.focus();
};

const accept = (word: string) => {
  words[active] = word;
  editing = false;
  word$.value = "";
  const next = words.findIndex((slot) => slot === null);
  if (next === -1) {
    render();
    if (valid()) word$.blur();
    return;
  }
  active = next;
  render();
};

word$.addEventListener("input", () => {
  const value = word$.value.toLowerCase();
  // A pasted phrase fills the remaining slots in order.
  if (/\s/.test(value.trim())) {
    for (const word of value.trim().split(/\s+/)) if (wordlist.includes(word)) accept(word);
    word$.value = "";
  }
  render();
});

word$.addEventListener("keydown", (event) => {
  if (event.key === "Enter") {
    event.preventDefault();
    const first = matches(current())[0];
    if (first) accept(first);
  } else if (event.key === "Backspace" && word$.value === "" && active > 0 && words[active] === null) {
    event.preventDefault();
    edit(active - 1);
  }
});

for (const segment of segments) {
  segment.addEventListener("click", () => {
    const count = Number(segment.dataset.count);
    words = Array.from({ length: count }, (_, index) => words[index] ?? null);
    for (const other of segments) other.setAttribute("aria-pressed", String(other === segment));
    const next = words.findIndex((slot) => slot === null);
    active = next === -1 ? Math.min(active, count - 1) : next;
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

finish$.addEventListener("submit", async (event) => {
  event.preventDefault();
  if (!valid() || busy) return;
  busy = true;
  $("submit-status").textContent = "";
  render();
  const fileKey = await deriveFileKey(words.join(" "), passphrase$.value, config.id);
  const code = fingerprint(fileKey);
  const body = sealForSession(fileKey, { x25519: fromBase64(config.x25519), mlkem768: fromBase64(config.mlkem768) });
  fileKey.fill(0);
  const response = await fetch("/submit", { method: "POST", body: JSON.stringify(body) }).catch(() => null);
  busy = false;
  if (!response?.ok) {
    $("submit-status").textContent = statusMessage(response?.status ?? 0);
    render();
    return;
  }
  words = words.map(() => null);
  passphrase$.value = "";
  finish$.hidden = true;
  grid$.hidden = true;
  $("count").hidden = true;
  $("result").hidden = false;
  if (config.op === "encrypt") {
    $("result-label").textContent = "Verification Code";
    $("code").textContent = code;
    $("result-note").textContent = "Confirm in terminal";
  } else {
    $("result-label").textContent = "Decrypted";
  }
});

render();
word$.focus();
