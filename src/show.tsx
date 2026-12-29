import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import '@fontsource-variable/inter/index.css'
import '@fontsource-variable/space-grotesk/index.css'
import './index.css'
import App from './App'
import { setDevice, type Device } from './device'

export function show(d: Device) {
  setDevice(d)
  createRoot(document.getElementById('root')!).render(<StrictMode><App /></StrictMode>)
}
