import { useCallback, type ComponentProps } from 'react'
import { Tag, Tooltip, useCut } from '../../../design-system/index.ts'

type WholeTagProps = Omit<ComponentProps<typeof Tag>, 'ref'> & { tip?: string }

export function WholeTag({ tip = '', children, ...tag }: WholeTagProps) {
  const [measure, cut] = useCut<HTMLElement>()
  const ref = useCallback((node: HTMLElement | null) => measure(node?.querySelector<HTMLElement>('.tag-label') ?? null), [measure])
  return <Tooltip label={tip || (cut ? children : '')}><Tag {...tag} ref={ref}>{children}</Tag></Tooltip>
}
