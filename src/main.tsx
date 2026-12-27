import '@fontsource-variable/instrument-sans'
import '@fontsource-variable/bricolage-grotesque'
import '@fontsource/anton/latin-400.css'
import '@fontsource-variable/playfair-display'
import '@fontsource-variable/caveat'
import '@fontsource-variable/jetbrains-mono'
import { createRoot } from 'react-dom/client'
import { language, t } from './text'
import { App } from './ui/App'
import './ui/style.css'

document.documentElement.lang = language
document.title = `Lienzo: ${t.tagline}`
if (document.createElement('canvas').getContext('webgl2')) createRoot(document.getElementById('root')!).render(<App />)
else document.getElementById('root')!.innerHTML = `<p class="cannot">${t.noWebgl}</p>`
