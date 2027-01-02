import { useStore } from '../../lib/store.ts'
import type { EditPreview } from './editChoice.ts'
import { otherModelLine } from './replyPick.ts'

export function OtherModel({ session, edit }: { session: Parameters<typeof otherModelLine>[0]; edit: EditPreview | undefined }) {
  const line = useStore(s => otherModelLine(session, s, edit))
  return line && <p className="ses-note" role="status">{line}</p>
}
