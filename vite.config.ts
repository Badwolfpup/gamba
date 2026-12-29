import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
/** The computer's page (root src/) and the phone's (root phone/), into dist-desktop/app/web and dist-phone. */
export default defineConfig(({ mode }) => ({
  root: mode === 'phone' ? 'phone' : 'src', base: './', plugins: [react()], publicDir: false as const, worker: { format: 'es' as const },
  build: { outDir: mode === 'phone' ? '../dist-phone' : '../dist-desktop/app/web', emptyOutDir: true, target: 'chrome110' },
}))
