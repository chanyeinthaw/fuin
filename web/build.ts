// Bundles src/main.ts into src/index.html and writes the single-file page
// the binary embeds (../assets/page.html). Run with `mise run build:web`.
import { readFile, writeFile } from "node:fs/promises";
import { build } from "esbuild";

const result = await build({
  entryPoints: ["src/main.ts"],
  bundle: true,
  minify: true,
  format: "iife",
  target: "es2020",
  write: false,
  legalComments: "none",
});
const script = result.outputFiles[0].text.replaceAll("</script", "<\\/script");
const html = await readFile("src/index.html", "utf8");
if (!html.includes("__FUIN_SCRIPT__")) throw new Error("index.html is missing the script placeholder");
await writeFile("../assets/page.html", html.replace("__FUIN_SCRIPT__", () => script));
