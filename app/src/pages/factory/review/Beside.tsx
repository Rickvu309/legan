import { useLayoutEffect, useRef, type RefObject } from 'react'
import type { PageShot, PictureBlock } from '../../../../../shared/index.ts'
import { Picture, type Spot } from './Compare.tsx'
import { samePlace } from './samePlace.ts'
import type { Shelf } from './shelf.ts'

export function Beside({ designs, built, name, spot, stock, shown, large = false }: { designs: readonly PictureBlock[]; built: PageShot; name: string; spot: RefObject<Spot>; stock: Shelf; shown: boolean; large?: boolean }) {
  const scroller = useRef<HTMLDivElement>(null)
  const side = useRef<HTMLDivElement>(null)
  const placed = useRef(0)
  useLayoutEffect(() => {
    if (!shown || !scroller.current || !side.current) return
    const { y, shot } = spot.current
    scroller.current.scrollTop = samePlace(y, shot ?? built, built) * side.current.clientWidth / built.width
    placed.current = scroller.current.scrollTop
  }, [shown, built, spot])
  const scrolled = () => {
    if (!shown || !scroller.current || !side.current || Math.abs(scroller.current.scrollTop - placed.current) < 1) return
    placed.current = scroller.current.scrollTop
    Object.assign(spot.current, { y: placed.current * built.width / side.current.clientWidth, shot: built })
  }
  return (
    <div className="fac-pic-frame" data-large={large || undefined}>
      <div ref={scroller} className="fac-pic-scroll" tabIndex={0} role="region" aria-label={`The design beside ${name}`} onScroll={scrolled}>
        <div className="fac-pic-beside" style={{ maxWidth: built.width * 2 }}>
          <div>{designs.map(design => <Picture key={design.id} shot={design} alt={design.alt || 'Design'} stock={stock} />)}</div>
          <div ref={side}><Picture key={built.file} shot={built} alt={`${name} as built`} stock={stock} /></div>
          <div className="fac-pic-over">
            <span className="fac-pic-label is-before" aria-hidden="true">Design</span>
            <span className="fac-pic-label is-after" aria-hidden="true">Built</span>
          </div>
        </div>
      </div>
    </div>
  )
}
