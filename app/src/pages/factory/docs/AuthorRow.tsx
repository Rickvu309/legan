import type { TextAuthor } from '../../../../../shared/index.ts'
import { PropertyRow } from '../../../design-system/index.ts'
import { AGENT_ICON } from '../../../lib/byline/byline.tsx'
import { authorWords } from '../blueprints/specHistory.ts'
import { useNameOf } from '../kit/Step.tsx'

export function AuthorRow({ textBy }: { textBy: TextAuthor | undefined }) {
  const nameOf = useNameOf()
  return textBy && <PropertyRow icon={AGENT_ICON} label="Author" className="fac-author">{authorWords(textBy, nameOf)}</PropertyRow>
}
