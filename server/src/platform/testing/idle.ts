import { testPlatform } from './index.ts'

const platform = await testPlatform()
await platform.db.query('select pg_sleep(600)')
