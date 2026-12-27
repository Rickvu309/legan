import { Button, Menu, usePopover } from '../../../design-system/index.ts'
import { navigate } from '../../../lib/router.ts'
import { recordPath } from '../kit/kinds.ts'
import type { DocKind } from '../kit/spec.ts'

type Above = { id: string; key: string; title: string }

export function DocsAbove({ kind, above, below }: { kind: DocKind; above: readonly Above[]; below: string }) {
  const menu = usePopover<HTMLButtonElement>()
  const name = `${above.length === 1 ? '1 document' : `${above.length} documents`} above ${below}`
  return (
    <>
      <Button ref={menu.ref} kind="ghost" size="sm" className="doc-above" aria-label={`Show ${name}`} aria-haspopup="menu" aria-expanded={menu.open} onClick={menu.toggle}>…</Button>
      {menu.open && (
        <Menu anchor={menu.anchor} onClose={menu.close} width={302} className="fac-whole-names" label={name}
          items={above.map(({ id, key, title }) => ({ id, label: title || key, onSelect: () => navigate(recordPath(kind, key)) }))} />
      )}
    </>
  )
}
