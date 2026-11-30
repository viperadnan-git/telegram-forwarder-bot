import { fileURLToPath } from "node:url";
import { svelte } from "@sveltejs/vite-plugin-svelte";
import { defineConfig } from "vite";

// Served by the bot's Express app under /app, same origin as /api.
export default defineConfig({
    base: "/app/",
    plugins: [svelte()],
    resolve: {
        alias: {
            // Defined once, on the server: the schema, and the filter and
            // caption code the rule tester runs exactly as forwarding does.
            $schema: fileURLToPath(
                new URL("../src/schema.ts", import.meta.url)
            ),
            $filters: fileURLToPath(
                new URL("../src/forwarding/filters.ts", import.meta.url)
            ),
            $transforms: fileURLToPath(
                new URL("../src/forwarding/transforms.ts", import.meta.url)
            )
        }
    },
    build: { outDir: "dist", emptyOutDir: true },
    server: {
        proxy: { "/api": "http://localhost:3000" }
    }
});
