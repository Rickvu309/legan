import './icons.js'
import './reviews.css'
import { ReviewsHome, ReviewPage } from './Page.jsx'

export const routes = [
  { path: '/reviews', area: 'reviews', layout: 'rail', Component: ReviewsHome },
  { path: '/review/:id', area: 'reviews', layout: 'rail', Component: ReviewPage },
]
