import { defineConfig } from "vite";
import react from "@vitejs/plugin-react-swc";
import path from "path";

// The production bundle is written straight into the Python package, which serves it
// (`lerobot-launch-lab`) and which Firebase Hosting publishes as the landing page.
export default defineConfig(({ mode }) => ({
  server: {
    host: "::",
    port: 8080,
  },
  plugins: [react()],
  build: {
    outDir: path.resolve(__dirname, "../src/lerobot/robots/launch_lab/static"),
    emptyOutDir: true,
    chunkSizeWarningLimit: 2500,
  },
  // Strip console.log / debug / info in production minification; keep
  // console.warn and console.error for observability of real problems.
  esbuild: {
    pure:
      mode === "production"
        ? ["console.log", "console.debug", "console.info"]
        : [],
  },
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "./src"),
    },
  },
}));
