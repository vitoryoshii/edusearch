import { defineConfig, loadEnv } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), "VITE_");
  return {
    plugins: [react(), tailwindcss()],
    server: { port: 5174 },
    // Valor literal em tempo de build: sem VITE_DEMO_MODE=on (produção), o bundler descarta as
    // rotas e a entrada da demonstração como código morto.
    define: { "import.meta.env.VITE_DEMO_MODE": JSON.stringify(env.VITE_DEMO_MODE ?? "") },
  };
});
