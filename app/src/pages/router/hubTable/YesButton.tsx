import type { ComponentProps } from 'react'
import { Button } from '../../../design-system/index.ts'
import { CostYes } from './costYes.ts'

type Props = Omit<ComponentProps<typeof Button>, 'onClick' | 'to'> & { pair: string; account: string; also?: readonly string[] | undefined; onYes: (yes: CostYes) => void }

export const YesButton = ({ pair, account, also, onYes, ...rest }: Props) => <Button {...rest} onClick={() => onYes(new CostYes(pair, account, also))} />
