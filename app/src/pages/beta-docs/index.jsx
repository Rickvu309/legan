import { DocEditor } from './DocEditor.jsx'
import { DocsIndex } from './DocsIndex.jsx'
import feature from './feature.json'
import { NewDoc } from './NewDoc.jsx'
import './betaDocs.css'

// Beta document editor: library, new document and the editor with Legan, versions and Word export.
export const routes = [
  { path: feature.to, area: 'home', layout: 'home', Component: DocsIndex },
  { path: '/beta/doc/new', area: 'home', layout: 'home', Component: NewDoc },
  { path: '/beta/doc/:id', area: 'home', layout: 'home', Component: DocEditor },
]
