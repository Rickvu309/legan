import { Component, lazy, Suspense, useSyncExternalStore, type ReactNode } from 'react'
import { createAuthApi } from './lib/remote/auth.ts'

const Notice = lazy(() => import('./WorkspaceNotice.tsx'))
const { notices } = createAuthApi()

class NoticeBoundary extends Component<{ resetKey: string; children: ReactNode }, { failed: boolean }> {
  override state = { failed: false }
  static getDerivedStateFromError() { return { failed: true } }
  override componentDidUpdate(prev: { resetKey: string }) {
    if (this.state.failed && prev.resetKey !== this.props.resetKey) this.setState({ failed: false })
  }
  override render() { return this.state.failed ? null : this.props.children }
}

export function WorkspaceNotices({ vi = navigator.language.startsWith('vi') }: { vi?: boolean }) {
  const { missed, removed, words } = useSyncExternalStore(notices.subscribe, notices.current)
  const resetKey = `${Number(missed)}:${Number(removed)}:${words.length}`
  return missed || removed || words.length
    ? <NoticeBoundary resetKey={resetKey}><Suspense><Notice vi={vi} /></Suspense></NoticeBoundary>
    : null
}
