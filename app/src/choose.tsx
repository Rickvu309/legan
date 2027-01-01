import { WorkspaceNotices } from './WorkspaceNotices.tsx'
import { createRoot } from 'react-dom/client'
import { Choose } from './choose/Choose.tsx'

createRoot(document.getElementById('root')!).render(<><Choose /><WorkspaceNotices /></>)
