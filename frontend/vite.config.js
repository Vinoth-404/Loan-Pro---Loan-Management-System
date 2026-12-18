import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'
import { resolveFrontendDevWorkspace } from './devWorkspace.config.mjs'

// https://vite.dev/config/
export default defineConfig(({ command }) => {
  const isServe = command === 'serve'
  const devWorkspace = isServe ? resolveFrontendDevWorkspace() : null

  return {
    plugins: [react(), tailwindcss()],
    define: {
      __LOAN_PRO_DEV_ENV__: isServe ? JSON.stringify(devWorkspace) : 'null',
    },
    server: devWorkspace
      ? {
          port: devWorkspace.frontendPort,
          strictPort: true,
          proxy: {
            '/api': {
              target: devWorkspace.backendOrigin,
              changeOrigin: true,
            },
          },
        }
      : undefined,
  }
})
