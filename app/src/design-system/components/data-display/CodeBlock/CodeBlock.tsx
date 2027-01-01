import { useEffect, useRef, useState, type ReactNode } from 'react'
import { Button } from '../../actions/Button/Button.tsx'
import { copyText } from '../../../foundations/clipboard.ts'
import { useCut } from '../../../hooks/useCut.ts'
import './CodeBlock.css'

export interface CodeBlockProps {
  code?: string
  language?: string
  lineNumbers?: boolean
  copyable?: boolean
  showCopy?: boolean
  filename?: string
  className?: string
}

export function CodeBlock({ code = '', language, lineNumbers = false, copyable = true, showCopy = false, filename, className = '' }: CodeBlockProps) {
  const [status, setStatus] = useState('Copy')
  const copied = status === 'Copied'
  const [box, scrolls] = useCut<HTMLPreElement>()
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined)
  useEffect(() => () => clearTimeout(timer.current), [])
  const lines = code.replace(/\n$/, '').split('\n')

  const copy = async () => {
    const success = await copyText(code)
    setStatus(success ? 'Copied' : 'Copy failed')
    clearTimeout(timer.current)
    timer.current = setTimeout(() => setStatus('Copy'), 1600)
  }

  const head = filename || language
  return (
    <figure className={`cblock${head ? ' has-head' : ''}${showCopy ? ' copy-shown' : ''} ${className}`}>
      {head && (
        <figcaption className="cblock-head">
          {filename && <span className="cblock-file">{filename}</span>}
          {language && <span className="cblock-lang">{language}</span>}
        </figcaption>
      )}
      {copyable && (
        <Button type="button" kind="ghost" size="sm" icon={copied ? 'check' : 'copy'} className={`cblock-copy${copied ? ' done' : ''}`} onClick={copy} aria-label={status === 'Copy' ? 'Copy code' : status}>
          <span aria-live="polite">{status}</span>
        </Button>
      )}
      <pre ref={box} className="cblock-pre" data-language={language} {...(scrolls && { tabIndex: 0, role: 'group', 'aria-label': filename ?? 'Code' })}>
        <code className={`cblock-code${lineNumbers ? ' numbered' : ''}`}>
          {lines.map((l, i) => (
            <span key={i} className="cblock-line">
              {lineNumbers && <span className="cblock-num" aria-hidden="true">{i + 1}</span>}
              <span className="cblock-text">{l || '​'}</span>
            </span>
          ))}
        </code>
      </pre>
    </figure>
  )
}

export interface InlineCodeProps {
  children?: ReactNode
  className?: string
}

export function InlineCode({ children, className = '' }: InlineCodeProps) {
  return <code className={`cblock-inline ${className}`}>{children}</code>
}
