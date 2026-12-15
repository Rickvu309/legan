import { useLayoutEffect, useMemo, useRef, useState } from 'react'
import { Rail } from '../../layout/Rail/Rail.jsx'
import { SidebarContext } from '../../layout/Sidebar/Sidebar.jsx'
import './Frame.css'

// Each frame owns its navigation. A small story or a narrow window can use the
// drawer without hiding the sidebar in another example or saving a preference.
export function Frame({ navigation, sidebar, children, className = '', ...props }) {
  const frame = useRef(null)
  const [control, setControl] = useState(null)
  const [compact, setCompact] = useState(false)
  const hasRail = !!navigation
  const context = useMemo(() => ({ compact, hasRail, control, setControl }), [compact, hasRail, control])
  useLayoutEffect(() => {
    const measure = () => setCompact(frame.current.clientWidth < 760)
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(frame.current)
    return () => observer.disconnect()
  }, [])
  return (
    <SidebarContext.Provider value={context}>
      <div ref={frame} className={'app ' + className} {...props}>
        {navigation && <Rail {...navigation} />}
        {sidebar}
        {children}
      </div>
    </SidebarContext.Provider>
  )
}
