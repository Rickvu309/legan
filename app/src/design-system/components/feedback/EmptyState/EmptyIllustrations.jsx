import './EmptyState.css'

// Linear's isometric wireframe empty-state drawings, redrawn on Legan tokens.
// Linear draws with four gray tones on a panel fill; the tone classes in EmptyState.css map them to tokens:
// 1 darkest (--body), 2 currentColor (--muted), 3 mid gray, 4 lightest (--field). `f` fills with --panel.
// issues, initiatives, views, inbox and reviews come from Linear's SVGs; work, projects, documents and decks are drawn in the same style.
const s = n => `empty-illus-s${n}`
const k = n => `empty-illus-k${n}`
const F = 'empty-illus-f'
// every drawing ships at a different scale (views 0.7x, inbox 1.25x); a non-scaling stroke keeps all lines at 1.5px on screen
const line = { strokeWidth: 1.5, strokeLinecap: 'round', strokeLinejoin: 'round', vectorEffect: 'non-scaling-stroke' }

// one status disc: a short cylinder with an inner ring, from Linear's "No issues" drawing; the glyph is in absolute coordinates
const Disc = ({ x, y, tone, glyph }) => (
  <>
  <g transform={`translate(${x} ${y})`}>
    <path className={`${F} ${s(tone)}`} {...line} d="M18 33.5c-9.39 0-17-5.96-17-13.3V15h34v5.2c0 7.34-7.61 13.3-17 13.3Z" />
    <ellipse className={`${F} ${s(tone)}`} {...line} cx="18" cy="14.05" rx="17" ry="13.05" />
    <ellipse className={s(1)} {...line} fill="none" cx="18" cy="14" rx="13" ry="9" />
  </g>
  {glyph && <path className={k(2)} d={glyph} />}
  </>
)

// a capsule bar with a stacked base, Linear's initiative row
const Capsule = ({ y, x = 0, base, glyph }) => (
  <g transform={`translate(${x} ${y})`}>
    <path className={`${F} ${s(base)}`} {...line} d="M1 9.73 87 10v5a8 8 0 0 1-8 8H9a8 8 0 0 1-8-8V9.73Z" />
    <path className={`${F} ${s(2)}`} {...line} d="M1 9a8 8 0 0 1 8-8h70a8 8 0 1 1 0 16H9a8 8 0 0 1-8-8Z" />
    <path className={k(glyph)} d="m8.1 12.01 4.38-7.7a.59.59 0 0 1 1.04 0l4.39 7.7c.32.56-.26 1.22-.8.91l-3.82-2.18a.57.57 0 0 0-.58 0L8.9 12.92c-.54.31-1.12-.35-.8-.9Z" />
    <circle className={k(glyph)} cx="64.5" cy="8.5" r="1.5" />
    <circle className={k(3)} cx="71.5" cy="8.5" r="1.5" />
    <circle className={k(4)} cx="78.5" cy="8.5" r="1.5" />
  </g>
)

// one sheet of the views stack: a thin isometric slab
const Sheet = ({ dy, tone }) => (
  <g transform={`translate(0 ${dy})`}>
    <path className={`${F} ${s(tone)}`} {...line} d="M20 88.5a2 2 0 0 1-1.26-1.85v-2.5a3 3 0 0 1 2.7-3l83.55-8.3v4.4a2 2 0 0 1-1 1.73l-41.78 24a6 6 0 0 1-5.22.36l-37-14.84Z" />
    <path className={`${F} ${s(tone)}`} {...line} d="M19.88 84.5a2 2 0 0 1-.27-3.59l42.2-24.33A6 6 0 0 1 67 56.2l37.13 14.5a2 2 0 0 1 .27 3.59L62.2 98.6a6 6 0 0 1-5.2.4L19.88 84.5Z" />
  </g>
)

const Issues = () => (
  <>
    <Disc x={44} y={0} tone={2} glyph="M72 14c0-3.31-4.48-6-10-6v6h10Z" />
    <Disc x={0} y={0} tone={3} />
    <Disc x={0} y={39} tone={3} glyph="M18 53V47c5.52 0 10 2.69 10 6s-4.48 6-10 6-10-2.69-10-6Z" />
    <Disc x={44} y={39} tone={3} glyph="M72 53c0 3.31-4.48 6-10 6V47c5.52 0 10 2.69 10 6Z" />
  </>
)

const Initiatives = () => (
  <>
    <Capsule y={0} base={3} glyph={2} />
    <Capsule y={28} x={20} base={2} glyph={1} />
    <Capsule y={56} base={3} glyph={2} />
  </>
)

