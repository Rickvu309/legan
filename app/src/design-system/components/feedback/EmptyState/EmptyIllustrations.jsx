import './EmptyState.css'

// Linear-style wireframe empty-state drawings on one shared system:
// - one 2:1 isometric grid. A point on the plane (u, v) at height z lands at x = u - v, y = (u + v) / 2 - z,
//   so every edge runs at the pixel-clean 2:1 slope and every circle is a 2:1 ellipse;
// - one unit is one pixel at the natural size, and every stroke is 1.5px on screen, at any `size` (the tray is 1.875, as Linear draws it);
// - four gray tones mapped to tokens in EmptyState.css: 1 darkest (--body), 2 currentColor (--muted), 3 mid gray,
//   4 lightest (--field). Top faces take 2, sides 3, guides 4, and the one focal object 1. `f` fills with --panel.
const s = n => `empty-illus-s${n}`
const k = n => `empty-illus-k${n}`
const F = 'empty-illus-f'
const line = { strokeWidth: 1.5, strokeLinecap: 'round', strokeLinejoin: 'round', vectorEffect: 'non-scaling-stroke' }

const n2 = n => Math.round(n * 100) / 100
const xy = (u, v, z = 0) => [n2(u - v), n2((u + v) / 2 - z)]
const at = (u, v, z) => xy(u, v, z).join(' ')
const M = (u, v, z) => 'M' + at(u, v, z)
const L = (u, v, z) => 'L' + at(u, v, z)
// an arc of a plane circle of radius r; sweep 1 turns from +u toward +v
const A = (r, sweep, u, v, z, large = 0) => `A${n2(r * Math.SQRT2)} ${n2(r * Math.SQRT1_2)} 0 ${large} ${sweep} ${at(u, v, z)}`

// the outline of a rounded rectangle lying on the plane at height z
function plate(u, v, w, d, r, z) {
  const R = Math.min(r, w / 2, d / 2), u1 = u + w, v1 = v + d
  if (!R) return M(u, v, z) + L(u1, v, z) + L(u1, v1, z) + L(u, v1, z) + 'Z'
  return M(u + R, v, z) + L(u1 - R, v, z) + A(R, 1, u1, v + R, z) + L(u1, v1 - R, z) + A(R, 1, u1 - R, v1, z)
    + L(u + R, v1, z) + A(R, 1, u, v1 - R, z) + L(u, v + R, z) + A(R, 1, u + R, v, z) + 'Z'
}

// the two visible side walls of that rectangle raised from z to z + h, as one silhouette
function walls(u, v, w, d, r, z, h) {
  const R = Math.min(r, w / 2, d / 2), u1 = u + w, v1 = v + d, z1 = z + h, c = R * Math.SQRT1_2
  if (!R) return M(u, v1, z1) + L(u, v1, z) + L(u1, v1, z) + L(u1, v, z) + L(u1, v, z1) + L(u1, v1, z1) + 'Z'
  const lu = u + R - c, lv = v1 - R + c, ru = u1 - R + c, rv = v + R - c
  return M(lu, lv, z1) + L(lu, lv, z) + A(R, 0, u + R, v1, z) + L(u1 - R, v1, z) + A(R, 0, u1, v1 - R, z) + L(u1, v + R, z) + A(R, 0, ru, rv, z)
    + L(ru, rv, z1) + A(R, 1, u1, v + R, z1) + L(u1, v1 - R, z1) + A(R, 1, u1 - R, v1, z1) + L(u + R, v1, z1) + A(R, 1, lu, lv, z1) + 'Z'
}

// a rounded slab standing on z: walls in `side` tone, the top face in `top` tone
const Slab = ({ u = 0, v = 0, w, d, r = 0, z = 0, h = 0, top = 2, side = 3 }) => (
  <>
    {h > 0 && <path className={`${F} ${s(side)}`} {...line} d={walls(u, v, w, d, r, z, h)} />}
    {h > 0 && !r && <path className={s(side)} {...line} d={M(u + w, v + d, z) + L(u + w, v + d, z + h)} />}
    <path className={`${F} ${s(top)}`} {...line} d={plate(u, v, w, d, r, z + h)} />
  </>
)

// a straight stroke along the grid
const Stroke = ({ from, to, tone = 3, dash }) => (
  <path className={s(tone)} {...line} fill="none" strokeDasharray={dash} d={M(...from) + L(...to)} />
)

// a polygon through grid points, for faces that stand upright
const Face = ({ points, tone = 2 }) => (
  <path className={`${F} ${s(tone)}`} {...line} d={points.map((p, i) => (i ? L : M)(...p)).join('') + 'Z'} />
)

