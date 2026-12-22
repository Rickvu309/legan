import { PagerLinks } from '../../src/design-system'

export default function QuickstartPager() {
  return (
    <PagerLinks previous={{ title: 'Introduction', href: '#/' }}
      next={{ title: 'Connect your computer', href: '#/get-started/connect-your-computer' }} />
  )
}
