import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import '@fontsource-variable/inter'
import './styles.css'
import { LampController } from './LampController'

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <LampController />
  </StrictMode>,
)
