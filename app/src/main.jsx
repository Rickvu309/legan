import './start.js'
import { ready } from './areas.js'
import { createRoot } from 'react-dom/client'
import './design-system'
import { App } from './App.jsx'
import { Unavailable } from './Unavailable.jsx'

ready.then(({ state, status }) => {
  if (state === 'signed-out') return
  createRoot(document.getElementById('root')).render(state === 'unavailable' ? <Unavailable status={status} /> : <App />)
})
