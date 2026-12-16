import { page, pageParameters } from '../StoryPage.jsx'

export default {
  title: 'Pages/Views',
  id: 'pages',
  tags: ['!autodocs'],
  parameters: pageParameters,
}

export const Views = { ...page('/views'), name: 'All views' }
export const SavedView = { ...page('/view/due-this-week'), name: 'Saved view' }
export const ViewsEmpty = { ...page('/views', { fresh: true }), name: 'No views' }
