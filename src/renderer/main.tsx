import '@fontsource/ibm-plex-sans/400.css'
import '@fontsource/ibm-plex-sans/500.css'
import '@fontsource/ibm-plex-sans/600.css'
import '@fontsource/ibm-plex-mono/400.css'
import '@fontsource/ibm-plex-mono/500.css'
import './theme.css'
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { App } from './App'
import { api } from './format'

// Auto-hide scrollbars: mark whatever is scrolling for a moment, so CSS shows its thumb.
const hideTimers = new WeakMap<Element, ReturnType<typeof setTimeout>>()
document.addEventListener(
  'scroll',
  (e) => {
    const el = e.target instanceof Element ? e.target : document.scrollingElement
    if (!el) return
    el.classList.add('scrolling')
    clearTimeout(hideTimers.get(el))
    hideTimers.set(el, setTimeout(() => el.classList.remove('scrolling'), 900))
  },
  true,
)

// No window buttons in full screen or on Linux (native frame): CSS drops the space kept for them.
api.onFullscreen((on) => document.body.classList.toggle('fullscreen', on))
document.body.classList.toggle('linux', !api.mac)

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
)
