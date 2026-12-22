export type DeckFile = { readonly format: 'airdesign-1'; readonly fold: unknown }

export type DeckLook = {
  readonly font: string
  readonly screenFont: string
  readonly colors: Readonly<Record<string, string>>
  readonly boldStyles: readonly string[]
}

export type DeckEngineOptions = { readonly look: DeckLook }

export type DeckOutline = { readonly id: string; readonly title: string; readonly texts: readonly string[]; readonly notes: string }[]

export type PaintedDeck = {
  readonly width: number
  readonly height: number
  readonly slides: readonly { readonly id: string; readonly title: string; readonly notes: string; readonly html: string }[]
}

export type DeckSession = { fetch(request: Request): Promise<Response> }

export type DeckEngine = {
  start(name?: string): DeckFile
  check(value: unknown): DeckFile | null
  outline(deck: DeckFile): DeckOutline
  drawnCharts(deck: DeckFile): Promise<readonly { readonly slide: number; readonly kind: 'column' | 'bar' | 'line' }[]>
  session(options: { readonly id: string; readonly deck: DeckFile; readonly onChange: (deck: DeckFile) => Promise<void> }): DeckSession
  paint(deck: DeckFile): Promise<PaintedDeck>
  pptx(deck: DeckFile): Promise<Uint8Array>
  pdf(deck: DeckFile): Promise<Uint8Array>
}

export function createDeckEngine(options: DeckEngineOptions): DeckEngine
