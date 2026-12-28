import { defineConfig, loadEnv } from 'vite'
import react from '@vitejs/plugin-react'

export default defineConfig(({ mode }) => {
  if (mode === 'hosting') {
    const env = loadEnv(mode, process.cwd(), 'VITE_FIREBASE_')
    if (env.VITE_FIREBASE_PROJECT_ID !== 'puntos-en-pareja'
        || env.VITE_FIREBASE_AUTH_DOMAIN !== 'puntos-en-pareja.web.app'
        || !env.VITE_FIREBASE_API_KEY || !env.VITE_FIREBASE_APP_ID) {
      throw new Error('Configurá las cuatro variables públicas de Firebase para puntos-en-pareja.web.app.')
    }
  }
  return { plugins: [react()] }
})
