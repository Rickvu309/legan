import { lazy, Suspense, useSyncExternalStore } from 'react'
import { createAuthApi } from './lib/remote/auth.ts'

const Notice = lazy(() => import('./WorkspaceNotice.tsx'))
const { notices } = createAuthApi()

export function WorkspaceNotices({ vi = navigator.language.startsWith('vi') }: { vi?: boolean }) {
  const { missed, words } = useSyncExternalStore(notices.subscribe, notices.current)
  return missed || words.length ? <Suspense><Notice vi={vi} /></Suspense> : null
}
