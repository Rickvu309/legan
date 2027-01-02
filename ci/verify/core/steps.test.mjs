import test from 'node:test'
import assert from 'node:assert/strict'
import { join } from 'node:path'
import { addressesOf, nameOf, readList } from '../../products.mjs'
import { forAgent, GRAMMAR, journeyNames, journeysDir, nearest, parseStep, parseSteps, readSteps, stackNeeds, StepError, stepsFile } from './steps.mjs'

const AT = ['site', ...readList(join(import.meta.dirname, '../../..')).products.flatMap(addressesOf).map(nameOf)].join('|')

const EXAMPLES = {
  'sign-in [email]': ['sign-in', { verb: 'sign-in', email: null }],
  'sign-in builder': ['sign-in builder', { verb: 'sign-in', email: null, list: 'builder' }],
  'sign-in bot': ['sign-in bot', { verb: 'sign-in', email: null, list: 'bot' }],
  'open <path>': ['open /login', { verb: 'open', path: '/login' }],
  'go <route>': ['go /work', { verb: 'go', route: '/work' }],
  reload: ['reload', { verb: 'reload' }],
  'tab <name>': ['tab B', { verb: 'tab', name: 'B' }],
  'tab <name> in another browser': ['tab B in another browser', { verb: 'tab', name: 'B', another: true }],
  'close-tab <name>': ['close-tab A', { verb: 'close-tab', name: 'A' }],
  'session-expires': ['session-expires', { verb: 'session-expires' }],
  'kept-page held|answers': ['kept-page held', { verb: 'kept-page', held: true }],
  'see-later <text>': ['see-later Can be used', { verb: 'see-later', text: 'Can be used' }],
  'see-after <earlier> = <words>': ['see-after Why did it stop? = stopped', { verb: 'see-after', earlier: 'Why did it stop?', text: 'stopped' }],
  'see-within <seconds> <text>': ['see-within 15 Oat milk', { verb: 'see-within', seconds: 15, text: 'Oat milk' }],
  'see-once <text>': ['see-once Oat milk', { verb: 'see-once', text: 'Oat milk' }],
  'still-open': ['still-open', { verb: 'still-open' }],
  [`address ${AT}`]: ['address task', { verb: 'address', at: 'task' }],
  'move on|split|off': ['move split', { verb: 'move', to: 'split' }],
  'move open|ready|hide <product>': ['move open factory', { verb: 'move', app: 'factory', state: 'open' }],
  'move next on|back|off': ['move next on', { verb: 'move', next: 'on' }],
  'sign-in-here [email]': ['sign-in-here', { verb: 'sign-in-here', email: null }],
  [`asks-first ${AT}`]: ['asks-first router', { verb: 'asks-first', at: 'router' }],
  [`unsent ${AT} has [no] <words>`]: ['unsent site has no Oat milk', { verb: 'unsent', at: 'site', absent: true, words: 'Oat milk' }],
  [`workspace-copy ${AT} has [no] <words>`]: ['workspace-copy task has Oat milk', { verb: 'workspace-copy', at: 'task', absent: false, words: 'Oat milk' }],
  'signed-in': ['signed-in', { verb: 'signed-in' }],
  'may-build': ['may-build', { verb: 'may-build' }],
  'mail-later [email]': ['mail-later', { verb: 'mail-later', email: null }],
  [`signed-out ${AT}`]: ['signed-out site', { verb: 'signed-out', at: 'site' }],
  [`asks-for-sign-in ${AT}`]: ['asks-for-sign-in factory', { verb: 'asks-for-sign-in', at: 'factory' }],
  'copy-link': ['copy-link', { verb: 'copy-link' }],
  [`mail-link <subject> at ${AT}`]: ['mail-link Tea at noon at task', { verb: 'mail-link', words: 'Tea at noon', at: 'task' }],
  [`telegram-link <words> at ${AT}`]: ['telegram-link Wrote report.md at site', { verb: 'telegram-link', words: 'Wrote report.md', at: 'site' }],
  'same-computer': ['same-computer', { verb: 'same-computer' }],
  'agent-finish': ['agent-finish', { verb: 'agent-finish' }],
  'agent-reads': ['agent-reads', { verb: 'agent-reads' }],
  'delete-chat': ['delete-chat', { verb: 'delete-chat' }],
  'clock +<n>m|h|d': ['clock +2d', { verb: 'clock', ms: 172_800_000 }],
  'click <role> <name>': ['click button More destinations', { verb: 'click', role: 'button', name: 'More destinations' }],
  'fill <role> <name> = <text>': ['fill textbox Workspace name = Verify Coffee', { verb: 'fill', role: 'textbox', name: 'Workspace name', text: 'Verify Coffee' }],
  'connect-second-computer [name]': ['connect-second-computer', { verb: 'connect-second-computer', name: 'Second computer' }],
  'second-computer stop|start|proxy-on|proxy-off|sign-in|hub-on|hub-off|lose': ['second-computer proxy-on', { verb: 'second-computer', action: 'proxy-on' }],
  'hub-key-hidden': ['hub-key-hidden', { verb: 'hub-key-hidden' }],
  'hub-asked <n>': ['hub-asked 1', { verb: 'hub-asked', n: 1 }],
  'agents-ran <n> here, <n> there': ['agents-ran 0 here, 1 there', { verb: 'agents-ran', here: 0, there: 1 }],
  'jobs-started <n> here, <n> there': ['jobs-started 2 here, 3 there', { verb: 'jobs-started', here: 2, there: 3 }],
  'pull-requests <n> [with <words>]': ['pull-requests 1 with REQ-1 revision 2', { verb: 'pull-requests', n: 1, words: 'REQ-1 revision 2' }],
  'stand-in <tool> <mode> [there]': ['stand-in gh signed_out', { verb: 'stand-in', tool: 'gh', mode: 'signed_out' }],
  'repository add|remove [there]': ['repository add there', { verb: 'repository', action: 'add', second: true }],
  'remote <action> [<branch>]': ['remote occupy legan/wo-1-attempt-1', { verb: 'remote', action: 'occupy', branch: 'legan/wo-1-attempt-1' }],
  'type <text>': ['type [stand-in:report] Write it', { verb: 'type', text: '[stand-in:report] Write it' }],
  'press <keys>': ['press Mod+Enter', { verb: 'press', keys: 'Mod+Enter' }],
  'twice <step>': ['twice press Mod+Enter', { verb: 'twice', inner: { verb: 'press', keys: 'Mod+Enter', said: 'press Mod+Enter' } }],
  'unless-seen <text> : <step>': ['unless-seen Accepted : in form Accept: click button ~Accept', { verb: 'unless-seen', text: 'Accepted', inner: { verb: 'click', role: 'button', name: '~Accept', scope: { role: 'form', name: 'Accept' }, said: 'in form Accept: click button ~Accept' } }],
  'upload <file>[, <file>] [to <label>]': ['upload a.csv, b.csv to Attach files to the description', { verb: 'upload', files: ['a.csv', 'b.csv'], label: 'Attach files to the description' }],
  'find <role> <name>': ['find dialog Add computer', { verb: 'find', role: 'dialog', name: 'Add computer' }],
  'find-later <role> <name>': ['find-later button Done', { verb: 'find-later', role: 'button', name: 'Done' }],
  'outside-agent <scenario>': ['outside-agent finish', { verb: 'outside-agent', scenario: 'finish' }],
  'snapshot-unchanged': ['snapshot-unchanged', { verb: 'snapshot-unchanged' }],
  'copy-number keep|same': ['copy-number same', { verb: 'copy-number', action: 'same' }],
  'find-no <role> <name>': ['find-no button ~change role for', { verb: 'find-no', role: 'button', name: '~change role for' }],
  'in <role> <name>: <step>': ['in dialog Create team: click button Create team', { verb: 'click', role: 'button', name: 'Create team', scope: { role: 'dialog', name: 'Create team' } }],
  'see <text>': ['see Wrote report.md', { verb: 'see', text: 'Wrote report.md' }],
  'see-no <text>': ['see-no Billing', { verb: 'see-no', text: 'Billing' }],
  'url <text>': ['url /work/', { verb: 'url', text: '/work/' }],
  'value <role> <name> = <text>': ['value textbox Leave a comment = Typed = kept', { verb: 'value', role: 'textbox', name: 'Leave a comment', absent: false, text: 'Typed = kept' }],
  'server [new] <collection> has [no|once] <words>': ['server new agentSessions has no Draft the brief', { verb: 'server', collection: 'agentSessions', fresh: true, absent: true, words: 'Draft the brief' }],
  'agent-started with model <model> [and file <name>]': ['agent-started with model sonnet and file brief notes.md', { verb: 'agent-started', model: 'sonnet', file: 'brief notes.md' }],
  'server-refuses {link}': ['server-refuses {link}', { verb: 'server-refuses' }],
  'subagents-on': ['subagents-on', { verb: 'subagents-on' }],
  'grok-on': ['grok-on', { verb: 'grok-on' }],
  'messages-now-on': ['messages-now-on', { verb: 'messages-now-on' }],
  'office-closed': ['office-closed', { verb: 'office-closed' }],
  'shared-on': ['shared-on', { verb: 'shared-on' }],
  woken: ['woken', { verb: 'woken' }],
  'every-pair-talks': ['every-pair-talks', { verb: 'every-pair-talks' }],
  'silence-over': ['silence-over', { verb: 'silence-over' }],
  'agents-working <n> here, <n> there': ['agents-working 1 here, 2 there', { verb: 'agents-working', here: 1, there: 2 }],
  'invitations-open': ['invitations-open', { verb: 'invitations-open' }],
  'wait run settled': ['wait run settled', { verb: 'wait-run' }],
  'wait run settled <state>': ['wait run settled done', { verb: 'wait-run', state: 'done' }],
  drawn: ['drawn', { verb: 'drawn' }],
  'mark <role> <name> = <note>': ['mark button Done = Connected', { verb: 'mark', role: 'button', name: 'Done', note: 'Connected' }],
  'point <role> <name> [= <note>]': ['point button Save version = Click here once = typed', { verb: 'point', role: 'button', name: 'Save version', note: 'Click here once = typed' }],
  'arrow <role> <name> -> <role> <name> [= <note>]': ['arrow button Move to team -> dialog Move to team = Opens this', { verb: 'arrow', role: 'button', name: 'Move to team', to: { role: 'dialog', name: 'Move to team' }, note: 'Opens this' }],
  'shot <name> [of <role> <name> [and <role> <name>]]': ['shot both of heading Computers and button Add computer', { verb: 'shot', name: 'both', targets: [{ role: 'heading', name: 'Computers' }, { role: 'button', name: 'Add computer' }] }],
  'look <role> <name>': ['look toolbar View', { verb: 'look', role: 'toolbar', name: 'View' }],
  'film <name> [of <role> <name> [and <role> <name>]] [reduced]: <step>': ['film menu of dialog Display options reduced: click button Display options', { verb: 'film', name: 'menu', targets: [{ role: 'dialog', name: 'Display options' }], reduced: true, inner: { verb: 'click', role: 'button', name: 'Display options', said: 'click button Display options' } }],
  'moved <role> <name> = <property> [<duration> [<easing>]]': ['moved dialog Display options = opacity 160ms cubic-bezier(.23, 1, .32, 1)', { verb: 'moved', role: 'dialog', name: 'Display options', property: 'opacity', duration: '160ms', easing: 'cubic-bezier(.23, 1, .32, 1)' }],
  'still <role> <name>': ['still menu Actions', { verb: 'still', role: 'menu', name: 'Actions' }],
  'steady <role> <name>': ['steady button Open', { verb: 'steady', role: 'button', name: 'Open' }],
  downloads: ['downloads', { verb: 'downloads' }],
  'see-download <ext>': ['see-download .docx', { verb: 'see-download', ext: 'docx' }],
  'width <px>': ['width 390', { verb: 'width', px: 390 }],
  'slow <ms>': ['slow 3000', { verb: 'slow', ms: 3000 }],
  'server-down': ['server-down', { verb: 'server-down' }],
  'server-up grok on|off': ['server-up grok off', { verb: 'server-up', grokBuild: 'off' }],
  'connect-grok-computer': ['connect-grok-computer', { verb: 'connect-grok-computer' }],
  'server-up': ['server-up', { verb: 'server-up' }],
  'feature <name> on|off': ['feature factory on', { verb: 'feature', name: 'factory', on: true }],
  'edit-elsewhere <collection> <words> : <field> = <text>': ['edit-elsewhere requirements REQ-1 : title = A = b', { verb: 'edit-elsewhere', collection: 'requirements', words: 'REQ-1', field: 'title', text: 'A = b' }],
  offline: ['offline', { verb: 'offline' }],
  online: ['online', { verb: 'online' }],
  'connect-computer [name]': ['connect-computer', { verb: 'connect-computer', name: 'Verify computer' }],
  'stop-computer': ['stop-computer', { verb: 'stop-computer' }],
  'start-computer': ['start-computer', { verb: 'start-computer' }],
  'telegram-start <name>': ['telegram-start Start in Telegram', { verb: 'telegram-start', name: 'Start in Telegram' }],
  'telegram <text>': ['telegram hello', { verb: 'telegram', text: 'hello' }],
  'email <subject> = <text>': ['email Weekly note = Please write it', { verb: 'email', subject: 'Weekly note', text: 'Please write it' }],
  'email-automatic <file>': ['email-automatic ci/verify/fixtures/walk/automatic-mail.txt', { verb: 'email-automatic', file: 'ci/verify/fixtures/walk/automatic-mail.txt' }],
  'email-forward <file>': ['email-forward ci/verify/fixtures/walk/client-mail.txt', { verb: 'email-forward', file: 'ci/verify/fixtures/walk/client-mail.txt' }],
  'agree in telegram': ['agree in telegram', { verb: 'agree', where: 'in telegram' }],
  'agree on page': ['agree on page', { verb: 'agree', where: 'on page' }],
  'telegram-reply <words> = <text>': ['telegram-reply The memo = Make it shorter', { verb: 'telegram-reply', words: 'The memo', text: 'Make it shorter' }],
  'email-reply <text>': ['email-reply Focus on March', { verb: 'email-reply', text: 'Focus on March' }],
  'mail-sent <words>': ['mail-sent Re: Q1 cold brew note', { verb: 'mail-sent', words: 'Re: Q1 cold brew note' }],
  'telegram-sent [no|once] <words>': ['telegram-sent once Stopped:', { verb: 'telegram-sent', words: 'Stopped:', times: 1 }],
  'account-ready': ['account-ready', { verb: 'account-ready' }],
  'note <line>': ['note the base had no Billing link', { verb: 'note', line: 'the base had no Billing link' }],
}

