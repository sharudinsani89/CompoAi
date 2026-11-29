import { defineConfig } from "vitest/config";

export default defineConfig({
  // Load marking guides as plain text, the same way wrangler bundles them.
  plugins: [
    {
      name: "markdown-as-text",
      transform(code, id) {
        if (id.endsWith(".md")) return { code: `export default ${JSON.stringify(code)};`, map: null };
      },
    },
  ],
  test: { include: ["tests/**/*.test.ts"] },
});
