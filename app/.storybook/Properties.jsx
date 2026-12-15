import { useContext, useEffect, useState } from 'react'
import { DocsContext } from '@storybook/addon-docs/blocks'
import { STORY_ARGS_UPDATED, UPDATE_STORY_ARGS } from 'storybook/internal/core-events'
import { Input, Select, Toggle } from '../src/design-system'

// Only offer inline controls for values that round-trip through Storybook.
// React children, functions and nested objects stay intact in the story.
function editorFor(arg, value) {
  if (arg.control === false || arg.control?.disable || !arg.control) return
  if (arg.options?.length && arg.options.every(x => x == null || ['number', 'boolean', 'string'].includes(typeof x))) return 'select'
  const type = arg.control.type
  if (type === 'boolean') return 'boolean'
  if (type === 'number' || type === 'range') return 'number'
  if (type === 'text' && (value == null || typeof value === 'string')) return 'text'
}

function Editor({ name, arg, kind, value, update }) {
  if (kind === 'boolean') return <Toggle label={name} checked={!!value} onChange={update} />
  if (kind === 'select') {
    const options = arg.options.map((v, i) => ({
      value: i, label: arg.control.labels?.[v] || (v == null || v === '' ? 'Default' : String(v)),
    }))
    return <Select ariaLabel={name} value={arg.options.indexOf(value)} variant="field" placeholder="Default"
      search={options.length > 9} options={options} onChange={i => update(arg.options[i])} />
  }
  const { min, max, step } = arg.control
  return <Input type={kind} aria-label={name} min={min} max={max} step={step} value={value ?? ''}
    onChange={e => update(kind === 'number' ? e.target.value === '' ? undefined : e.target.valueAsNumber : e.target.value)} />
}

export function StoryControls({ story }) {
  const { channel, getStoryContext } = useContext(DocsContext)
  const [args, setArgs] = useState(() => getStoryContext(story).args)
  useEffect(() => {
    const sync = event => {
      if (event.storyId === story.id) setArgs(event.args)
    }
    channel.on(STORY_ARGS_UPDATED, sync)
    return () => channel.off(STORY_ARGS_UPDATED, sync)
  }, [channel, story.id])
  const controls = Object.entries(story.argTypes).filter(([name, arg]) =>
    !arg.table?.disable && editorFor(arg, args[name]))
  if (!controls.length) return null
  return (
    <div className="reference-controls" role="group" aria-label="Example controls">
      {controls.map(([name, arg]) => {
        const kind = editorFor(arg, args[name])
        const update = value => {
          const updatedArgs = { [name]: value }
          setArgs(current => ({ ...current, ...updatedArgs }))
          channel.emit(UPDATE_STORY_ARGS, { storyId: story.id, updatedArgs })
        }
        return <div className="reference-control" key={name}>
          <span>{name}</span>
          <Editor name={name} arg={arg} value={args[name]} kind={kind} update={update} />
        </div>
      })}
    </div>
  )
}

function valueType(name, arg, value) {
  const declared = arg.table?.type?.summary
  if (declared && !['unknown', 'any', 'other'].includes(declared)) return declared
  if (arg.options?.length) return arg.options.length > 12 ? 'options' : arg.options.map(v => v == null ? 'optional' : String(v)).join(' | ')
  if (/^on[A-Z]/.test(name) || typeof value === 'function') return 'function'
  if (Array.isArray(value)) return 'array'
  if (value?.$$typeof) return 'React node'
  if (value != null) return typeof value
  const fallback = arg.table?.defaultValue?.summary
  if (/^(true|false)$/.test(fallback)) return 'boolean'
  if (/^-?\d+(\.\d+)?$/.test(fallback)) return 'number'
  if (/^['"]/.test(fallback)) return 'string'
  const kind = arg.type?.name || arg.control?.type
  return ({ text: 'string', range: 'number', color: 'CSS color', object: 'object', number: 'number', boolean: 'boolean' })[kind]
}

export function Properties({ story }) {
  const rows = Object.entries(story.argTypes).filter(([, arg]) => !arg.table?.disable)
  if (!rows.length) return null
  return (
    <details className="reference-props">
      <summary>Properties</summary>
      <dl>
        {rows.map(([name, arg]) => {
          const type = valueType(name, arg, story.initialArgs[name])
          const initial = arg.table?.defaultValue?.summary
          return (
            <div key={name}>
              <dt><code>{name}</code>{arg.type?.required && <small>Required</small>}</dt>
              <dd>
                {arg.description && <p>{arg.description}</p>}
                <div className="reference-type">
                  {type && <code>{type}</code>}
                  {initial && initial !== 'undefined' && <span>Default <code>{initial}</code></span>}
                </div>
              </dd>
            </div>
          )
        })}
      </dl>
    </details>
  )
}
