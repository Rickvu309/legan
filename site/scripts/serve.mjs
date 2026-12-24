import { join } from 'node:path'
import { headersFile, readConfig, serveLikeCloudflare } from '../../docs-site/scripts/routing.mjs'
import { APP_HEADER_RULES, EVERY_FILE, FREE_FILES } from '../worker/headers.js'

const rules = readConfig(join(import.meta.dirname, '..')).assets.run_worker_first
const headers = headersFile([EVERY_FILE, ...APP_HEADER_RULES])

export const serveSite = (worker, assets) => serveLikeCloudflare({ rules, free: FREE_FILES, headers, assets, worker })
