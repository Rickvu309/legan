import '../styles/index.css'
import { setupPage } from '../page/client.ts'
import { setupMdx } from '../mdx/client.ts'
import { setupSearch } from '../search/client.ts'
import { setupActions } from '../actions/client.ts'

setupPage()
setupMdx()
setupSearch()
setupActions()
