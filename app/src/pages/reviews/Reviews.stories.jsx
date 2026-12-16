import { page, pageParameters } from '../StoryPage.jsx'

export default {
  title: 'Pages/Reviews',
  id: 'pages',
  tags: ['!autodocs'],
  parameters: pageParameters,
}

export const Reviews = { ...page('/reviews'), name: 'Review queue' }
export const ReviewsCreated = { ...page('/reviews/created'), name: 'Created reviews' }
export const ReviewDetail = { ...page('/review/MKT-1'), name: 'Review detail' }
export const Recipients = page('/review/MKT-1?view=recipients')
export const ChooseRecipient = { ...page('/review/FIN-32'), name: 'Choose recipient' }
