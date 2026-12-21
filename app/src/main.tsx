import './start.ts'
import { ready } from './areas.ts'
import { createRoot } from 'react-dom/client'
import { flushSync } from 'react-dom'
import './design-system/index.ts'
import { App } from './App.tsx'
import { Unavailable } from './Unavailable.tsx'

ready.then(({ state, status }) => {
  if (state === 'signed-out') return
  const root = createRoot(document.getElementById('root')!)
  flushSync(() => root.render(state === 'unavailable' ? <Unavailable status={status} /> : <App />))
  document.querySelector('.boot')?.remove()
})
