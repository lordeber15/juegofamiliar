import '@fontsource/figtree/latin-500.css'
import '@fontsource/figtree/latin-700.css'
import '@fontsource/lilita-one/latin-400.css'
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { App } from './App'
import { enviarPendientes } from './api'
import './estilos.css'

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
)
void enviarPendientes()
