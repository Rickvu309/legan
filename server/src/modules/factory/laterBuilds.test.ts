import { test } from 'node:test'
import { laterBuild } from './testing/laterBuilds.ts'

test(...laterBuild('started at once from the work order'))
test(...laterBuild('pressed with a work order that was never built'))
