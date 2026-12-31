import './made-up-homes.mjs'
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import test from 'node:test'
import { AGENTS } from '../agents.mjs'
import { ownPlugins } from '../own-setup.mjs'
import { claudeTools } from '../tools.mjs'

const GIVEN = { allow: ['mcp__legan__find_chats'], url: 'https://legan.example/api/runs/tools', key: 'runs_only-this-run' }
const plugin = name => JSON.stringify({ name })

function folder(files) {
  const root = mkdtempSync(join(tmpdir(), 'own-setup-'))
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(root, path)), { recursive: true })
    writeFileSync(join(root, path), text)
  }
  return { CLAUDE_CONFIG_DIR: root }
}

test('the plugins of a person are named from their settings, their skills and their account', () => {
  assert.deepEqual(ownPlugins(folder({})), [])
  assert.deepEqual(ownPlugins(folder({
    'settings.json': '\uFEFF{"enabledPlugins":{"fonts@shop":true,"charts@shop":false}}',
    'skills/plain/SKILL.md': 'x',
    'skills/one/.claude-plugin/plugin.json': plugin('notes'),
    'plugins/synced/mail/.claude-plugin/plugin.json': plugin('mail'),
    'plugins/synced/team/calendar/1.0.0/.claude-plugin/plugin.json': plugin('calendar'),
  })).sort(), ['calendar@synced', 'charts@shop', 'fonts@shop', 'mail@synced', 'notes@skills-dir'])
})

test('settings that can’t be read give no list, and then no tools', () => {
  for (const settings of ['{ "enabledPlugins": ', '[]', '{"enabledPlugins":["fonts@shop"]}']) {
    const env = folder({ 'settings.json': settings })
    assert.equal(ownPlugins(env), null, settings)
    assert.deepEqual(claudeTools(GIVEN, { env }), { off: 'setup_unknown' })
  }
  assert.equal(ownPlugins(folder({ 'settings.json/x': '' })), null)
})

test('with tools a chat has the plain output style, no memory and no plugin of the person', () => {
  const env = { ...folder({ 'settings.json': '{"outputStyle":"short","enabledPlugins":{"fonts@shop":true}}' }), CLAUDE_CODE_PLUGIN_DIRS: '/plugins/mine' }
  const tools = claudeTools(GIVEN, { env })
  const settings = given => { const args = AGENTS.claude.args({ web: true, tools: given }); return JSON.parse(args[args.indexOf('--settings') + 1]) }
  const { outputStyle, enabledPlugins } = settings(tools)
  assert.deepEqual([outputStyle, enabledPlugins], ['default', { 'fonts@shop': false }])
  assert.deepEqual([tools.env.CLAUDE_CODE_DISABLE_AUTO_MEMORY, tools.env.CLAUDE_CODE_PLUGIN_DIRS], ['1', ''])
  assert.deepEqual(Object.keys(settings(undefined)), ['permissions'])
})
