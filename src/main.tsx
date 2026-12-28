import { createRoot } from 'react-dom/client'
import { App } from './app.tsx'
import { createFirebaseBackend } from './firebase-backend.ts'
import { Heading } from './ui.tsx'
import './styles.css'

const emulator = import.meta.env.DEV && import.meta.env.MODE === 'emulator'
const options = emulator
  ? { apiKey: 'demo-entre-dos-emulator', authDomain: 'localhost', projectId: 'demo-entre-dos', appId: 'demo-entre-dos' }
  : {
    apiKey: import.meta.env.VITE_FIREBASE_API_KEY,
    authDomain: import.meta.env.VITE_FIREBASE_AUTH_DOMAIN,
    projectId: import.meta.env.VITE_FIREBASE_PROJECT_ID,
    appId: import.meta.env.VITE_FIREBASE_APP_ID,
  }
const configured = Object.values(options).every(Boolean)

createRoot(document.getElementById('root')!).render(configured
  ? <App backend={createFirebaseBackend(options, emulator)} />
  : <main className="entry"><Heading title="Entre dos">Falta configurar el acceso de la aplicación.</Heading></main>,
)

if (import.meta.env.PROD && configured && 'serviceWorker' in navigator) {
  window.addEventListener('load', () => { void navigator.serviceWorker.register('/sw.js').catch(() => {}) })
}
