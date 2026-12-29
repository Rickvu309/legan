export type DeckFile = { readonly format: 'airdesign-1'; readonly fold: unknown }

export type DeckLook = {
  readonly font: string
  readonly screenFont: string
  readonly colors: Readonly<Record<string, string>>
  readonly boldStyles: readonly string[]
}

export type DeckEngineOptions = { readonly look: DeckLook }

export type DeckOutline = { readonly id: string; readonly title: string; readonly texts: readonly string[]; readonly notes: string }[]

export type SlideText = { readonly node: string; readonly text: string; readonly title?: boolean; readonly over?: boolean }

export type ChartSeries = readonly { readonly name: string; readonly values: readonly (number | null)[] }[]

export type SlideChart = { readonly node: string; readonly kind: 'column' | 'bar' | 'line'; readonly categories: readonly string[]; readonly series: ChartSeries }

export type SlideEdit =
  | { readonly kind: 'text'; readonly node: string; readonly was: string; readonly text: string }
  | { readonly kind: 'chart'; readonly node: string; readonly categories: readonly string[]; readonly was: ChartSeries; readonly series: ChartSeries }

export type EditOutcome = { readonly status: 'saved'; readonly deck: DeckFile } | { readonly status: 'changed' } | { readonly status: 'refused'; readonly why: string }

export type PaintedDeck = {
  readonly width: number
  readonly height: number
  readonly slides: readonly { readonly id: string; readonly title: string; readonly notes: string; readonly html: string; readonly texts: readonly SlideText[]; readonly charts: readonly SlideChart[] }[]
}

export type DeckSession = { fetch(request: Request): Promise<Response> }

export type SourceSlide = {
  readonly id: string
  readonly layout: 'title' | 'action' | 'section' | 'chart' | 'table' | 'twoColumn'
  readonly title: string
  readonly body: string
  readonly source: string
  readonly notes: string
  readonly columns?: readonly { readonly heading: string; readonly text: string }[] | undefined
  readonly chart?: {
    readonly label: string
    readonly unit: string
    readonly series: readonly { readonly label: string; readonly value: number }[]
  } | undefined
  readonly table?: {
    readonly columns: readonly string[]
    readonly rows: readonly (readonly string[])[]
  } | undefined
}

export type DeckEngine = {
  start(name?: string): DeckFile
  fromSlides(input: { readonly name: string; readonly slides: readonly SourceSlide[] }): Promise<DeckFile | null>
  check(value: unknown): DeckFile | null
  outline(deck: DeckFile): DeckOutline
  drawnCharts(deck: DeckFile): Promise<readonly { readonly slide: number; readonly kind: 'column' | 'bar' | 'line' }[]>
  session(options: { readonly id: string; readonly deck: DeckFile; readonly onChange: (deck: DeckFile) => Promise<void> }): DeckSession
  edit(deck: DeckFile, edit: SlideEdit): Promise<EditOutcome>
  paint(deck: DeckFile): Promise<PaintedDeck>
  pptx(deck: DeckFile): Promise<Uint8Array>
  pdf(deck: DeckFile): Promise<Uint8Array>
}

export function createDeckEngine(options: DeckEngineOptions): DeckEngine
