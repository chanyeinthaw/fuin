import tailwindcss from "@tailwindcss/vite"
import react from "@vitejs/plugin-react"
import { defineConfig } from "vite"
import { viteSingleFile } from "vite-plugin-singlefile"

// `vite build` makes the Shell mini app (served at miniapp://dev.chan.fuin/).
// `--mode embed` makes one self-contained HTML file that the fuin binary serves.
export default defineConfig(({ mode }) =>
  mode === "embed"
    ? { plugins: [react(), tailwindcss(), viteSingleFile()], build: { outDir: "dist-embed" } }
    : { base: "/", plugins: [react(), tailwindcss()] },
)
