import { buildInstall } from './build-v1.mjs'
export { buildInstall, runnerFiles, shipped } from './build-v1.mjs'

if (import.meta.main) {
  const out = process.argv[2]
  if (!out) {
    console.error('Usage: node runner/install/build.mjs <out-dir> [version]')
    process.exit(64)
  }
  const { version } = buildInstall(out, { version: process.argv[3] })
  console.log(`Built the installer and runner ${version} into ${out}`)
}