// a pie wedge on a plane circle, clockwise on screen from 12 o'clock; `turn` is the share filled, 0 to 1
function wedge(cu, cv, z, r, turn) {
  const p = a => [cu + r * Math.cos(a), cv + r * Math.sin(a)]
  const a0 = 1.25 * Math.PI, a1 = a0 + turn * 2 * Math.PI
  return M(cu, cv, z) + L(...p(a0), z) + A(r, 1, ...p(a1), z, turn > 0.5 ? 1 : 0) + 'Z'
}

// Issues: four status discs on the grid, todo to in review; the front disc is the focal one
const Disc = ({ u, v, turn, focal }) => {
  const r = 12, h = 6, [x, y] = xy(u, v, h)
  return (
    <>
      <Slab u={u - r} v={v - r} w={2 * r} d={2 * r} r={r} h={h} top={focal ? 1 : 2} />
      <ellipse className={s(focal ? 1 : 3)} {...line} fill="none" cx={x} cy={y} rx={n2(8 * Math.SQRT2)} ry={n2(8 * Math.SQRT1_2)} />
      {turn > 0 && <path className={k(focal ? 1 : 2)} d={wedge(u, v, h, 5, turn)} />}
    </>
  )
}
const Issues = () => (
  <>
    <Disc u={0} v={0} turn={0} />
    <Disc u={32} v={0} turn={0.25} />
    <Disc u={0} v={32} turn={0.5} />
    <Disc u={32} v={32} turn={0.75} focal />
  </>
)

// No matching issues: a dashed plate with the three filter bars lying on it, longest at the back, Linear's filtered-out list
const Filter = () => (
  <>
    <path className={s(4)} {...line} fill="none" strokeDasharray="4 4" d={plate(0, 0, 80, 80, 10, 0)} />
    <Slab u={22} v={9} w={10} d={62} r={5} z={20} h={4} top={1} />
    <Slab u={36} v={17} w={10} d={46} r={5} z={14} h={4} top={1} />
    <Slab u={50} v={25} w={10} d={30} r={5} z={8} h={4} top={1} />
  </>
)

// Initiatives: three roadmap bars side by side, each with its progress along the top
const Bar = ({ u, v, w, done, focal }) => (
  <>
    <Slab u={u} v={v} w={w} d={14} r={7} h={5} top={focal ? 1 : 2} />
    <Stroke from={[u + 7, v + 7, 5]} to={[u + w - 7, v + 7, 5]} tone={4} />
    <Stroke from={[u + 7, v + 7, 5]} to={[u + 7 + done, v + 7, 5]} tone={focal ? 1 : 2} />
  </>
)
const Initiatives = () => (
  <>
    <Bar u={0} v={0} w={50} done={24} />
    <Bar u={12} v={22} w={54} done={32} focal />
    <Bar u={2} v={44} w={42} done={12} />
  </>
)

// Views: a stack of sheets, the top one lifted with the filter lines of a saved view
const Views = () => (
  <>
    <Slab w={40} d={40} r={4} h={2} top={4} side={4} />
    <Slab w={40} d={40} r={4} z={7} h={2} top={3} side={4} />
    <Slab w={40} d={40} r={4} z={14} h={2} top={3} />
    <Slab w={40} d={40} r={4} z={28} h={2} top={1} side={3} />
    <Stroke from={[9, 10, 30]} to={[31, 10, 30]} tone={2} />
    <Stroke from={[9, 18, 30]} to={[23, 18, 30]} tone={3} />
    <Stroke from={[9, 26, 30]} to={[27, 26, 30]} tone={3} />
  </>
)

// Reviews: a flask over three dashed rings, Linear's "Nothing to review". Drawn front on, like Linear's, not on the grid
const ring = (cy, rx, ry, tone, offset) => (
  <ellipse className={s(tone)} {...line} fill="none" cx={64.5} cy={cy} rx={rx} ry={ry} strokeDasharray="3 4" strokeDashoffset={offset} />
)
const Flask = () => (
  <>
    {ring(90.5, 63.5, 39.5, 4, 15)}
    {ring(89, 59.5, 36, 3, -20)}
    {ring(87.5, 53.5, 31.5, 2, 10)}
    <path className={s(4)} {...line} fill="none" d="M31 79.5A34 18 0 0 1 99 79.5" />
    <path className={`${F} ${s(1)}`} {...line} d="M46 22V37L32 75.5Q31 77.5 31 79.5A34 18 0 0 0 99 79.5Q99 77.5 98 75.5L84 37V22A19 7 0 0 0 46 22Z" />
    <path className={s(4)} {...line} fill="none" d="M46 37A19 10.5 0 0 0 84 37" />
    <path className={s(3)} {...line} fill="none" d="M46 22A19 8.5 0 0 0 84 22" />
    <ellipse className={s(2)} {...line} fill="none" cx={65} cy={21.5} rx={15.5} ry={5.5} />
  </>
)