const Views = () => (
  <>
    <Sheet dy={21.9} tone={4} />
    <Sheet dy={10.95} tone={3} />
    <Sheet dy={0} tone={2} />
    {/* the lifted top sheet */}
    <path className={`${F} ${s(1)}`} {...line} d="M20.14 72.9a2 2 0 0 1-2.02-.99l-1.25-2.16a3 3 0 0 1 .85-3.94l68.2-48.97 2.2 3.8a2 2 0 0 1 0 2.01L63.94 64.32a6 6 0 0 1-4.34 2.93l-39.46 5.64Z" />
    <path className={`${F} ${s(1)}`} {...line} d="M18.04 69.49a2 2 0 0 1-2.03-2.98L40.4 24.34a6 6 0 0 1 4.29-2.93l39.4-6.01a2 2 0 0 1 2.03 2.98L61.73 60.55a6 6 0 0 1-4.29 2.93l-39.4 6.01Z" />
  </>
)

const Reviews = () => (
  <>
    {/* three dashed orbit rings, outermost lightest */}
    <path className={s(4)} {...line} fill="none" strokeDasharray="3 4" strokeDashoffset="15" d="M109.4 62.57c24.8 15.43 24.8 40.44 0 55.86-24.8 15.43-65 15.43-89.8 0-24.8-15.42-24.8-40.43 0-55.86 24.8-15.43 65-15.43 89.8 0Z" />
    <path className={s(3)} {...line} fill="none" strokeDasharray="3 4" strokeDashoffset="-20" d="M106.57 63.58c23.24 14.1 23.24 36.96 0 51.06-23.23 14.1-60.9 14.1-84.14 0-23.24-14.1-23.24-36.96 0-51.06 23.24-14.1 60.9-14.1 84.14 0Z" />
    <path className={s(2)} {...line} fill="none" strokeDasharray="3 4" strokeDashoffset="10" d="M102.33 65.25c20.9 12.34 20.9 32.34 0 44.68-20.9 12.34-54.77 12.34-75.66 0-20.9-12.34-20.9-32.34 0-44.68 20.9-12.34 54.77-12.34 75.66 0Z" />
    {/* back rim of the base */}
    <path className={s(4)} {...line} fill="none" d="M31 79.6c0-9.6 15.2-17.7 34-17.7s34 8.1 34 17.7" />
    {/* the vessel: a neck that flares into a wide base */}
    <path className={`${F} ${s(2)}`} {...line} d="M46.2 21.9V36.9C46.2 52 31 64 31 79.6c0 9.6 15.2 17.4 34 17.4s34-7.8 34-17.4C99 64 83.8 52 83.8 36.9V21.9" />
    <path className={s(4)} {...line} fill="none" d="M45.6 36.7c0 6.3 8.7 11.1 19.4 11.1s19.4-4.8 19.4-11.1" />
    <path className={s(3)} {...line} fill="none" d="M45.6 21.4c0 5.3 8.7 9.8 19.4 9.8s19.4-4.5 19.4-9.8" />
    <ellipse className={`${F} ${s(2)}`} {...line} cx="65" cy="21.9" rx="18.8" ry="7.6" />
    <ellipse className={s(2)} {...line} fill="none" cx="65" cy="21.9" rx="15" ry="5.6" />
  </>
)

const Inbox = () => (
  <>
    <path className={`${F} ${s(2)}`} {...line} d="M10.4 9.11A10 10 0 0 1 20.22 1h37.56a10 10 0 0 1 9.82 8.11l8.11 42.2a10 10 0 0 1-9.82 11.9H54.7a6.36 6.36 0 0 0-5.65 3.45 6.36 6.36 0 0 1-5.66 3.45H34.6a6.36 6.36 0 0 1-5.66-3.45 6.36 6.36 0 0 0-5.65-3.46H12.1a10 10 0 0 1-9.8-11.89l8.11-42.2Z" />
    <path className={s(1)} {...line} fill="none" d="M14.3 9.03a5 5 0 0 1 4.91-4.08H58.8a5 5 0 0 1 4.91 4.08l8.07 43.22a6 6 0 0 1-5.9 7.1H52.76a5.72 5.72 0 0 0-5.24 3.41 5.72 5.72 0 0 1-5.23 3.42h-6.58a5.72 5.72 0 0 1-5.23-3.42 5.72 5.72 0 0 0-5.24-3.4h-13.1a6 6 0 0 1-5.9-7.1L14.3 9.02Z" />
    <path className={s(2)} {...line} fill="none" d="m2.36 55.6 3.2 14.06A12 12 0 0 0 17.26 79h43.48a12 12 0 0 0 11.7-9.34l3.2-14.06" />
  </>
)

