export type DocumentKind = 'document' | 'deck'

export type BlockBase = { id: string; by?: string }
export type InlineText = { text: string; html?: string }

export type ParagraphBlock = BlockBase & InlineText & { type: 'p' }
export type HeadingBlock = BlockBase & InlineText & { type: 'h'; level?: 1 | 2 | 3 }
export type BulletBlock = BlockBase & InlineText & { type: 'li' }
export type NumberedBlock = BlockBase & InlineText & { type: 'ol' }
export type CheckBlock = BlockBase & InlineText & { type: 'check'; done: boolean }
export type QuoteBlock = BlockBase & InlineText & { type: 'quote' }
export type CalloutBlock = BlockBase & InlineText & { type: 'callout' }
export type CodeBlock = BlockBase & { type: 'code'; text: string }
export type TableBlock = BlockBase & { type: 'table'; rows: string[][]; text?: '' }
export type IssueLinkBlock = BlockBase & { type: 'issue'; ref: string }
export type DocLinkBlock = BlockBase & { type: 'doc'; ref: string }

export type Block =
  | ParagraphBlock
  | HeadingBlock
  | BulletBlock
  | NumberedBlock
  | CheckBlock
  | QuoteBlock
  | CalloutBlock
  | CodeBlock
  | TableBlock
  | IssueLinkBlock
  | DocLinkBlock

export type BlockType = Block['type']

export type SlideLayout = 'title' | 'action' | 'chart' | 'twoColumn' | 'table' | 'section'

export type ChartPoint = { label: string; value: number }
export type SlideChart = { label: string; unit: string; series: ChartPoint[] }
export type SlideColumn = { heading: string; text: string }
export type SlideTable = { columns: string[]; rows: string[][] }

export type Slide = {
  id: string
  layout: SlideLayout
  title: string
  body: string
  notes: string
  source: string
  chart?: SlideChart
  columns?: SlideColumn[]
  table?: SlideTable
}

export type DocAccessRole = 'Owner' | 'Can edit' | 'Can view'

export type DocAccess = {
  person?: string | null
  email?: string
  role: DocAccessRole
}

export type DocRevision = {
  n: number
  who: string
  date: string
  time?: string
  body: Block[]
  kept?: boolean
  reason?: 'restore'
  restoredFrom?: number
  applied?: boolean
}

export type DeckVersion = {
  n: number
  at: string
  by: string
  note: string
  slides: Slide[]
  kept?: boolean
  applied?: boolean
}

export type DocUsedBy = { title: string; revision: number; note: string }

export type DocReminder = 'Later today' | 'Tomorrow' | 'Next week'

export type Doc = {
  id: string
  title: string
  owner: string | null
  kind?: 'deck'
  body?: Block[]
  slides?: Slide[]
  autoTitle?: boolean
  pinned?: boolean
  draft?: boolean
  visibility?: string
  team?: string | null
  project?: string | null
  issue?: string | null
  parent?: string
  access?: DocAccess[]
  template?: string
  fields?: Record<string, string>
  guidelines?: string[]
  createdBy?: string
  createdAt?: string
  creator?: string
  updatedAt?: string
  updatedBy?: string
  updated?: string
  group?: string
  touched?: number
  saved?: string
  editor?: string
  viewed?: number
  restoredAt?: number
  revision?: number
  revisions?: DocRevision[]
  versions?: DeckVersion[]
  starred?: boolean
  unsubscribed?: boolean
  unlisted?: boolean
  pinnedToTeam?: string | null
  reminder?: DocReminder | null
  props?: [string, string][]
  usedBy?: DocUsedBy
  historyShow?: string[]
}

export type DocumentVersionReason = 'saved' | 'conflict' | 'agent' | 'agent_not_applied' | 'restore'

export type DocumentVersion = {
  id: string
  document: string
  n: number
  kind: DocumentKind
  reason: DocumentVersionReason
  by: string | null
  run: string | null
  restoredFrom: number | null
  rev: number | null
  applied: boolean
  kept: boolean
  why?: string | null
  title: string
  bytes: number
  at: string
}

export type PageMargins = { top: number; bottom: number; left: number; right: number }

export type PageFormat = {
  paper: string
  width: number
  height: number
  margins: PageMargins
  font: string
  size: number
  line: number
  indent: number
  after: number
  align: 'left' | 'justify'
}

export type TemplateField = {
  id: string
  label: string
  placeholder?: string
  required?: boolean
  multiline?: boolean
}

export type DocumentTemplate = {
  id: string
  name: string
  summary: string
  standard: string
  format: PageFormat
  fields: TemplateField[]
  guidelines: string[]
  blocks?: Block[]
  layout?: string
}

export type DocumentGuideline = {
  id: string
  name: string
  text: string
}

export type DeckTemplateSlide = {
  layout: SlideLayout
  title: string
  body?: string
  notes?: string
  source?: string
  chart?: SlideChart
  columns?: SlideColumn[]
  table?: SlideTable
}

export type DeckTemplate = {
  id: string
  name: string
  description: string
  slides: DeckTemplateSlide[]
}

export type LibraryKind = 'mail' | 'template'

export type LibraryItem = {
  id: string
  doc: string
  group: string
  kind?: LibraryKind
}

export type DeletedDocument = {
  id: string
  doc: Doc
  user: string
  workspace: string
  personal: boolean
  time: number
  children: string[]
  projects: string[]
  pin: number
  library: LibraryItem[]
}

export type DocumentSortDirection = 'asc' | 'desc'

export type DocumentSort = { key: string; dir: DocumentSortDirection }

export type DocumentFilter = { id: string; values: string[]; exclude?: boolean }

export type HomeDocumentView = {
  sort?: DocumentSort
  group?: string
  hidden?: string[]
  closed?: string[]
  filters?: DocumentFilter[]
  viewed?: boolean
  parents?: boolean
  recentHidden?: boolean
}

export type DocumentSurfaceView = 'reading' | 'layout'

export type DocumentViewChoice = {
  document?: DocumentSurfaceView
  deck?: DocumentSurfaceView
}
