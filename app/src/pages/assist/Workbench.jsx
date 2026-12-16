import { useEffect, useRef } from 'react'
import { Button, EmptyState, Panel, toast } from '../../design-system'
import { navigate } from '../../lib/router.js'
import { useStore } from '../../lib/store.js'
import { canAssign } from './access.js'
import { sessionById, startWork } from './sessions.js'
import { WorkSidebar } from './work/WorkSidebar.jsx'
import { NewSession } from './work/NewSession.jsx'
import { SessionPage } from './work/SessionPage.jsx'
import { ChatPage } from './work/ChatPage.jsx'

// Linear's Workbench, called Work in Legan. The route stays /workbench.
// The sidebar lists Legan's sessions; the main panel is the new session home, a session, or a chat.

export function Workbench({ params, query }) {
  const runs = useStore(s => s.runs)
  const enabled = useStore(canAssign)
  const session = useStore(s => params.id ? sessionById(s, params.id) : null)
  const run = params.id ? runs.find(r => r.id === params.id) : null
  const teamAccess = useStore(s => {
    if (!params.id) return true
    const item = session ?? run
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
      const id = startWork({ prompt, issue: query.issue || null, project: query.project || null })
      if (!id) toast('Legan doesn’t have access here')
      navigate(id ? '/workbench/' + id : '/workbench', { replace: true })
    }
  }, [enabled, params.id, prompt, query.issue, query.project])

  return (
    <>
      <WorkSidebar runs={runs} selectedId={params.id || null} />
      {!enabled || !teamAccess ? (
        <Panel>
          <EmptyState illustration="work" variant="compact" title={!enabled ? 'Legan is paused' : 'Legan doesn’t have access to this team'}>
            <Button onClick={() => navigate('/settings/agents/legan')}>Manage permissions</Button>
          </EmptyState>
        </Panel>
      ) : !params.id ? <NewSession key={query.project ?? ''} />
        : session ? <SessionPage key={session.id} session={session} />
          : run ? <ChatPage key={run.id} run={run} />
            : (
              <Panel>
                <EmptyState illustration="work" variant="compact" title="This chat was deleted or never existed">
                  <Button kind="primary" onClick={() => navigate('/workbench')}>New chat</Button>
                </EmptyState>
              </Panel>
            )}
    </>
  )
}
