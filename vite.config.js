import { defineConfig, loadEnv } from 'vite'
import react from '@vitejs/plugin-react'

export default defineConfig(({ command, mode }) => {
  const env = loadEnv(mode, process.cwd(), '')
  if (command === 'build' && (!env.VITE_SUPABASE_URL || !env.VITE_SUPABASE_ANON_KEY)) {
    throw new Error(
      '缺少 VITE_SUPABASE_URL / VITE_SUPABASE_ANON_KEY：本地请检查 .env，Cloudflare 请在构建变量里配置'
    )
  }

  return {
    base: process.env.GITHUB_PAGES ? '/weiya-app/' : '/',
    plugins: [react()],
    build: {
      rollupOptions: {
        output: {
          // 三方库单独成块，便于浏览器长缓存
          manualChunks(id) {
            if (!id.includes('node_modules')) return
            if (id.includes('@supabase') || id.includes('phoenix') || id.includes('iceberg-js')) {
              return 'vendor-supabase'
            }
            if (id.includes('react-router') || id.includes('@remix-run')) return 'vendor-router'
            if (id.includes('react-dom') || id.includes('/react/') || id.includes('scheduler')) {
              return 'vendor-react'
            }
          }
        }
      }
    },
    server: {
      port: 5173,
      host: true
    }
  }
})
