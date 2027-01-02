import type { AgentSignature, WebAnswer } from './work.ts'
export type DocumentKind = 'document' | 'deck'

export type BlockBase = { id: string; by?: string }
export type InlineText = { text: string; html?: string }

export type ParagraphBlock = BlockBase & InlineText & { type: 'p' }
export type HeadingBlock = BlockBase & InlineText & { type: 'h'; level?: 1 | 2 | 3 }
export type BulletBlock = BlockBase & InlineText & { type: 'li' }
export type NumberedBlock = BlockBase & InlineText & { type: 'ol'; start?: number }
export type CheckBlock = BlockBase & InlineText & { type: 'check'; done: boolean }
export type QuoteBlock = BlockBase & InlineText & { type: 'quote' }
export type CalloutBlock = BlockBase & InlineText & { type: 'callout' }
export type CodeBlock = BlockBase & { type: 'code'; text: string }
export type TableBlock = BlockBase & { type: 'table'; chartKind?: ChartKind; rows: string[][]; cellHtml?: (string | null)[][]; text?: '' }
export type ChartKind = 'column' | 'bar' | 'line'
export type MaxPictureBytes = 10_000_000

export type PictureBlock = BlockBase & { type: 'picture'; file: string; alt: string; width: number; height: number }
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
  | PictureBlock
  | IssueLinkBlock
  | DocLinkBlock

export type BlockType = Block['type']

export type SlideLayout = 'title' | 'action' | 'chart' | 'twoColumn' | 'table' | 'section'

export type ChartPoint = { label: string; value: number }
export type SlideChart = { label: string; unit: string; series: ChartPoint[] }
export type SlideColumn = { heading: string; text: string }
export type SlideTable = { columns: string[]; rows: string[][] }

export type DeckDesign = { format: 'airdesign-1'; fold: unknown }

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


export type SlideText = { node: string; text: string; title?: boolean; over?: boolean }

export type PaintedChart = { node: string; kind: ChartKind; categories: string[]; series: { name: string; values: (number | null)[] }[] }

export type PaintedSlide = { id: string; title: string; notes: string; html: string; ready?: boolean; texts?: SlideText[]; charts?: PaintedChart[] }

export type SlideEdit =
  | { kind: 'text'; node: string; was: string; text: string }
  | { kind: 'chart'; node: string; categories: string[]; was: PaintedChart['series']; series: PaintedChart['series'] }

export type SlideEditResult = { status: 'saved' | 'changed'; deck: PaintedDeck }

export type PaintedDeck = { rev: number; waiting?: boolean; width: 1920; height: 1080; slides: PaintedSlide[] }

export type DocAccessRole = 'Owner' | 'Can edit' | 'Can view'

export type DocAccess = {
  person?: string | null
  email?: string
  role: DocAccessRole
}

export type DocRevision = {
  n: number
  who: string
  agent?: AgentSignature
  date: string
  time?: string
  title?: string
  body: Block[]
  kept?: boolean
  reason?: DocumentVersionReason
  restoredFrom?: number
  applied?: boolean
}

export type DeckVersion = {
  n: number
  at: string
  by: string
  note: string
  title?: string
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
  design?: DeckDesign
  autoTitle?: boolean
  pinned?: boolean
  draft?: boolean
  sample?: true
  outside?: boolean
  agentWords?: string
  web?: WebAnswer | null
  visibility?: string
  team?: string | null
  project?: string | null
  issue?: string | null
  copiedFor?: string[]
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
  movedAt?: number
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

export type VersionCheck = { says: string; where: string; source: string; quote: string }

export type VersionChecks = { ran: false; entries?: VersionCheck[] } | { ran: true; entries: VersionCheck[] }

export type ProposalDecision = { kind: 'accepted'; issue: string } | { kind: 'declined' }

export type ProposedIssue = { id: string; title: string; description: string; owner: string; date: string; decision: ProposalDecision | null }

export type DocumentVersion = {
  id: string
  document: string
  n: number
  kind: DocumentKind
  reason: DocumentVersionReason
  by: string | null
  agent?: AgentSignature
  run: string | null
  restoredFrom: number | null
  rev: number | null
  applied: boolean
  kept?: boolean
  why?: string | null
  unchecked?: boolean
  checks?: VersionChecks | null
  proposals?: ProposedIssue[] | null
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

export type PageNumbering = { place: 'header' | 'footer'; firstPage: boolean }

export type HouseLook = {
  paper: 'A4'
  width: 210
  height: 297
  margins: { top: 25; bottom: 25; left: 25; right: 25; header: 12.7; footer: 12.7 }
  font: 'Calibri'
  headingColors: ['0E4A2E', '0E4A2E', '173117']
  colors: { body: '2F2F31'; title: '173117'; caption: '5C5C5E'; rule: 'CCD3CE'; tableHead: { fill: 'EEF2EA'; text: '173117' }; link: '0E4A2E'; accent: '0E4A2E'; panel: 'F7F7F4' }
  size: 11
  line: 1.2
  after: 6
  title: 26
  headings: [18, 14, 12]
  pageNumber: { place: 'footer'; firstPage: true; size: 9; color: '5C5C5E' }
}

type A4 = { paper: 'A4'; width: 210; height: 297 }

export type TemplateFormats = {
  'cong-van': A4 & { margins: { top: 20; bottom: 20; left: 30; right: 15 }; font: 'Times New Roman'; size: 14; line: 1.15; indent: 10; after: 6; align: 'justify' }
  'legal-memo': A4 & { margins: { top: 25; bottom: 25; left: 30; right: 20 }; font: 'Times New Roman'; size: 13; line: 1.3; indent: 0; after: 6; align: 'justify' }
  'consulting-memo': A4 & { margins: { top: 20; bottom: 20; left: 20; right: 20 }; font: 'Arial'; size: 11; line: 1.15; indent: 0; after: 6; align: 'left' }
  blank: A4 & { margins: { top: 25; bottom: 25; left: 25; right: 25 }; font: 'Arial'; size: 11; line: 1.15; indent: 0; after: 6; align: 'left' }
}

export type LayoutNumbering = {
  'cong-van': { place: 'header'; firstPage: false }
  'legal-memo': { place: 'footer'; firstPage: true }
  'consulting-memo': { place: 'footer'; firstPage: true }
  plain: { place: 'footer'; firstPage: true }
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
  startHidden?: boolean
}

export type DocumentSurfaceView = 'reading' | 'layout'

export type DocumentViewChoice = {
  document?: DocumentSurfaceView
  deck?: DocumentSurfaceView
}
