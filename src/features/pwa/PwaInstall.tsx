import { useSyncExternalStore } from 'react'
import { Download } from 'lucide-react'

interface InstallPromptEvent extends Event { prompt(): Promise<unknown>; userChoice: Promise<unknown> }
let promptEvent: InstallPromptEvent | null = null
let installed = false
const subscribers = new Set<() => void>()
const display = window.matchMedia('(display-mode: standalone)')
const standalone = () => display.matches || (navigator as Navigator & { standalone?: boolean }).standalone === true
const publish = () => subscribers.forEach(listener => listener())

window.addEventListener('beforeinstallprompt', event => {
  const candidate = event as InstallPromptEvent
  if (installed || standalone() || typeof candidate.prompt !== 'function' || !candidate.userChoice) return
  event.preventDefault()
  promptEvent = candidate
  publish()
})
window.addEventListener('appinstalled', () => { installed = true; promptEvent = null; publish() })
const displayChanged = () => { if (standalone()) promptEvent = null; publish() }
if (typeof display.addEventListener === 'function') display.addEventListener('change', displayChanged)
else display.addListener(displayChanged)

function subscribe(listener: () => void) { subscribers.add(listener); return () => { subscribers.delete(listener) } }
function visible() { return !!promptEvent && !installed && !standalone() }

export default function PwaInstall() {
  const available = useSyncExternalStore(subscribe, visible, () => false)
  if (!available) return null
  return <button type="button" className="map pwa-install" onClick={() => {
    const event = promptEvent
    promptEvent = null
    publish()
    if (event && !standalone()) { try { void event.prompt().catch(() => {}) } catch { /* The prompt can only be used once. */ } }
  }}><Download size={17} aria-hidden="true" />安裝 App</button>
}
