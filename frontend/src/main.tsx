import './polyfills'

import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
// Wallet adapter CSS has a mid-file @import that PostCSS/Tailwind v4 rejects.
// Pull the file as a raw string and inject it as a plain <style> so it
// bypasses the Tailwind pipeline.
import walletAdapterCss from '@solana/wallet-adapter-react-ui/styles.css?raw'
import './index.css'
import App from './App.tsx'

const styleEl = document.createElement('style')
styleEl.id = 'wallet-adapter-css'
styleEl.textContent = walletAdapterCss
document.head.appendChild(styleEl)

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
)