// Reviews with items: the flask tipped over a stack of three drafts, Linear's "10 reviews". Drawn front on, like the flask.
const SHEET = [[12.8, 65.3], [76.2, 55.3], [129.5, 115.3], [64.5, 130]]
const sheet = (dx, dy, r = 3) => {
  const p = SHEET.map(([x, y]) => [x + dx, y + dy])
  const toward = (a, b) => { const l = Math.hypot(b[0] - a[0], b[1] - a[1]); return [n2(a[0] + (b[0] - a[0]) * r / l), n2(a[1] + (b[1] - a[1]) * r / l)] }
  return p.map((c, i) => {
    const prev = p[(i + 3) % 4], next = p[(i + 1) % 4], a = toward(c, prev), b = toward(c, next)
    return `${i ? 'L' : 'M'}${a.join(' ')}Q${n2(c[0])} ${n2(c[1])} ${b.join(' ')}`
  }).join('') + 'Z'
}
// a tilted ellipse as a point list, and the two outer lines that join two of them into a cone
const oval = (cx, cy, rx, ry, deg) => {
  const t = deg * Math.PI / 180
  return a => [cx + rx * Math.cos(a) * Math.cos(t) - ry * Math.sin(a) * Math.sin(t), cy + rx * Math.cos(a) * Math.sin(t) + ry * Math.sin(a) * Math.cos(t)]
}
function cone(e1, e2) {
  const [x1, y1] = e1(0), [x2, y2] = e2(0), c1 = e1(Math.PI), c2 = e2(Math.PI)
  const mx1 = (x1 + c1[0]) / 2, my1 = (y1 + c1[1]) / 2, mx2 = (x2 + c2[0]) / 2, my2 = (y2 + c2[1]) / 2
  const nx = my1 - my2, ny = mx2 - mx1
  const side = (e, sign) => { let best = null; for (let i = 0; i < 360; i++) { const q = e(i * Math.PI / 180), d = sign * (q[0] * nx + q[1] * ny); if (!best || d > best.d) best = { q, d } } return best.q }
  const ln = sign => { const a = side(e1, sign), b = side(e2, sign); return `M${n2(a[0])} ${n2(a[1])}L${n2(b[0])} ${n2(b[1])}` }
  return ln(1) + ln(-1)
}
const BASE = [76.8, 73.7, 34, 14, 30], NECK = [101.2, 34.3, 17, 10, 35], RIM = [108.2, 21.7, 17, 10, 35]
const Ellipse = ({ e: [cx, cy, rx, ry, deg], tone, ...rest }) => (
  <ellipse className={s(tone)} {...line} fill="none" cx={cx} cy={cy} rx={rx} ry={ry} transform={`rotate(${deg} ${cx} ${cy})`} {...rest} />
)
const FlaskOverSheets = () => (
  <>
    <path className={`${F} ${s(4)}`} {...line} d={sheet(-6.6, 19)} />
    <path className={`${F} ${s(3)}`} {...line} d={sheet(-3.3, 9.5)} />
    <path className={`${F} ${s(2)}`} {...line} d={sheet(0, 0)} />
    <path className={s(3)} {...line} fill="none" strokeDasharray="2 2.5" d="M38.8 80.3L86.8 70.7M50.5 94.7L98.5 85M62.2 110.3L111.2 101" />
    <path className={s(1)} {...line} fill="none" strokeDasharray="2 2.5" d="M60 75.3L88 70" />
    <Ellipse e={NECK} tone={4} />
    <path className={s(1)} {...line} fill="none" d={cone(oval(...BASE), oval(...NECK)) + cone(oval(...RIM), oval(...NECK))} />
    <Ellipse e={BASE} tone={1} />
    <Ellipse e={RIM} tone={1} />
    <Ellipse e={[RIM[0], RIM[1], 13, 7, RIM[4]]} tone={1} />
  </>
)

