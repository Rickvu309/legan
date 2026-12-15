import { useId } from 'react'
import { Panel } from '../../layout/Panel/Panel.jsx'
import { Button } from '../../components/actions/Button/Button.jsx'
import { Tabs } from '../../components/navigation/Tabs/Tabs.jsx'
import { Inline } from '../../components/primitives/Stack/Stack.jsx'
import { SkeletonRow } from '../../components/feedback/Skeleton/Skeleton.jsx'
import './Collection.css'

// Keep filters, bulk actions and the inspector outside the scrolling results.
export function Collection({
  as, title, actions, create, tabs, value, onChange, label, search, tools, filters, inspector, footer, resultsRef, className = '',
  loading = false, contained = false, onMouseLeave, children,
}) {
  const id = useId()
  const header = create ? <>
    {actions}
    <Button className="collection-create" kind="ghost" icon="plus" onClick={create.onClick} aria-label={create.label} title={create.label}>
      <span>{create.label}</span>
    </Button>
  </> : actions
  const toolbar = (tabs || search || tools) && <>
    {tabs && <Tabs tabs={tabs} value={value} onChange={onChange} label={label || (typeof title === 'string' ? title : 'Views')} panelId={id} />}
    {search}
    {tools && <Inline className="collection-tools" gap={1.5} wrap>{tools}</Inline>}
  </>
  return (
    <Panel as={as} title={title} actions={header} toolbar={toolbar} className={'collection ' + className} bodyClassName="collection-body">
      <div className="collection-main">
        {filters}
        <div ref={resultsRef} id={id} role={tabs ? 'tabpanel' : undefined} aria-labelledby={tabs ? `${id}-${value}` : undefined}
          className={'collection-results' + (contained ? ' is-contained' : '')} onMouseLeave={onMouseLeave}
          aria-busy={loading || undefined}>
          {loading
            ? <div role="status" aria-label="Loading"><SkeletonRow /><SkeletonRow titleWidth="32%" /><SkeletonRow /></div>
            : children}
        </div>
        {footer}
      </div>
      {inspector}
    </Panel>
  )
}
