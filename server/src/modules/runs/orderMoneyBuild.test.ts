import { test } from 'node:test'
import { tableOf } from './testing/orderMoney.ts'

for (const [name, check] of tableOf('a build', 'the answer to a build')) test(name, check)
