import './start.js'
import { createRoot } from 'react-dom/client'
import '../ref/fonts.css'
import './design-system'
import { App } from './App.jsx'

createRoot(document.getElementById('root')).render(<App />)
