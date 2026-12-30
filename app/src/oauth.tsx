import { createRoot } from 'react-dom/client'
import { Consent } from './oauth/Consent.tsx'

createRoot(document.getElementById('root')!).render(<Consent />)
void fetch('/api/auth/session')
