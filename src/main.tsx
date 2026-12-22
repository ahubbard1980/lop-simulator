import { createRoot } from 'react-dom/client'
import './index.css'
import './play/play.css'
import App from './App.tsx'
import { AuthDialogs } from './components/AuthDialogs'
import { ErrorBoundary, PageFailed } from './components/ErrorBoundary'
import { runEffects } from './effects'
import { startErrorLog } from './net/errorLog'
import { useTutorialStore } from './tutorial/tutorialStore'

startErrorLog()
runEffects()

// The website's "Play the Tutorial" links here with ?tutorial. It's taken off
// the address so that reloading afterwards opens the setup screen.
const link = new URL(window.location.href)
if (link.searchParams.has('tutorial')) {
  link.searchParams.delete('tutorial')
  window.history.replaceState(null, '', link)
  useTutorialStore.getState().start()
}

createRoot(document.getElementById('root')!).render(
  <>
    <ErrorBoundary name="page" fallback={<PageFailed />}>
      <App />
    </ErrorBoundary>
    <ErrorBoundary name="account dialogs">
      <AuthDialogs />
    </ErrorBoundary>
  </>,
)
