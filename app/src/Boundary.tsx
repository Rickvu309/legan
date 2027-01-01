import { Component, useEffect, useRef, type ReactNode } from 'react'
import { Button, DesignSystemProvider, EmptyState, Panel } from './design-system/index.ts'
import { useStore } from './lib/store.ts'
import { getRoute, useRoute } from './lib/router.ts'
import { actions } from './shell/actions.ts'
import { pageResolver } from './lib/routeMatch.ts'
import { pageRoutes } from './pagePacks.ts'
import { api } from './lib/remote/index.ts'

type Props = { whole?: boolean; at: string; instead: ReactNode; children: ReactNode }
type State = { at: string; failed: boolean }

export class Boundary extends Component<Props, State> {
  override state: State = { at: this.props.at, failed: false }

  static getDerivedStateFromError(): Partial<State> {
    return { failed: true }
  }

  static getDerivedStateFromProps({ at }: Props, state: State): State | null {
    return at === state.at ? null : { at, failed: false }
  }

  override componentDidCatch(error: unknown) {
    if (import.meta.env.VITE_LEGAN_REMOTE !== '1') return
    try {
      const route = pageResolver(pageRoutes)(getRoute().path)?.route
      api().reportPageError(error, route?.path ?? '', !!this.props.whole)
    } catch {}
  }

  override render() {
    return this.state.failed ? this.props.instead : this.props.children
  }
}

function CantShow({ title, text }: { title: string; text: string }) {
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => { if (document.activeElement === document.body) ref.current?.focus() }, [])
  return (
    <div ref={ref} role="alert" tabIndex={-1} style={{ height: '100%', outline: 'none' }}>
      <EmptyState title={title} text={text}>
        <Button kind="primary" onClick={() => location.reload()}>Reload</Button>
      </EmptyState>
    </div>
  )
}

const PageSays = () => <CantShow title="This page can’t be shown" text="Open another page, or reload this one." />

export const PageCantShow = () => <Panel title=""><PageSays /></Panel>

actions.PageBoundary = ({ at, panel, children }) => <Boundary at={at} instead={panel ? <PageCantShow /> : <PageSays />}>{children}</Boundary>

function AppCantShow() {
  const theme = useTheme()
  return <DesignSystemProvider theme={theme}><main style={{ height: '100%' }}><CantShow title="Legan can’t be shown" text="Reload the page to try again." /></main></DesignSystemProvider>
}

export function useTheme(): 'dark' | 'light' | undefined {
  const picked = useStore(s => s.settings?.preferences?.theme)
  return picked === 'Dark' ? 'dark' : picked === 'Light' ? 'light' : undefined
}

export function WholeApp({ children }: { children: ReactNode }) {
  const { raw } = useRoute()
  return <Boundary whole at={raw} instead={<AppCantShow />}>{children}</Boundary>
}
