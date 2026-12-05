import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

export default defineConfig({
  resolve: {
    alias: {
      "@": fileURLToPath(new URL(".", import.meta.url)),
      "next/font/google": fileURLToPath(new URL("./test/next-font.ts", import.meta.url)),
    },
  },
  test: { setupFiles: ["./test/setup.ts"], exclude: ["**/node_modules/**", "e2e/**"] },
});
