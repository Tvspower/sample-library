import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vitest/config";

export default defineConfig({
  plugins: [react(), tailwindcss()],
  server: {
    host: "127.0.0.1",
    // The settings show the patch notes, which are outside this folder.
    // Vite checks the address with and without "?raw", and only remembers that the import is fine
    // until the tests reuse a cached page.
    fs: { allow: [".", "../CHANGELOG.md", "../CHANGELOG.md?raw"] },
    proxy: { "/api": "http://127.0.0.1:8000" },
  },
  test: { environment: "jsdom" },
});