test('every step form in the help parses to its verb and arguments', () => {
  assert.deepEqual(GRAMMAR.map(([form]) => form).sort(), Object.keys(EXAMPLES).sort())
  for (const [form, [said, want]] of Object.entries(EXAMPLES)) {
    assert.deepEqual(parseStep(said), { ...want, said }, form)
  }
})

test('the forms the feature files used before the move still parse', () => {
  for (const said of ['click menuitem ~Add computer', 'click button ~sales-q1.csv,', 'shot connected of dialog Add computer', 'fill textbox Bot token = {bot-token}', 'sign-in owner@verify-legan.test', 'shot screen']) {
    assert.equal(parseStep(said).said, said)
  }
  assert.deepEqual(parseStep('server new issues has once Oat milk'), { verb: 'server', collection: 'issues', fresh: true, absent: false, once: true, words: 'Oat milk', said: 'server new issues has once Oat milk' })
  assert.equal(parseStep('value textbox Leave a comment… = One\\n\\nTwo').text, 'One\n\nTwo')
  assert.deepEqual(parseStep('see no Billing'), { verb: 'see-no', text: 'Billing', said: 'see no Billing' })
  assert.deepEqual(parseStep('upload sales-q1.csv'), { verb: 'upload', files: ['sales-q1.csv'], label: null, said: 'upload sales-q1.csv' })
  assert.deepEqual(parseStep('server computers has no Verify computer').absent, true)
  assert.deepEqual(parseStep('value textbox Title != '), { verb: 'value', role: 'textbox', name: 'Title', absent: true, text: '', said: 'value textbox Title !=' })
})

