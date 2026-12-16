import { useEffect } from 'react'
import { useStore } from '../../lib/store.js'
import { useRoute } from '../../lib/router.js'
import { setAs } from './model.js'
import './icons.js'
import './reviews.css'
import { ReviewsHome, ReviewPage } from './Page.jsx'

// "Review as" previews another person's queue only inside Reviews.
export function Host() {
  const { path } = useRoute()
  const me = useStore(s => s.session.me)
  const as = useStore(s => s.reviewsAs)
  useEffect(() => {
    if (as !== me && !path.startsWith('/review')) setAs(me)
  }, [path, me, as])
  return null
}

export const routes = [
  { path: '/reviews', area: 'reviews', layout: 'rail', Component: ReviewsHome },
  { path: '/reviews/created', area: 'reviews', layout: 'rail', Component: ReviewsHome },
  { path: '/review/:id', area: 'reviews', layout: 'rail', Component: ReviewPage },
]
