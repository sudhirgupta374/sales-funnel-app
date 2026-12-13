import { defineConfig } from 'vite'
import { tanstackStart } from '@tanstack/react-start/plugin/vite'
import { nitro } from 'nitro/vite'
import viteReact from '@vitejs/plugin-react'

export default defineConfig({
  server: { port: 3000 },
  resolve: { tsconfigPaths: true },
  // nitro() adapts the same app to the host: locally it builds a Node server (.output/server/index.mjs);
  // on Vercel (VERCEL=1 / NITRO_PRESET=vercel) it emits .vercel/output with one streaming Node function.
  // The Node runtime version follows "engines" in package.json. On Vercel the function runs in Singapore (sin1),
  // next to the Neon database (aws-ap-southeast-1); change both together if the database ever moves.
  plugins: [tanstackStart(), nitro({ vercel: { functions: { regions: ['sin1'] } } }), viteReact()],
})
