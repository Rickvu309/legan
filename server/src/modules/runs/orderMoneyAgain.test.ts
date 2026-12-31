import { test } from 'node:test'
import { tableOf } from './testing/orderMoney.ts'

for (const [name, check] of tableOf('a chat that is handed out again', 'a build that is handed out again')) test(name, check)
