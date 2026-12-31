import { test } from 'node:test'
import { laterBuild } from './testing/laterBuilds.ts'

test(...laterBuild('pressed alone'))
test(...laterBuild('waiting in line'))