// Inbox: an empty letter tray seen from the front, Linear's "No notification selected". Front on, not on the grid:
// the rim in the mid tone and the floor inside it in the darkest, both dipping at the front where a hand reaches in
const TRAY_RIM = 'M25 1.5H73Q83.5 1.5 85.2 11.6L94.8 63.5Q96.4 78.5 82 78.5H69Q63 78.5 60.7 82.6Q58.4 86.5 53.4 86.5H44.6Q39.6 86.5 37.3 82.6Q35 78.5 29 78.5H16Q1.6 78.5 3.2 63.5L12.8 11.6Q14.5 1.5 25 1.5Z'
const TRAY_FLOOR = 'M24.5 6.5H73.5Q78.2 6.5 79.2 11L89.2 64.5Q90.6 74.5 81.5 74.5H66.5Q61.5 74.5 59.4 78.4Q57.4 82 53 82H45Q40.6 82 38.6 78.4Q36.5 74.5 31.5 74.5H16.5Q7.4 74.5 8.8 64.5L18.8 11Q19.8 6.5 24.5 6.5Z'
const trayLine = { ...line, strokeWidth: 1.875 }
const Inbox = () => (
  <>
    <path className={`${F} ${s(2)}`} {...trayLine} d={TRAY_RIM} />
    <path className={s(1)} {...trayLine} fill="none" d={TRAY_FLOOR} />
    <path className={s(2)} {...trayLine} fill="none" d="M3 69.5L6.6 87Q9.2 98.5 21.5 98.5H76.5Q88.8 98.5 91.4 87L95 69.5" />
  </>
)

// Search: a magnifier held over a grid of cards; the card under the lens shows magnified
const ellipse = (r, u, v, z) => {
  const [x, y] = xy(u, v, z), rx = n2(r * Math.SQRT2), ry = n2(r * Math.SQRT1_2)
  return `M${n2(x - rx)} ${y}a${rx} ${ry} 0 1 0 ${n2(2 * rx)} 0a${rx} ${ry} 0 1 0 ${n2(-2 * rx)} 0Z`
}
const CARDS = [[-1, -1], [-1, 0], [0, -1], [1, 0], [0, 1], [1, 1]]
const Search = () => {
  const S = 28, R = 32, z = 18, h = 4, c = -2
  const rim = R * Math.SQRT1_2
  return (
    <>
      {CARDS.map(([a, b]) => <Slab key={a + ',' + b} u={a * S - 10} v={b * S - 10} w={20} d={20} r={4} h={3} top={3} side={3} />)}
      <Slab u={-16} v={-16} w={32} d={32} r={6} h={3} top={3} side={3} />
      <Slab u={c - 4} v={-c + R - 6} w={8} d={36} r={4} z={z - 2} h={h} top={1} side={1} />
      <path className={`${F} ${s(1)}`} {...line} fillRule="evenodd" d={ellipse(R, c, -c, z) + ellipse(R - 5, c, -c, z)} />
      <path className={`${F} ${s(1)}`} {...line} fillRule="evenodd" d={ellipse(R, c, -c, z + h) + ellipse(R - 5, c, -c, z + h)} />
      <path className={s(1)} {...line} fill="none" d={M(c + rim, -c - rim, z) + L(c + rim, -c - rim, z + h) + M(c - rim, -c + rim, z) + L(c - rim, -c + rim, z + h)} />
    </>
  )
}

// Legan Work: a pad with the agent spark lifting off it
const spark = (x, y, r) => {
  const c = r * 0.28
  return `M${x} ${y - r}C${x + c * 0.3} ${y - c} ${x + c} ${y - c * 0.3} ${x + r} ${y}C${x + c} ${y + c * 0.3} ${x + c * 0.3} ${y + c} ${x} ${y + r}`
    + `C${x - c * 0.3} ${y + c} ${x - c} ${y + c * 0.3} ${x - r} ${y}C${x - c} ${y - c * 0.3} ${x - c * 0.3} ${y - c} ${x} ${y - r}Z`
}
const Work = () => (
  <>
    <Slab w={44} d={44} r={6} h={5} />
    <path className={s(4)} {...line} fill="none" strokeDasharray="3 4" d={plate(10, 10, 24, 24, 4, 5)} />
    <ellipse className={k(4)} cx={0} cy={xy(22, 22, 5)[1]} rx={n2(5 * Math.SQRT2)} ry={n2(5 * Math.SQRT1_2)} />
    <path className={s(4)} {...line} strokeDasharray="0 4" d="M0 12V2" />
    <path className={`${F} ${s(1)}`} {...line} d={spark(0, -14, 14)} />
    <path className={`${F} ${s(3)}`} {...line} d={spark(24, -28, 6)} />
  </>
)

