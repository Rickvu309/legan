import { testApp } from './index.ts'

const folder = process.argv[2]
if (!folder) throw new Error('Pass the migrations folder.')
try {
  await testApp([{ name: 'broken', migrations: new URL(folder), start: () => ({}) }])
  process.stdout.write('started')
} catch {
  process.stdout.write('refused')
}
