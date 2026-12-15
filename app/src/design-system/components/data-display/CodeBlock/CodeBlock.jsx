// CodeBlock: Linear's editor code block. 12px padding, 1.4em lines, monospace, optional line numbers and a Copy button
// that confirms with "Copied". InlineCode is the inline `code` span for prose.
import { useEffect, useRef, useState } from 'react'
import { Button } from '../../actions/Button/Button.jsx'
import { copyText } from '../../../foundations/clipboard.js'
import './CodeBlock.css'

export function CodeBlock({ code = '', language, lineNumbers = false, copyable = true, filename, className = '' }) {
  const [status, setStatus] = useState('Copy')
  const copied = status === 'Copied'
  const timer = useRef()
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
    <figure className={`cblock${head ? ' has-head' : ''} ${className}`}>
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
      <pre className="cblock-pre" data-language={language}>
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

export function InlineCode({ children, className = '' }) {
  return <code className={`cblock-inline ${className}`}>{children}</code>
}
