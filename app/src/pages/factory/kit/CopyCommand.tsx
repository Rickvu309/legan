import { Fragment } from 'react'
import { Button, Icon, copyWithToast } from '../../../design-system/index.ts'
import './kit.css'

export const copyCommand = (command: string) => copyWithToast(command, 'Command copied')

export function CommandText({ command }: { command: string }) {
  const parts = command.split(/ (?=--?[a-z])/i)
  return <code className="fac-command-text">{parts.length < 2 ? command : parts.map((part, i) => <Fragment key={i}>{i > 0 && ' '}<span>{part}</span></Fragment>)}</code>
}

export const CopyCommand = ({ command }: { command: string }) => (
  <Button size="sm" className="fac-command" aria-label={`Copy ${command}`} onClick={() => copyCommand(command)}><CommandText command={command} /><Icon name="copy" /></Button>
)