test('time waits are refused and name the condition steps instead', () => {
  for (const said of ['wait 1000', 'sleep 2', 'pause 500', 'wait saved']) {
    assert.throws(() => parseStep(said), error => error instanceof StepError && /no time waits/.test(error.message) && /wait run settled/.test(error.message), said)
  }
})

test('a control step needs a known role and a name, and a value step needs " = "', () => {
  assert.throws(() => parseStep('click Save'), /names no ARIA role; write click <role> <name>/)
  assert.throws(() => parseStep('click button'), /names a role but no name/)
  assert.throws(() => parseStep('fill textbox Email address me@x.test'), /separate it with " = "/)
  assert.deepEqual(parseStep('fill textbox Workspace name ='), { said: 'fill textbox Workspace name =', verb: 'fill', role: 'textbox', name: 'Workspace name', text: '' })
  assert.deepEqual(parseStep('fill textbox Workspace name = '), parseStep('fill textbox Workspace name ='))
  assert.throws(() => parseStep('mark button Save ='), /separate it with " = "/)
  assert.throws(() => parseStep('go work'), /starts with \//)
  assert.throws(() => parseStep('value textbox Title'), /value <role> <name> = <text>/)
  assert.throws(() => parseStep('server issues Stock'), /server \[new\] <collection> has \[no\|once\] <words>/)
  assert.throws(() => parseStep('hover button Save'), /unknown step "hover button Save"/)
  assert.throws(() => parseSteps(['', '  ']), /name at least one step/)
})

test('every journey file parses, so a renamed step breaks CI and not the next agent', () => {
  const names = journeyNames()
  for (const wanted of ['sign-in', 'connect-computer', 'start-work', 'documents', 'hidden-pages']) assert.ok(names.includes(wanted), wanted)
  for (const name of names) {
    for (const real of [false, true]) {
      const steps = parseSteps(forAgent(readSteps(join(journeysDir, `${name}.steps`)), real))
      assert.ok(steps.length > 0, name)
      assert.equal(steps[0].verb, 'sign-in', `${name} starts signed out like a --base side does`)
    }
  }
})

test('a journey name resolves to its steps file and an unknown one lists the journeys', () => {
  assert.equal(stepsFile('sign-in'), join(journeysDir, 'sign-in.steps'))
  assert.throws(() => stepsFile('nope'), /journeys: .*sign-in/)
})

test('the nearest names put the full name that holds the asked words first', () => {
  const near = nearest('Save', ['link Home', 'button Save version', 'button Cancel', 'heading Settings'])
  assert.equal(near[0], 'button Save version')
  assert.equal(nearest('~Add comp', ['button Done', 'menuitem Add computer…'])[0], 'menuitem Add computer…')
})

test('in <role> <name>: scopes only control steps, and says the form when the colon is missing', () => {
  assert.deepEqual(parseStep('in complementary Agent: fill textbox Reply = Yes: send it'), { verb: 'fill', role: 'textbox', name: 'Reply', text: 'Yes: send it', scope: { role: 'complementary', name: 'Agent' }, said: 'in complementary Agent: fill textbox Reply = Yes: send it' })
  assert.deepEqual(parseStep('in dialog Team: find-no button ~delete').scope, { role: 'dialog', name: 'Team' })
  assert.throws(() => parseStep('in dialog Team: see Saved'), /scopes click, find, find-no, fill, value, mark, point, arrow steps, not see/)
  assert.throws(() => parseStep('in dialog Team click button Save'), /reads as in <role> <name>: <step>/)
  assert.throws(() => parseStep('find-no button'), StepError)
})

test('server reads new before the collection, and agent-started needs a model', () => {
  assert.deepEqual(parseStep('server issues has Stock note'), { verb: 'server', collection: 'issues', fresh: false, absent: false, words: 'Stock note', said: 'server issues has Stock note' })
  assert.deepEqual(parseStep('agent-started with model opus'), { verb: 'agent-started', model: 'opus', file: null, said: 'agent-started with model opus' })
  assert.throws(() => parseStep('agent-started opus'), /reads as agent-started with model <model>/)
})

test('film takes a name, an optional crop and reduced, then one step a person does; moved takes a property and optional timing', () => {
  assert.deepEqual(parseStep('film open: in dialog Team: click button Save'), { verb: 'film', name: 'open', targets: [], reduced: false, inner: { verb: 'click', role: 'button', name: 'Save', scope: { role: 'dialog', name: 'Team' }, said: 'in dialog Team: click button Save' }, said: 'film open: in dialog Team: click button Save' })
  assert.equal(parseStep('film calm reduced: press Escape').reduced, true)
  assert.deepEqual(parseStep('film both of menu A and button B: go /inbox').targets, [{ role: 'menu', name: 'A' }, { role: 'button', name: 'B' }])
  assert.throws(() => parseStep('film open click button Save'), /reads as film <name> \[of <role> <name>\] \[reduced\]: <step>/)
  assert.throws(() => parseStep('film reduced: click button Save'), /needs a name before the colon/)
  assert.throws(() => parseStep('film open: see Saved'), /films a click, press, fill, type, go, open, reload step or an in … : step, not see/)
  assert.throws(() => parseStep('film open: film again: click button Save'), /not film/)
  assert.deepEqual(parseStep('moved menu Actions = transform --duration-base --ease-out'), { verb: 'moved', role: 'menu', name: 'Actions', property: 'transform', duration: '--duration-base', easing: '--ease-out', said: 'moved menu Actions = transform --duration-base --ease-out' })
  assert.deepEqual(parseStep('moved menu Actions = Opacity'), { verb: 'moved', role: 'menu', name: 'Actions', property: 'opacity', duration: null, easing: null, said: 'moved menu Actions = Opacity' })
  assert.throws(() => parseStep('moved menu Actions = opacity fast'), /fast is not a duration; write it as 150ms, 0.15s or a token/)
  assert.throws(() => parseStep('moved menu Actions'), /separate it with " = "/)
  assert.throws(() => parseStep('still Actions'), /names no ARIA role/)
})

test('one journey drives the stand-in and a real agent: slots become tags or nothing, and {real} or {stand-in} steps run only with that agent', () => {
  const lines = ['fill textbox Ask Legan = {stand-in:edit-report} Add a section.', '{real} server new documents has 420', '{stand-in} see Added a section to report.md.', 'see Summary']
  assert.deepEqual(forAgent(lines, false), ['fill textbox Ask Legan = [stand-in:edit-report] Add a section.', 'see Added a section to report.md.', 'see Summary'])
  assert.deepEqual(forAgent(lines, true), ['fill textbox Ask Legan = Add a section.', 'server new documents has 420', 'see Summary'])
  assert.deepEqual(forAgent(['type {stand-in:work:bad,good} Go'], false), ['type [stand-in:work:bad,good] Go'])
  assert.deepEqual(forAgent(['type {stand-in:work:bad,good} Go'], true), ['type Go'])
  assert.deepEqual(forAgent(['type {stand-in:ask}{stand-in:report} Go'], false), ['type [stand-in:ask] [stand-in:report] Go'])
})

test('{live} and {local} steps run only on a deployed site or only on a local stack, also together with an agent mark', () => {
  const lines = ['{local} telegram Hello', '{live} go /bot', '{live} {real} see yes', '{real} {local} see no', 'see Summary']
  assert.deepEqual(forAgent(lines, false), ['telegram Hello', 'see Summary'])
  assert.deepEqual(forAgent(lines, true), ['telegram Hello', 'see no', 'see Summary'])
  assert.deepEqual(forAgent(lines, false, true), ['go /bot', 'see Summary'])
  assert.deepEqual(forAgent(lines, true, true), ['go /bot', 'see yes', 'see Summary'])
})

test('point and arrow take an optional note, arrow splits on " -> " so names can hold "to", and every note stays short', () => {
  assert.deepEqual(parseStep('point button Done'), { verb: 'point', role: 'button', name: 'Done', note: null, said: 'point button Done' })
  assert.deepEqual(parseStep('arrow button A -> menu B'), { verb: 'arrow', role: 'button', name: 'A', to: { role: 'menu', name: 'B' }, note: null, said: 'arrow button A -> menu B' })
  assert.deepEqual(parseStep('in toolbar View: arrow button Filter -> button Display options = Both open menus'), { verb: 'arrow', role: 'button', name: 'Filter', to: { role: 'button', name: 'Display options' }, note: 'Both open menus', scope: { role: 'toolbar', name: 'View' }, said: 'in toolbar View: arrow button Filter -> button Display options = Both open menus' })
  assert.deepEqual(parseStep('in dialog Team: point button Save').scope, { role: 'dialog', name: 'Team' })
  assert.throws(() => parseStep('arrow button A to button B'), /reads as arrow <role> <name> -> <role> <name> \[= <note>\]/)
  assert.throws(() => parseStep('arrow button A -> B'), /names no ARIA role/)
  assert.throws(() => parseStep('point button Save ='), /has no note after " = "/)
  const long = 'x'.repeat(91)
  for (const said of [`mark button Done = ${long}`, `point button Done = ${long}`, `arrow button A -> button B = ${long}`]) {
    assert.throws(() => parseStep(said), error => error instanceof StepError && /a note of 91 characters; shorten it to 90 or fewer, a picture is not a paragraph/.test(error.message), said)
  }
  assert.equal(parseStep(`mark button Done = ${'x'.repeat(90)}`).note.length, 90)
})

test('the steps say which stack they need', () => {
  const needs = (...lines) => stackNeeds(parseSteps(lines))
  assert.deepEqual(needs('sign-in', 'go /members'), { twoAddresses: false, invitations: false })
  assert.deepEqual(needs('invitations-open', 'sign-in'), { twoAddresses: false, invitations: true })
  assert.deepEqual(needs('subagents-on', 'sign-in'), { twoAddresses: false, invitations: false, switches: ['subagents'] })
  assert.deepEqual(needs('grok-on', 'subagents-on').switches, ['subagents', 'grok'])
  assert.deepEqual(needs('messages-now-on').switches, ['messages-now'])
  assert.deepEqual(needs('office-closed').switches, ['office-closed'])
  assert.deepEqual(needs('shared-on').switches, ['addresses'])
  assert.deepEqual(needs('sign-in', 'snapshot-unchanged'), { twoAddresses: true, invitations: false })
  assert.deepEqual(journeyNames().filter(name => needs(...forAgent(readSteps(stepsFile(name)), false)).invitations), ['factory-member', 'invitations', 'share-a-computer'])
  assert.throws(() => parseStep('server-refuses workspace'), /reads as server-refuses \{link\}/)
})
