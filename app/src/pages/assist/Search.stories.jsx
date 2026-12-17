import { page, pageParameters } from '../StoryPage.jsx'

export default {
  title: 'Pages/Search',
  id: 'pages',
  tags: ['!autodocs'],
  parameters: pageParameters,
}

export const Search = page('/search')
export const SearchResults = { ...page('/search?q=launch'), name: 'Search results' }
export const SearchReviews = { ...page('/search?q=launch&type=reviews'), name: 'Search reviews' }
export const SearchEmpty = { ...page('/search', { fresh: true }), name: 'Search empty' }
