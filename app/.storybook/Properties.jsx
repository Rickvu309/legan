import { useContext, useEffect, useId, useState } from 'react'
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

function Editor({ id, name, arg, kind, value, update }) {
  if (kind === 'boolean') return <Toggle id={id} label={name} checked={!!value} onChange={update} />
  if (kind === 'select') {
    const options = arg.options.map((v, i) => ({
      value: i, label: arg.control.labels?.[v] || (v == null || v === '' ? 'Default' : String(v)),
    }))
    return <Select id={id} ariaLabel={name} value={arg.options.indexOf(value)} variant="field" placeholder="Default"
      search={options.length > 9} options={options} onChange={i => update(arg.options[i])} />
  }
  const { min, max, step } = arg.control
  return <Input id={id} type={kind} min={min} max={max} step={step} value={value ?? ''}
    onChange={e => update(kind === 'number' ? e.target.value === '' ? undefined : e.target.valueAsNumber : e.target.value)} />
}

export function StoryControls({ story }) {
  const { channel, getStoryContext } = useContext(DocsContext)
  const group = useId()
  const [args, setArgs] = useState(() => getStoryContext(story).args)
  useEffect(() => {
    const sync = event => {
      if (event.storyId === story.id) setArgs(event.args)
    }
    channel.on(STORY_ARGS_UPDATED, sync)
    return () => channel.off(STORY_ARGS_UPDATED, sync)
  }, [channel, story.id])
  const controls = Object.entries(story.argTypes).filter(([name, arg]) =>
    name !== 'className' && !arg.table?.disable &&
    (!arg.if || !arg.if.arg || args[arg.if.arg]) && editorFor(arg, args[name]))
  if (!controls.length) return null
  return (
    <div className="reference-controls" role="group" aria-label="Example controls">
      {controls.map(([name, arg]) => {
        const id = group + '-' + name
        const kind = editorFor(arg, args[name])
        const update = value => {
          const updatedArgs = { [name]: value }
          setArgs(current => ({ ...current, ...updatedArgs }))
          channel.emit(UPDATE_STORY_ARGS, { storyId: story.id, updatedArgs })
        }
        return <div className="reference-control" key={name}>
          <label htmlFor={id}>{name}</label>
          <Editor id={id} name={name} arg={arg} value={args[name]} kind={kind} update={update} />
        </div>
      })}
    </div>
  )
}

const slots = new Set(['children', 'leading', 'trailing', 'actions', 'toolbar', 'glyph', 'filters', 'sidebar',
  'after', 'inspector', 'footer', 'footerLeft', 'footerRight', 'preview'])
const kinds = { text: 'string', string: 'string', range: 'number', color: 'CSS color', object: 'object', number: 'number', boolean: 'boolean' }

function valueType(name, arg, value) {
  const declared = arg.table?.type?.summary
  if (declared && !['unknown', 'any', 'other'].includes(declared)) return declared
  if (arg.options?.length) {
    if (arg.options.length > 12) return typeof arg.options[0]
    return arg.options.map(v => v == null ? 'optional' : String(v)).join(' | ')
  }
  if (/^on[A-Z]/.test(name) || typeof value === 'function') return 'function'
  if (Array.isArray(value)) return 'array'
  if (value?.$$typeof || slots.has(name)) return 'ReactNode'
  if (value != null) return typeof value
  const fallback = arg.table?.defaultValue?.summary
  if (/^(true|false)$/.test(fallback)) return 'boolean'
  if (/^-?\d+(\.\d+)?$/.test(fallback)) return 'number'
  if (/^['"]/.test(fallback) || ['htmlFor', 'panelId', 'icon', 'secondaryText'].includes(name)) return 'string'
  if (fallback === '[]') return 'array'
  return kinds[arg.type?.name] || kinds[arg.control?.type]
}

export function Properties({ story }) {
  const rows = Object.entries(story.argTypes).filter(([name, arg]) =>
    name !== 'className' && !arg.table?.disable && !['Story events', 'Example'].includes(arg.table?.category))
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
                <div className="reference-type">
                  <code>{type}</code>
                  {initial && initial !== 'undefined' && <span>Default <code>{initial}</code></span>}
                </div>
                {arg.description && <p>{arg.description}</p>}
              </dd>
            </div>
          )
        })}
      </dl>
    </details>
  )
}