// Legan Work: a pad with the agent spark lifting off it
const Work = () => (
  <>
    <path className={`${F} ${s(3)}`} {...line} d="M10 62v5l38 14 38-14v-5" />
    <path className={`${F} ${s(2)}`} {...line} d="M48 48 86 62 48 76 10 62Z" />
    <path className={s(4)} {...line} fill="none" strokeDasharray="3 4" d="M48 55 67 62 48 69 29 62Z" />
    <ellipse className={k(4)} cx="48" cy="62" rx="9" ry="3.4" />
    <path className={`${F} ${s(1)}`} {...line} d="M48 8c1.6 11.6 4.4 14.4 16 16-11.6 1.6-14.4 4.4-16 16-1.6-11.6-4.4-14.4-16-16 11.6-1.6 14.4-4.4 16-16Z" />
    <path className={`${F} ${s(3)}`} {...line} d="M74 6c.7 4.6 1.9 5.8 6.5 6.5-4.6.7-5.8 1.9-6.5 6.5-.7-4.6-1.9-5.8-6.5-6.5 4.6-.7 5.8-1.9 6.5-6.5Z" />
    <path className={s(4)} {...line} fill="none" d="M24 36.5h.01M48 44v.01" />
  </>
)

// Projects: Linear's project cube with timeline bars on its face
const Projects = () => (
  <>
    <path className={`${F} ${s(3)}`} {...line} d="M8 20v36l32 14V34Z" />
    <path className={`${F} ${s(2)}`} {...line} d="M72 20v36L40 70V34Z" />
    <path className={`${F} ${s(1)}`} {...line} d="M40 6 72 20 40 34 8 20Z" />
    <path className={s(3)} {...line} fill="none" d="m46 41.5 16-7M46 50l10-4.4M46 58.5l20-8.8" />
    <circle className={k(1)} cx="62" cy="34.5" r="1.75" />
    <circle className={k(3)} cx="56" cy="45.6" r="1.75" />
    <circle className={k(2)} cx="66" cy="49.7" r="1.75" />
    <path className={s(4)} {...line} fill="none" strokeDasharray="3 4" d="M14 29.5v20M22 33v20M30 36.5v20" />
  </>
)

// Documents: two pages standing on an isometric plane, the front one with a folded corner
const Documents = () => (
  <>
    <path className={`${F} ${s(3)}`} {...line} d="M30 18 62 2v56L30 74Z" />
    <path className={`${F} ${s(2)}`} {...line} d="M18 26 42 14l8 5v47L18 82Z" />
    <path className={`${F} ${s(2)}`} {...line} d="M42 14v9l8-4" />
    <path className={s(3)} {...line} fill="none" d="m23 37 14-7M23 45l22-11M23 53l14-7M23 61l22-11" />
    <path className={s(4)} {...line} fill="none" d="m23 69 12-6" />
  </>
)

// Decks: a slide on an easel, with a chart and notes on its face
const Decks = () => (
  <>
    <path className={s(3)} {...line} d="M46 58v18M30 76l16-18 16 18" />
    <path className={`${F} ${s(3)}`} {...line} d="M10 12h76v46H10Z" transform="translate(-2 2)" />
    <path className={`${F} ${s(2)}`} {...line} d="M12 8h72v46H12Z" />
    <path className={s(1)} {...line} d="M20 18h26" />
    <path className={s(4)} {...line} d="M20 24h44" />
    <path className={k(2)} d="M24 46h6V36h-6ZM34 46h6V31h-6ZM44 46h6V27h-6Z" />
    <path className={s(3)} {...line} d="M58 32h18M58 38h14M58 44h16" />
    <path className={s(2)} {...line} d="M42 4h12" />
  </>
)

// name: viewBox, natural width and height (Linear's rendered size), drawing, accessible label
export const EMPTY_ILLUSTRATIONS = {
  issues: { viewBox: '0 0 80 74', w: 86, h: 80, label: 'Issue status discs', Draw: Issues },
  initiatives: { viewBox: '0 0 108 80', w: 108, h: 80, label: 'Initiative bars', Draw: Initiatives },
  views: { viewBox: '15 14 92 112', w: 66, h: 80, label: 'Stacked view sheets', Draw: Views },
  reviews: { viewBox: '0 0 130 131', w: 130, h: 131, label: 'Review vessel', Draw: Reviews },
  inbox: { viewBox: '0 0 78 80', w: 98, h: 100, label: 'Inbox tray', Draw: Inbox },
  work: { viewBox: '0 0 96 88', w: 96, h: 88, label: 'Agent spark over a pad', Draw: Work },
  projects: { viewBox: '0 0 80 76', w: 84, h: 80, label: 'Project cube', Draw: Projects },
  documents: { viewBox: '0 0 68 86', w: 63, h: 80, label: 'Document pages', Draw: Documents },
  decks: { viewBox: '0 0 92 80', w: 92, h: 80, label: 'A slide on an easel', Draw: Decks },
}

// size sets the height in px; the width follows the drawing's proportions
export function EmptyIllustration({ name, size }) {
  const art = EMPTY_ILLUSTRATIONS[name]
  if (!art) return null
  const h = size ?? art.h
  const w = Math.round(art.w * h / art.h)
  return (
    <svg className={`empty-illus empty-illus-${name}`} width={w} height={h} viewBox={art.viewBox} fill="none" role="img" aria-label={art.label}>
      <art.Draw />
    </svg>
  )
}
