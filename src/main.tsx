import { createRoot } from 'react-dom/client'
import './index.css'
import App from './App.tsx'
import { AuthDialogs } from './components/AuthDialogs'

createRoot(document.getElementById('root')!).render(
  <>
    <App />
    <AuthDialogs />
  </>,
)
