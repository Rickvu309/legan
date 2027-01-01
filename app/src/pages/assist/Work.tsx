import { useEffect, useRef, type ComponentProps } from 'react'
import { Button, EmptyState, Panel, toast } from '../../design-system/index.ts'
import { navigate } from '../../lib/router.ts'
import { useStore } from '../../lib/store.ts'
import { available } from '../../lib/available.ts'
import { canAssign } from './access.ts'
import { canStartWork, caughtUp, clearPending, pendingOf, pendingSession, sessionById, startWork } from './sessions.ts'
import { officeHome } from './officeHome.ts'
import { WorkSidebar } from './work/WorkSidebar.tsx'
import { NewSession } from './work/NewSession.tsx'
import { openNewChat } from './work/newChat.ts'
import { SessionPage } from './work/SessionPage.tsx'
import { ChatPage } from './work/ChatPage.tsx'

type StartInput = { issueId: string | null; projectId: string | null }

type Props = {
  params: { id?: string }
  query: { prompt?: string; issue?: string; project?: string; home?: string }
}

export function Work({ params, query }: Props) {
  const runs = useStore(s => s.runs)
  const enabled = useStore(canAssign)
  const stored = useStore(s => params.id ? sessionById(s, params.id) : null)
  const pending = useStore(s => params.id ? pendingOf(s, params.id) : null)
  const session = stored && caughtUp(stored, pending) ? stored : null
  useEffect(() => { if (session && pending) clearPending(session.id) }, [session, pending])
  const run = params.id ? runs.find(r => r.id === params.id) : null
  const teamAccess = useStore(s => {
    if (!params.id) return true
    const item: { issue?: string | null; project?: string | null; team?: string | null } | null | undefined = session ?? run ?? (pending && { issue: (pending.input as StartInput).issueId, project: (pending.input as StartInput).projectId })
    const team = s.issues.find(i => i.id === item?.issue)?.team ?? s.projects.find(p => p.id === item?.project)?.team ?? item?.team
    return canAssign(s, team)
  })
  const consumed = useRef('')
  const prompt = query.prompt

  useEffect(() => {
    if (!enabled || !prompt || params.id) { consumed.current = ''; return }
    const request = JSON.stringify([prompt, query.issue, query.project])
    if (consumed.current !== request) {
      consumed.current = request
      if (!canStartWork()) return navigate('/work', { replace: true })
      const id = startWork({ prompt, issue: query.issue || null, project: query.project || null })
      if (!id) toast('Legan doesn’t have access here')
      navigate(id ? '/work/' + id : '/work', { replace: true })
    }
  }, [enabled, params.id, prompt, query.issue, query.project])

  return (
    <>
      {(params.id || !officeHome(query)) && <WorkSidebar runs={runs} selectedId={params.id || null} />}
      {!enabled || !teamAccess ? (
        <Panel>
          <EmptyState illustration="work" variant="compact" title={!enabled ? 'Legan is paused' : 'Legan doesn’t have access to this team'}>
            {available('agentAccess') && <Button onClick={() => navigate('/settings/agents/legan')}>Manage permissions</Button>}
          </EmptyState>
        </Panel>
      ) : !params.id ? <NewSession key={query.project ?? ''} issue={query.issue ?? null} />
        : session ? <SessionPage key={session.id} session={session} />
          : pending ? <SessionPage key={params.id} session={pendingSession(params.id, pending) as ComponentProps<typeof SessionPage>['session']} />
          : run ? <ChatPage key={run.id} run={run} />
            : (
              <Panel>
                <EmptyState illustration="work" variant="compact" title="Chat not found">
                  <Button kind="primary" onClick={openNewChat}>New chat</Button>
                </EmptyState>
              </Panel>
            )}
    </>
  )
}