// Projects: a box with timeline bars on one face and planned columns on the other
const Projects = () => (
  <>
    <Face points={[[0, 36, 0], [36, 36, 0], [36, 36, 36], [0, 36, 36]]} tone={3} />
    <Face points={[[36, 0, 0], [36, 36, 0], [36, 36, 36], [36, 0, 36]]} tone={2} />
    <Slab w={36} d={36} z={36} top={1} />
    {[9, 18, 27].map(u => <Stroke key={u} from={[u, 36, 8]} to={[u, 36, 28]} tone={4} dash="3 4" />)}
    {[[4, 18, 27, 1], [12, 30, 18, 2], [8, 24, 9, 3]].map(([a, b, z, t]) => (
      <g key={z}>
        <Stroke from={[36, a, z]} to={[36, b, z]} tone={3} />
        <circle className={k(t)} cx={xy(36, b, z)[0]} cy={xy(36, b, z)[1]} r="1.75" />
      </g>
    ))}
  </>
)

// Documents: two pages standing on the grid, the front one with a folded corner
const Documents = () => (
  <>
    <Face points={[[12, 0, 6], [46, 0, 6], [46, 0, 54], [12, 0, 54]]} tone={3} />
    <Face points={[[0, 10, 0], [34, 10, 0], [34, 10, 40], [25, 10, 49], [0, 10, 49]]} />
    <Face points={[[25, 10, 49], [25, 10, 40], [34, 10, 40]]} />
    {[16, 24, 12, 22].map((l, i) => <Stroke key={i} from={[6, 10, 38 - i * 7]} to={[6 + l, 10, 38 - i * 7]} tone={3} />)}
    <Stroke from={[6, 10, 10]} to={[18, 10, 10]} tone={4} />
  </>
)

// Decks: a slide on an easel, with a chart and notes on its face
const Decks = () => (
  <>
    <Stroke from={[28, 0, 30]} to={[28, -14, 0]} tone={4} />
    <Face points={[[0, 0, 22], [56, 0, 22], [56, 0, 56], [0, 0, 56]]} tone={3} />
    <Face points={[[0, 4, 22], [56, 4, 22], [56, 4, 56], [0, 4, 56]]} />
    <Face points={[[56, 0, 22], [56, 4, 22], [56, 4, 56], [56, 0, 56]]} tone={3} />
    <Stroke from={[20, 4, 22]} to={[12, 10, 0]} tone={3} />
    <Stroke from={[36, 4, 22]} to={[44, 10, 0]} tone={3} />
    <Stroke from={[6, 4, 50]} to={[24, 4, 50]} tone={1} />
    {[10, 15, 20].map((h, i) => <path key={i} className={k(2)} d={M(7 + i * 6, 4, 28) + L(11 + i * 6, 4, 28) + L(11 + i * 6, 4, 28 + h) + L(7 + i * 6, 4, 28 + h) + 'Z'} />)}
    {[14, 10, 12].map((l, i) => <Stroke key={i} from={[32, 4, 44 - i * 6]} to={[32 + l, 4, 44 - i * 6]} tone={i ? 4 : 3} />)}
  </>
)

// name: viewBox (one unit per pixel, so the natural size is the viewBox size), drawing, accessible label
export const EMPTY_ILLUSTRATIONS = {
  issues: { viewBox: '-50 -16 100 58', label: 'Issue status discs', Draw: Issues },
  initiatives: { viewBox: '-53 -4 100 54', label: 'Initiative progress bars', Draw: Initiatives },
  views: { viewBox: '-39 -30 78 70', label: 'Stacked view sheets', Draw: Views },
  filter: { viewBox: '-76 -8 152 86', label: 'Filter bars over an empty plate', Draw: Filter },
  reviews: { viewBox: '0 0 130 131', label: 'A flask over dashed rings', Draw: Flask },
  reviewStack: { viewBox: '0 0 143 152', label: 'A flask over a stack of drafts', Draw: FlaskOverSheets },
  inbox: { viewBox: '0 0 98 100', label: 'Empty inbox tray', Draw: Inbox },
  search: { viewBox: '-90 -85 180 120', label: 'A magnifier over cards', Draw: Search },
  work: { viewBox: '-42 -35 84 79', label: 'Agent spark over a pad', Draw: Work },
  projects: { viewBox: '-37 -37 74 74', label: 'Project box', Draw: Projects },
  documents: { viewBox: '-11 -49 58 72', label: 'Document pages', Draw: Documents },
  decks: { viewBox: '-5 -57 62 85', label: 'A slide on an easel', Draw: Decks },
}
for (const art of Object.values(EMPTY_ILLUSTRATIONS)) [, , art.w, art.h] = art.viewBox.split(' ').map(Number)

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
