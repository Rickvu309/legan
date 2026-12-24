import { Button, Icon, copyWithToast } from '../../../design-system/index.ts'
import './kit.css'

export const copyCommand = (command: string) => copyWithToast(command, 'Command copied')

export const CopyCommand = ({ command }: { command: string }) => (
  <Button size="sm" className="fac-command" aria-label={`Copy ${command}`} onClick={() => copyCommand(command)}><code>{command}</code><Icon name="copy" /></Button>
)
