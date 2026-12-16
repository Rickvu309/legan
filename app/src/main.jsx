import './start.js'
import { ready } from './areas.js'
import { createRoot } from 'react-dom/client'
import './design-system'
import { App } from './App.jsx'

ready.then(() => createRoot(document.getElementById('root')).render(<App />))
