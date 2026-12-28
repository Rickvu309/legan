import { useEffect } from 'react'
import { openDialog } from '../../design-system/index.ts'
import { LeavingDialog } from '../../leaving/Leaving.tsx'
import { signOut } from '../../lib/remote/index.ts'
import { getState, useStore } from '../../lib/store.ts'

function LogOutDialog({ close }: { close: () => void }) {
  const leaving = useStore(s => s.leaving)
  const gone = !leaving
  useEffect(() => { if (gone) close() }, [gone, close])
  return leaving && <LeavingDialog leaving={leaving} known={getState()} onStay={() => void signOut('stay')} onLose={() => void signOut('lose')} />
}

export function LogOutHost() {
  const leaving = useStore(s => !!s.leaving)
  useEffect(() => {
    if (!leaving) return
    const root = document.documentElement
    const title = document.title
    root.dataset['leaving'] = ''
    document.title = 'Legan'
    openDialog(close => <LogOutDialog close={close} />)
    return () => {
      delete root.dataset['leaving']
      document.title = title
    }
  }, [leaving])
  return null
}
