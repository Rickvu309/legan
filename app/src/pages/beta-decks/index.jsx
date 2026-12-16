import './icons.js'
import './decks.css'
import { DeckEditor } from './DeckEditor.jsx'
import { DecksIndex } from './DecksIndex.jsx'
import { NewDeck } from './NewDeck.jsx'
import feature from './feature.json'

export const routes = [
  { path: feature.to, area: 'home', layout: 'home', Component: DecksIndex },
  { path: '/beta/deck/new', area: 'home', layout: 'home', Component: NewDeck },
  { path: '/beta/deck/:id', area: 'home', layout: 'home', Component: DeckEditor },
]
