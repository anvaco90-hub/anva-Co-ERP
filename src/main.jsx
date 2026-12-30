import React from 'react'
import ReactDOM from 'react-dom/client'
import { BrowserRouter } from 'react-router-dom'
import App from './App.jsx'
import ConfirmHost from './components/common/ConfirmHost.jsx'
import ToastHost from './components/common/ToastHost.jsx'
import ErrorBoundary from './components/ErrorBoundary.jsx'
import { AuthProvider } from './context/AuthContext.jsx'
import { ThemeProvider } from './context/ThemeContext.jsx'
import './index.css'
import { disableAutofill } from './lib/noAutofill.js'

disableAutofill()

// after a deploy an open tab still asks for the old page files: reload once to get the new ones
window.addEventListener('vite:preloadError', (event) => {
  const last = Number(sessionStorage.getItem('preload-reload-at') || 0)
  if (Date.now() - last < 30000) return // reloading did not help: let ErrorBoundary show it
  sessionStorage.setItem('preload-reload-at', String(Date.now()))
  event.preventDefault()
  window.location.reload()
})

ReactDOM.createRoot(document.getElementById('root')).render(
  <React.StrictMode>
    <ErrorBoundary>
      <BrowserRouter
        future={{
          v7_startTransition: true,
          v7_relativeSplatPath: true,
        }}
      >
        <ThemeProvider>
          <AuthProvider>
            <App />
            <ConfirmHost />
            <ToastHost />
          </AuthProvider>
        </ThemeProvider>
      </BrowserRouter>
    </ErrorBoundary>
  </React.StrictMode>
)
