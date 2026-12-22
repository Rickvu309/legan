type Rule = {
  area: string
  sites: string[]
  adjusts: string[]
  guides: string[]
  paths: { data: string; fill: boolean; stroke: boolean; width?: number; height?: number }[]
}

const SIDES = ['hc t', 'l vc', 'hc b', 'r vc']

const solid = (data: string, more: Partial<Rule> = {}): Rule => ({ area: 'l t r b', sites: SIDES, adjusts: [], guides: [], paths: [{ data, fill: true, stroke: true }], ...more })

const diamond = solid('M hc t L r vc L hc b L l vc Z', { area: 'x1 y1 x2 y2', guides: ['x1 */ w 1 4', 'x2 */ w 3 4', 'y1 */ h 1 4', 'y2 */ h 3 4'] })

const POINT = ['a pin 0 adj 100000', 'd */ ss a 100000', 'x +- r 0 d']

const ARROW = { adjusts: ['shaft val 50000', 'head val 50000'] }
const across = ['s */ h shaft 200000', 'y1 +- vc 0 s', 'y2 +- vc s 0', 'd */ ss head 100000', 'x1 +- r 0 d', 'x2 +- l d 0', 'e */ y1 d hd2', 'right +- x1 e 0', 'left +- x2 0 e']
const along = ['s */ w shaft 200000', 'x1 +- hc 0 s', 'x2 +- hc s 0', 'd */ ss head 100000', 'y1 +- b 0 d', 'y2 +- t d 0', 'e */ x1 d wd2', 'low +- y1 e 0', 'high +- y2 0 e']

const STAR = 1000

function starPath(points: number): string {
  const inner = Math.cos((2 * Math.PI) / points) / Math.cos(Math.PI / points)
  const spots = Array.from({ length: points * 2 }, (_, i) => {
    const angle = (Math.PI * i) / points - Math.PI / 2
    const reach = i % 2 === 0 ? 1 : inner
    return { x: Math.cos(angle) * reach, y: Math.sin(angle) * reach }
  })
  const [left, right] = [Math.min(...spots.map(s => s.x)), Math.max(...spots.map(s => s.x))]
  const [top, bottom] = [Math.min(...spots.map(s => s.y)), Math.max(...spots.map(s => s.y))]
  const drawn = spots.map(({ x, y }) => `${Math.round(((x - left) / (right - left)) * STAR)} ${Math.round(((y - top) / (bottom - top)) * STAR)}`)
  return `M ${drawn.join(' L ')} Z`
}

export const shapes: Readonly<Record<string, Rule>> = {
  triangle: solid('M l b L top t L r b Z', { area: 'x1 vc x2 b', adjusts: ['adj val 50000'], guides: ['top */ w adj 100000', 'x1 */ top 1 2', 'x2 +/ top r 2'] }),
  diamond,
  flowChartDecision: diamond,
  homePlate: solid('M l t L x t L r vc L x b L l b Z', { area: 'l t middle b', adjusts: ['adj val 50000'], guides: [...POINT, 'middle +/ x r 2'] }),
  chevron: solid('M l t L x t L r vc L x b L l b L d vc Z', { area: 'd t x b', adjusts: ['adj val 50000'], guides: POINT }),
  roundRect: solid('M l c A c c cd2 cd4 L x t A c c 3cd4 cd4 L r y A c c 0 cd4 L c b A c c cd4 cd4 Z', {
    area: 'in in ix iy',
    adjusts: ['adj val 16667'],
    guides: ['a pin 0 adj 50000', 'c */ ss a 100000', 'x +- r 0 c', 'y +- b 0 c', `in */ c ${Math.round((1 - Math.SQRT1_2) * 100_000)} 100000`, 'ix +- r 0 in', 'iy +- b 0 in'],
  }),
  frame: solid('M l t L r t L r b L l b Z M d d L d y L x y L x d Z', { area: 'd d x y', adjusts: ['adj1 val 12500'], guides: ['a pin 0 adj1 50000', 'd */ ss a 100000', 'x +- r 0 d', 'y +- b 0 d'] }),
  pieWedge: solid('M l b A w h cd2 cd4 L r b Z', { area: 'x y r b', guides: [`x */ w ${Math.round((1 - Math.SQRT1_2) * 100_000)} 100000`, `y */ h ${Math.round((1 - Math.SQRT1_2) * 100_000)} 100000`] }),
  star5: solid(starPath(5), { paths: [{ data: starPath(5), fill: true, stroke: true, width: STAR, height: STAR }] }),
  rightArrow: solid('M l y1 L x1 y1 L x1 t L r vc L x1 b L x1 y2 L l y2 Z', { ...ARROW, area: 'l y1 right y2', guides: across }),
  leftArrow: solid('M r y1 L x2 y1 L x2 t L l vc L x2 b L x2 y2 L r y2 Z', { ...ARROW, area: 'left y1 r y2', guides: across }),
  downArrow: solid('M x1 t L x1 y1 L l y1 L hc b L r y1 L x2 y1 L x2 t Z', { ...ARROW, area: 'x1 t x2 low', guides: along }),
  upArrow: solid('M x1 b L x1 y2 L l y2 L hc t L r y2 L x2 y2 L x2 b Z', { ...ARROW, area: 'x1 high x2 b', guides: along }),
}
