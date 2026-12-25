import '@fontsource/baloo-2/700.css'
import '@fontsource/hind/400.css'
import '@fontsource/hind/500.css'
import '@fontsource/hind/600.css'
import { createRoot } from 'react-dom/client'
import type { SaathiApi } from '../../core/types'
import { Card } from './Card'
import { Home } from './Home'
import './style.css'

declare global {
  interface Window {
    saathi: SaathiApi
  }
}

const card = location.hash === '#card'
document.body.className = card ? 'card-page' : 'home-page'
createRoot(document.getElementById('root')!).render(card ? <Card /> : <Home />)
