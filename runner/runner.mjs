import { randomUUID } from 'node:crypto'
import { existsSync, rmSync, rmdirSync, statSync } from 'node:fs'
import { mkdir } from 'node:fs/promises'
import { basename, join, relative, sep } from 'node:path'
import { readJsonLines } from './json-lines.mjs'
import { setTimeout as sleep } from 'node:timers/promises'
import { buildSignInProblem, grokChanged, grokHeld, grokUnnamed, keyCheck, limitNow, signInRefused, signedInNow, unasked, watchAccounts } from './accounts.mjs'
import { LeaseLost, Refused, Revoked, Unreachable } from './api.mjs'
import { AGENTS, agentFolderProblem, buildProblem, canOpen, changedVersion, forks, invalidRun, localAgent, opensFor, probeAgents, questionOf, quiet, rightsOf, runProblem, takesMessages, toolsFor, versionsNow, withModels } from './agents.mjs'
import { compareResults } from './compare.mjs'
import { issues } from './issues.mjs'
import { deliver, gitHubSignIn } from './deliver.mjs'
import { feedback } from './feedback.mjs'
import { codexChanged, dueFor, goneOnIn, madeSince, rememberCopies } from './copies.mjs'
import { COPY_FOLDER, copyNote, copyRepository, dropCopy, lookUp, withMarksThatFit } from './copy.mjs'
import { CHECK_FILE, DECK_CHECK_FILE, FileChanged, REPORT_FILE, changedFiles, checkReply, forgetCheck, holds, inOrder, inside, promised, readDraft, validFolder, withResult, writeInput } from './files.mjs'
import { endLeft } from './family.mjs'
import { alive, fromHome } from './home.mjs'
import { clearLeft, clearOwnRuns, removeUnused } from './grok-home.mjs'
import { isBusy } from './in-use.mjs'
import { WALL_PROBLEMS, grokWallProblem, openGrokWall } from './grok-wall.mjs'
import { createVisit } from './hub-guest.mjs'
import { createHubJoin } from './hub-join.mjs'
import { goesThroughHub, hubProblem, openHub } from './hub-job.mjs'
import { sendHubUsage } from './hub-usage-send.mjs'
import { WINDOWS, killTree, startKept } from './launch.mjs'
import { closeCodex, openCodex } from './codex-app.mjs'
import { leftEnded } from './left-programs.mjs'
import { createEnding, limitFields } from './limits.mjs'
import { createProxyHost, proxiedAgent } from './proxy.mjs'
import { LONGEST_MESSAGE, byWhatWasRead, openInput, whatWasRead } from './open-input.mjs'
import { waitTidying } from './place.mjs'
import { removeReal } from './real-files.mjs'
import { errorLine, hiding, redact, redactAll, shownError } from './redact.mjs'
import { reportSources } from './own-sources.mjs'
import { forgetSources, managedFor, openSource, settingsOfPerson } from './source.mjs'
import { createConnections } from './connection.mjs'
import { getCommit } from './code-get.mjs'
import { createHubRequests } from './hub-requests.mjs'
import { watchNetwork } from './network.mjs'
import { pollReport, unnamed } from './report.mjs'
import { reportRepos, savedRepos } from './repos.mjs'
import { within } from './restart.mjs'
import { folderProblem } from './reach.mjs'
import { UNSETTLED, transition } from './run-machine.mjs'
import { createSilence } from './silence.mjs'
import { skillsLeftOut } from './turn-skills.mjs'
import { changeStaysOn, hubMark, staysOnOf, watchStaysOn } from './stays-on.mjs'
import { conversationGone, isHiddenPiece } from './stream-json.mjs'
import { arrangedState, codexProblem, contained, sandboxProblem, uncontained } from './sandbox.mjs'
import { answerText, holdsAnswer, smaller, shortened } from './smallest.mjs'
import { tailnetOf } from './tailscale.mjs'
import { hiddenNames, spentAt, spentOf, wholeOf } from './tokens.mjs'
import { filesFirst } from './files-first.mjs'
import { toolsDoor } from './tools-door.mjs'
import { WHY_NOT, givenTools, promptWith } from './tools.mjs'
import { invalidTest, testAttempt } from './tests.mjs'
import { LEGAN, WorkError, build, canCheckAgain, checkAgain, checkAttempt, forgetOld, hasAgent, identity, invalidJob, mayBuild, openPlace, tryChecks } from './work.mjs'
import { createLeftovers } from './leftovers.mjs'
import { DAY_MS, tidyUnfinished } from './unfinished.mjs'
import { ANYWHERE } from './command.mjs'
import { clearSharedHomes, sharedCode, sharedComputerNames, sharedProblem, sharedStarter } from './shared.mjs'

const ENDS = new Set(['question', 'failed', 'stopped'])
const BATCH = 100
const TRIES = 3
const REFUSALS = new Set([400, 413, 422])
const ENDINGS = new Set(['done', ...ENDS])
const ENDING_TRIES_MS = 60 * 60 * 1000
const OUT_OF_ORDER = new Set(['events_gap', 'events_out_of_order', 'events_after_end'])
const WRITES = new Set(['Write', 'Edit', 'MultiEdit'])
const CHECKS = {
  [CHECK_FILE]: { shown: 'Checking the report against your files', en: { unchecked: 'The report is ready, but its check against your files did not finish.', notSent: 'The check of the report took too long, and the report could not be sent.' }, vi: { unchecked: 'Báo cáo đã xong, nhưng việc đối chiếu với các tệp của bạn không hoàn tất.', notSent: 'Việc kiểm tra báo cáo mất quá nhiều thời gian nên không gửi được báo cáo.' } },
  [DECK_CHECK_FILE]: { shown: 'Checking the slides against your files', en: { unchecked: 'The slides are ready, but their check against your files did not finish.', notSent: 'The check of the slides took too long, and the slides could not be sent.' }, vi: { unchecked: 'Bộ slide đã xong, nhưng việc đối chiếu với các tệp của bạn không hoàn tất.', notSent: 'Việc kiểm tra bộ slide mất quá nhiều thời gian nên không gửi được bộ slide.' } },
}
const VIETNAMESE = /[ăâđêôơưạ-ỹ]/i
const wordsIn = text => text.normalize('NFC').match(/\p{L}+/gu) ?? []
const asksInVietnamese = prompt => {
  const words = prompt.split(/\n\s*\n/).map(wordsIn).findLast(({ length }) => length) ?? []
  return words.filter(word => VIETNAMESE.test(word)).length * 4 > words.length
}
const checkWords = run => CHECKS[run.checkMarker][asksInVietnamese(run.prompt) ? 'vi' : 'en']
const FACTS_MS = 500
const DELETE_MS = 30 * 1000
const FIRST_FACTS_MS = 3000
const GATHER_MS = 3000
export const KNOWN_EVERYWHERE = ['claude', 'codex']
const UNNAMED_MS = [1, 5, 30, 60].map(minutes => minutes * 60 * 1000)
const MOST_AT_ONCE = 3
const CUT_OFF = new Set(['fail', 'stop', 'closed', 'leaseLost', 'revoked', 'restarted'])
const LEAVES_WITHIN_MS = [50, 100, 200, 400, 800, 1600, 1600]
const CHAT_OVER = new Set(['settling', 'ended', 'lost'])
const ASKS = ['fork', 'again']
const ONLY_ANSWERS = { closed: true, chat: false, web: false, read: null, tools: null, streams: [] }
const NOT_A_COPY = { error: 'This question names a conversation that isn’t a copy Legan made on this computer in the last 30 days, or someone went on in it since, so no agent was started. Ask the chat itself again.', reason: 'not_a_copy' }
const NOT_COPIED = { error: 'The agent didn’t answer in the copy that Legan asked for, so Legan stopped it.', reason: 'not_a_copy' }
const TELLS_MESSAGES = new Set(['claimed', 'preparing', 'running', 'stopping', 'uploading'])
const WAITS_FOR_INPUT = new Set(['claimed', 'preparing'])
const MESSAGE_ID = /^[\w-]{1,80}$/
const READS_COPY = new Set(['preparing', 'running', 'stopping', 'uploading'])
const JOB_TALKS = new Set(['preparing', 'running', 'uploading'])
const JOB_ENDS = { preparing: 'fail', running: 'ended', uploading: 'uploaded' }
const refusesEvents = ({ status, code }) => (status >= 500 || REFUSALS.has(status)) && !OUT_OF_ORDER.has(code) && code !== 'database_busy'
const isGap = error => error instanceof Unreachable && (error.status === null || error.status >= 500)
const spread = ms => ms * (0.5 + Math.random() / 2)

async function commandLineOf(pid) {
  if (!WINDOWS) return (await quiet('ps', ['-o', 'args=', '-p', String(pid)])).stdout
  const query = `(Get-CimInstance Win32_Process -Filter 'ProcessId=${Number(pid)}').CommandLine`
  return (await quiet('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', query])).stdout
}

export function createRunner({
  home, api, commands = { claude: 'claude', codex: 'codex', grok: 'grok' }, log: print = line => console.log(line),
  killGraceMs = 3000, codexEndsMs = 8000, failedEndsMs = 5000, heartbeatMs = 20000, beatTimeoutMs = 5000, retryMs = [250, 500, 1000, 2000, 5000], pollRetryMs = [1000, 2000, 5000, 10000, 30000], gapRetryMs = [500, 1000, 2000, 3000], wakeCheckMs = 2000, wokeAfterMs = 10000, quickAnswerMs = 1000, clock = Date.now, steady = () => performance.now(),
  probeEveryMs = 10 * 60 * 1000, probeWaitMs = 20000, modelListMs, compactBytes = 1 << 20, version, notTaken = () => null, saveDelayMs = 250, transfers = 4, checkMs = 3 * 60 * 1000, draftWaitMs = 2000, onNewest = () => {},
  buildMs = 60 * 60 * 1000, buildCheckMs = 15 * 60 * 1000, keepWorkMs = 7 * 24 * 60 * 60 * 1000, sweepLeftMs = 30_000, networkMs, compareFetchMs, sandbox = { problem: sandboxProblem, codexProblem, contained, arrangedState }, network = tailnetOf(api.origin), lookAtStaysOn = () => staysOnOf({ home }), managed = managedFor, hubLimits, wall = openGrokWall, wallProblem = grokWallProblem, silentMs = null, useWaitMs = 6 * 60 * 1000, grokMs,
} = {}) {
  const log = line => print(redact(line, secrets))
  const state = home.readState()
  state.folders ??= {}
  const talkCopies = rememberCopies(state.copies, clock)
  const silence = createSilence({ before: state.began, sleptFromMs: wakeCheckMs + wokeAfterMs, clock })
  const runs = new Map()
  const jobs = new Set()
  const saving = new Set()
  const lifetime = new AbortController()
  let woke = new AbortController()
  const journals = home.journals
  let agents = Array.isArray(state.agents) ? state.agents.map(agent => KNOWN_EVERYWHERE.includes(agent.id) ? agent : { ...agent, held: true }) : null
  const shut = async agent => AGENTS[agent].wall ? wallProblem() : null
  const accounts = watchAccounts({ commands, home, me: api.me, log, clock, onChange: () => refreshPoll(), onKey: () => hideKeys(), open: agent => isKnown({ agent }), shut, versionOf: agent => agents?.find(({ id }) => id === agent)?.version, ...(grokMs && { grokMs }) })
  const gathering = { open: false, turn: 0 }
  const copies = new Map()
  const fetched = new Map()
  const signedIn = async signal => {
    const found = await Promise.all(Object.keys(AGENTS).filter(agent => isKnown({ agent })).map(async agent => ({ agent, now: await shut(agent) ? null : await signedInNow(agent, { command: commands[agent], home, signal }) })))
    return found.flatMap(({ agent, now }) => now ? [{ agent, ...now }] : [])
  }
  const host = createProxyHost({ home, api, signedIn, commands, log, killGraceMs, onChange: () => refreshPoll(), onEnded: (agent, error) => void accounts.ended(agent, error), hears: accounts.hears, ...network })
  const hub = createHubJoin({ home, api, network, version, log, lookMs: wakeCheckMs, onChange: () => refreshPoll(), onRevoked: () => revoke() })
  const around = watchNetwork({ home, network, open: () => sourcesOpen, tell: api.checked, everyMs: networkMs })
  const connections = createConnections({ home, network, api })
  const stays = watchStaysOn({ look: lookAtStaysOn, onChange: () => refreshPoll(), open: async () => (await api.me())?.hub === true, hub: () => hubMark(home) })
  const hubRequests = createHubRequests({ home, network, api, log, signal: lifetime.signal, onNetwork: async () => { await around.again(); refreshPoll() }, change: action => changeStaysOn(action, { look: lookAtStaysOn }) })
  let visit = null
  let gitHub = null
  let probing = null
  let lookedAt = null
  let repos
  let { blocked } = state
  let computerMode = state.sharedComputer ? 'shared' : 'personal'
  let computerNames
  const secrets = home.secrets()
  const shownWords = words => shownError(words, { secrets, home: home.home })
  const hide = found => { for (const secret of found) if (!secrets.includes(secret)) secrets.push(secret) }
  const hideKeys = (say = () => {}) => { try { home.readSources() } catch (error) { say(error.message) } hide(home.secrets()) }
  hideKeys(log)
  const newSender = () => ({ process: randomUUID(), number: 0 })
  let sender = newSender()
  let polling = null
  let sourcesOpen = false
  let knownThere = new Set(KNOWN_EVERYWHERE)
  const unnamedAgents = { times: 0, until: -Infinity, atOnce: 0 }
  let wellSince = null
  const { promise: done, resolve: finished, reject: failed } = Promise.withResolvers()
  const closing = Promise.withResolvers()
  lifetime.signal.addEventListener('abort', closing.resolve, { once: true })
  const leftovers = createLeftovers({ home, api, openPlace, signal: lifetime.signal, log })

  let saveTimer = null

  const line = record => JSON.stringify(record) + '\n'
  const withHiddenNames = ({ tokens, ...rest }) => ({ ...rest, ...(tokens && { tokens: hiddenNames(tokens, secrets) }) })
  const metaOf = r => ({ id: r.id, leaseToken: r.leaseToken, folder: r.folder, agent: r.agent, state: r.state, seq: r.seq, ...(r.chat && { chat: true }), ...(r.pid && { pid: r.pid, command: r.command }), ...(r.kept && { kept: r.kept }), ...(r.names && { names: r.names }), ...(r.messages?.size && { messages: [...r.messages], opening: r.opening, sessionId: r.sessionId, ...(r.spent && { spent: withHiddenNames(r.spent) }) }) })

  let snapshotted = null

  function snapshot() {
    const made = talkCopies.saved()
    const next = { began: silence.began, folders: state.folders, ...(made && { copies: made }), ...(agents && { agents }), ...(blocked !== undefined && { blocked }), ...(state.sharedComputer && { sharedComputer: true }) }
    const text = JSON.stringify(next)
    if (text === snapshotted) return
    home.writeState(next)
    snapshotted = text
  }

  function save(run, meta = false) {
    if (!UNSETTLED.has(run.state)) return journals.remove(run.id)
    let text = meta ? line({ run: metaOf(run) }) : ''
    if (run.built && !run.savedBuilt) text += line({ built: run.built })
    let from = run.pending.length
    while (from > 0 && run.pending[from - 1].seq > run.savedSeq) from--
    for (let i = from; i < run.pending.length; i++) text += line({ event: run.pending[i] })
    if (text && run.acked > run.savedAck) text += line({ acked: run.acked })
    if (!text) return
    const bytes = journals.append(run.id, text, { toDisk: !!run.built })
    run.savedSeq = run.seq
    run.savedAck = run.acked
    run.savedBuilt = !!run.built
    if (bytes > run.compactAt) compact(run)
  }

  function compact(run) {
    const bytes = journals.replace(run.id, line({ run: metaOf(run) }) + (run.built ? line({ built: run.built }) : '') + run.pending.map(event => line({ event })).join(''))
    Object.assign(run, { savedSeq: run.seq, savedAck: run.acked, savedBuilt: !!run.built, compactAt: 2 * bytes + compactBytes })
  }

  function saveAll() {
    clearTimeout(saveTimer)
    saveTimer = null
    for (const run of runs.values()) save(run)
  }

  function saveSoon() {
    if (saveTimer || lifetime.signal.aborted) return
    saveTimer = setTimeout(saveAll, saveDelayMs)
    saveTimer.unref()
  }
  const known = folder => (state.folders[folder] ??= { files: {} }).files
  const hashes = folder => (state.folders[folder] ??= { files: {} }).stat ??= {}

  function dispatch(run, input) {
    const next = transition(run.state, input)
    if (!next) return false
    if (input.type !== 'acked') log(`run ${run.id}: ${run.state} → ${next.state}`)
    if (run.state === 'running') sendRest(run)
    if (CUT_OFF.has(input.type) || input.event?.type === 'failed') accounts.lookAnew(run.agent)
    run.state = next.state
    if (run.early && run.state !== 'uploading') run.work.abort()
    for (const effect of next.effects) {
      if (effect === 'kill') kill(run)
      else if (effect === 'abort') run.work.abort()
      else if (effect === 'drop') run.pending = []
      else if (effect === 'start') run.starting = start(run)
      else if (effect === 'upload') void upload(run)
      else if (effect.send) queue(run, effect.send)
    }
    if (run.state === 'ended') Object.assign(known(run.folder), run.sent)
    if (run.state === 'lost' && exited(run.child)) saving.add(run)
    if (run.copying && !saving.has(run) && !READS_COPY.has(run.state)) removeCopy(run)
    if (run.state === 'ended' || run.state === 'lost') {
      run.settled?.resolve()
      clearInterval(run.beat)
      runs.delete(run.id)
      for (const key of run.toolsKeys ?? []) if (secrets.includes(key)) secrets.splice(secrets.indexOf(key), 1)
      if (run.gone) polling?.cut.abort()
    }
    if (run.chat && CHAT_OVER.has(run.state)) removeChatFolder(run)
    save(run, true)
    snapshot()
    send(run)
    return true
  }

  function tellMessage(run, id, state) {
    if (!TELLS_MESSAGES.has(run.state)) return
    run.messages.set(id, { ...run.messages.get(id), state })
    if (!run.isUnheard) queue(run, { type: 'message', id, state })
    save(run, true)
    send(run)
  }

  function say(run, id, text) {
    run.messages.set(id, { state: 'taken' })
    tellMessage(run, id, run.input.say({ id, text }))
  }

  function wrote(run, uuid, id) {
    if (id) run.messages.set(id, { ...run.messages.get(id), uuid })
    else run.opening = uuid
    save(run, true)
  }

  function answered(run) {
    for (const [id, message] of run.messages) if (message.state === 'read') run.messages.set(id, { ...message, isProven: true })
  }

  async function learnRead(run) {
    if (!run.messages?.size) return
    for (const [id, message] of await whatWasRead({ messages: [...run.messages], opening: run.opening, sessionId: run.sessionId, kept: AGENTS[run.agent].open.kept })) run.messages.set(id, message)
  }

  function withoutMessages(run) {
    run.isUnheard = true
    run.pending = run.pending.map(event => event.type === 'message' ? { seq: event.seq, type: 'stepDone', id: 'message', ok: true } : event)
    if (run.input?.disable) run.input.disable()
    else run.input?.close()
    compact(run)
    log(`run ${run.id}: this server doesn’t take messages for work that goes on, so the agent gets no more of them.`)
  }

  function heardMessage({ type, runId, message: id, text }) {
    const run = runs.get(runId)
    if (!run?.opens || typeof id !== 'string' || !MESSAGE_ID.test(id)) return
    if (type === 'unsay') {
      if (run.toSay.has(id) && AGENTS[run.agent].open.messagesStay) tellMessage(run, id, 'taken')
      else if (run.toSay.delete(id)) tellMessage(run, id, 'back')
      else run.input?.unsay(id)
      return
    }
    if (typeof text !== 'string' || !text.trim() || run.heardOf.has(id)) return
    run.heardOf.add(id)
    if (text.length > LONGEST_MESSAGE) tellMessage(run, id, 'late')
    else if (run.input && run.state === 'running') say(run, id, text)
    else if (WAITS_FOR_INPUT.has(run.state)) run.toSay.set(id, text)
    else tellMessage(run, id, 'late')
  }

  function heardStop(run) {
    run.told = true
    dispatch(run, { type: 'stop', working: jobs.has(run) })
  }

  function removeChatFolder(run) {
    const remove = () => {
      if ([...runs.values()].some(r => r !== run && r.folder === run.folder)) return
      try {
        if (validFolder(run.folder)) rmdirSync(join(home.tasks, run.folder))
      } catch (error) {
        if (error.code !== 'ENOENT') return log(`run ${run.id}: kept tasks/${run.folder}: ${error.message}`)
      }
      delete state.folders[run.folder]
      snapshot()
    }
    const ending = exited(run.child)
    if (ending) void ending.then(remove)
    else remove()
  }

  function sendRest(run) {
    for (const event of run.rest?.() ?? []) if (watchCheck(run, event)) queue(run, event)
    run.rest = null
  }

  function queue(run, event) {
    run.seq += 1
    const { tokens, ...sent } = { ...event, ...(ENDS.has(event.type) && run.spent), ...(ENDINGS.has(event.type) && run.messages?.size && { messages: byWhatWasRead(run.messages) }) }
    if (typeof sent.error === 'string' && sharedStarter(run.job)) sent.error = redact(sent.error, computerNames ??= sharedComputerNames())
    run.pending.push(fitting(run, withMarksThatFit({ seq: run.seq, ...redactAll(sent, secrets), ...(isHiddenPiece(event) && { text: event.text }), ...(tokens && { tokens: hiddenNames(tokens, secrets) }) })))
  }

  function fitting(run, event) {
    const short = shortened(event, () => ({ computer: computerName(), place: home.unsent.place(run.id) }))
    if (!short) return event
    try {
      keepAnswer(run, event)
      log(`run ${run.id}: the ${event.evidence ? 'result' : 'answer'} was too long for Legan, so it goes out shortened. ${event.evidence ? 'A longer version' : 'The whole text'} is in ${home.unsent.place(run.id)}.`)
      return short
    } catch (error) {
      log(`run ${run.id}: couldn’t keep the whole answer, so it isn’t shortened: ${error.message}`)
      return event
    }
  }

  function keepAnswer(run, event) {
    home.unsent.write(run.id, answerText(event, { folder: fromHome(join(home.tasks, run.folder)) ?? `tasks/${run.folder}`, names: redactAll(run.names ?? [], secrets) }))
  }

  function emit(run, event) {
    if (run.job ? !JOB_TALKS.has(run.state) : run.state !== 'running') return
    queue(run, event)
    saveSoon()
    if (run.flushing || run.soon) return
    run.soon = true
    queueMicrotask(() => { run.soon = false; send(run) })
  }

  function send(run) {
    void flush(run)
  }

  function delivered(run, event) {
    const { promise, resolve, reject } = Promise.withResolvers()
    const { signal } = run.work
    const stop = () => reject(signal.reason)
    if (signal.aborted) stop()
    else signal.addEventListener('abort', stop, { once: true })
    emit(run, event)
    run.waits = [...run.waits ?? [], { seq: run.seq, resolve, reject }]
    return promise.finally(() => signal.removeEventListener('abort', stop))
  }

  async function flush(run, beat = false) {
    if (run.flushing || lifetime.signal.aborted) return
    run.flushing = true
    const tries = { attempt: 0, refused: 0, oneTo: 0, well: false, between: false }
    try {
      while (run.state !== 'lost' && !lifetime.signal.aborted && (run.pending.length || beat)) {
        const alone = run.pending[0]?.seq <= tries.oneTo
        const asks = tries.attempt > 0 && !tries.well && (alone || tries.refused >= TRIES || performance.now() - run.sentAt >= heartbeatMs)
        const batch = asks ? [] : run.pending.slice(0, alone ? 1 : BATCH)
        if ((batch.at(-1)?.seq ?? 0) > run.savedSeq) save(run)
        let answer
        try {
          answer = await api.events(run.id, run.leaseToken, batch, { line: run.line, ...(!batch.length && { timeout: beatTimeoutMs }) })
        } catch (error) {
          const refused = batch.length > 0 && refusesEvents(error)
          if (refused || (error instanceof Unreachable && (batch.length || run.pending.length || !run.confirmed))) {
            if (refused && REFUSALS.has(error.status) && batch.some(({ type }) => type === 'message')) {
              withoutMessages(run)
              continue
            }
            if (tries.attempt === 0) log(`run ${run.id}: couldn't send events (${error.message}). Trying again.`)
            Object.assign(tries, { refused: !refused ? 0 : alone ? tries.refused : tries.refused + 1, between: refused && alone && tries.well && counts(run, batch[0], error), well: false })
            const step = retryMs[Math.min(tries.attempt++, retryMs.length - 1)]
            await pause(isGap(error) ? spread(Math.min(step, gapRetryMs.at(-1))) : step)
            continue
          }
          if (!(error instanceof Unreachable)) handleError(run, error)
          return
        }
        beat = false
        run.sentAt = performance.now()
        const last = batch.at(-1)?.seq ?? 0
        if (run.unordered) run.pending = run.pending.filter(e => e.seq > last)
        else if (batch.length && run.pending[0] === batch[0]) run.pending.splice(0, batch.length)
        run.acked = Math.max(run.acked, last)
        if (answer?.stop) heardStop(run)
        for (const wait of run.waits ?? []) if (wait.seq <= run.acked) wait.resolve()
        if (run.waits) run.waits = run.waits.filter(wait => wait.seq > run.acked)
        run.confirmed = true
        run.heard?.resolve()
        tries.well = true
        if (!asks) Object.assign(tries, { attempt: 0, refused: 0 })
        else if (alone) {
          if (tries.between && ++tries.refused >= TRIES) {
            shrink(run)
            tries.refused = 0
          }
        } else if (tries.refused >= TRIES) Object.assign(tries, { oneTo: run.pending[Math.min(BATCH, run.pending.length) - 1]?.seq ?? 0, refused: 0 })
        if (run.state === 'settling' && !run.pending.length && !saving.has(run)) dispatch(run, { type: 'acked' })
      }
    } finally {
      run.flushing = false
    }
  }

  function counts(run, { seq, type }, { status }) {
    if (status < 500 || !ENDINGS.has(type)) return true
    if (run.failing?.seq !== seq) run.failing = { seq, since: clock() }
    return clock() - run.failing.since >= ENDING_TRIES_MS
  }

  const computerName = () => { try { return home.readConfig()?.name } catch {} }

  function notStored(run, { seq }) {
    for (const wait of run.waits ?? []) if (wait.seq === seq) wait.reject(new WorkError('report_unreadable', 'Legan couldn’t store what the agent planned to run, so nothing ran.'))
    run.waits = run.waits?.filter(wait => wait.seq !== seq)
  }

  function shrink(run) {
    const [event, ...rest] = run.pending
    if (!event) return
    if (event.type === 'message') return withoutMessages(run)
    const place = home.unsent.place(run.id)
    const small = smaller(event, { computer: computerName(), place, job: !!run.job })
    if (!small) return log(`run ${run.id}: the server refuses event ${event.seq} (${event.type}) also in its smallest form. Trying on.`)
    try {
      const whole = holdsAnswer(event, place)
      if (whole) keepAnswer(run, event)
      run.pending = [small, ...rest]
      compact(run)
      if (event.type === 'testPlan') notStored(run, event)
      log(`run ${run.id}: the server refused event ${event.seq} (${event.type}) again and again, so it goes out as “${small.type}” in its smallest form.${whole ? ` The whole text is in ${place}.` : ''}`)
    } catch (error) {
      run.pending = [event, ...rest]
      log(`run ${run.id}: couldn’t keep what the server refused: ${error.message}`)
    }
  }

  function handleError(run, error) {
    if (error instanceof Revoked) return revoke()
    if (error instanceof LeaseLost) {
      log(`run ${run.id}: the server gave this run up (lease_lost). Ending the agent.`)
      return dispatch(run, { type: 'leaseLost' })
    }
    if (error instanceof Refused) {
      log(`run ${run.id}: the server refused it (${error.status} ${error.code ?? ''}). Giving the run up.`)
      return dispatch(run, { type: 'leaseLost' })
    }
    if (!lifetime.signal.aborted && !run.work.signal.aborted) log(`run ${run.id}: ${error.message}`)
  }

  async function retrying(run, request) {
    let sentAt = run.sentAt
    let tries = 0
    for (let attempt = 0; ; attempt++) {
      try {
        return await request()
      } catch (error) {
        const changed = error instanceof FileChanged
        if (!(changed || error instanceof Unreachable) || lifetime.signal.aborted) throw error
        if (attempt === 0) log(`run ${run.id}: ${error.message} Trying again.`)
        if (changed || run.sentAt !== sentAt) tries++
        if ((changed || !run.built) && tries > retryMs.length) throw error
        sentAt = run.sentAt
        await pause(retryMs[Math.min(attempt, retryMs.length - 1)], run.work.signal)
      }
    }
  }

  function claim(command, told) {
    const spec = command.run ?? {}
    if (typeof spec.id !== 'string' || typeof spec.leaseToken !== 'string') return log('The server sent a run without an id or lease. Ignored.')
    const held = runs.get(spec.id)
    if (held?.leaseToken === spec.leaseToken) return
    if (held) {
      log(`run ${spec.id}: the server gave this run out again under a new lease. Ending the old copy.`)
      dispatch(held, { type: 'leaseLost' })
    }
    const run = {
      id: spec.id, leaseToken: spec.leaseToken, folder: spec.folder, agent: spec.agent, model: spec.model ?? null,
      prompt: spec.prompt, resumeSessionId: spec.resumeSessionId ?? null, inputs: Array.isArray(spec.inputs) ? spec.inputs : [], streams: Array.isArray(spec.streams) ? spec.streams : [], tools: spec.tools ?? null, source: spec.source ?? null, hub: spec.hub ?? null, closed: spec.closed === true, read: spec.closed === true && typeof spec.read?.repository === 'string' ? spec.read.repository : null, signIn: spec.source || spec.hub ? null : spec.signIn ?? null, ...rightsOf(spec), ...(spec.mode === 'outside' && { outside: true, allowed: told?.find(({ id }) => id === spec.agent)?.version ?? null }), ask: spec.ask ?? null, noSkills: skillsLeftOut(spec), ...(spec.ask != null && ONLY_ANSWERS), opens: opensFor(spec), input: null, toSay: new Map(), heardOf: new Set(), messages: new Map(),
      job: spec.work ?? null, checkFactoryAccess: spec.checkFactoryAccess === true, state: 'claimed', seq: 0, pending: [], sent: {}, work: new AbortController(), after: held && Promise.all([held.after, held.working, exited(held.child)]),
      savedSeq: 0, acked: 0, savedAck: 0, compactAt: compactBytes, confirmed: false, heard: Promise.withResolvers(), line: api.takeLine(),
    }
    run.work.signal.addEventListener('abort', run.heard.resolve, { once: true })
    runs.set(run.id, run)
    if (run.job?.action === 'build') leftovers.claimed(run, !!run.job.proxy?.address)
    log(`run ${run.id}: claimed ${run.job ? `to ${run.job.action} ${run.job.key ?? run.job.repository}` : `for ${AGENTS[run.agent]?.name ?? run.agent} in tasks/${run.folder}`}`)
    watch(run)
    void flush(run, true)
    const shared = sharedRefusal(run)
    if (shared) return dispatch(run, { type: 'fail', ...shared })
    if (!validFolder(run.folder)) return dispatch(run, { type: 'fail', error: 'The run names a folder the runner cannot use.' })
    run.cwd = join(home.tasks, run.folder)
    const problem = hubProblem(run) ?? askProblem(run) ?? (run.job ? jobProblem(run) : invalidRun(run, secrets))
    if (problem) return dispatch(run, { type: 'fail', error: problem })
    if (run.ask === 'again' && !talkCopies.has(run.agent, run.resumeSessionId)) return dispatch(run, { type: 'fail', ...NOT_A_COPY })
    if (run.hub && !goesThroughHub(run.agent)) return dispatch(run, { type: 'fail', error: `Legan can’t use ${AGENTS[run.agent].name} through a hub yet. Choose Claude Code or Codex, then start it again.`, reason: 'source_unsupported' })
    const waiting = [...saving].filter(r => (!run.ask && !r.ask && r.folder === run.folder) || (run.resumeSessionId && talksOf(r).includes(run.resumeSessionId)))
    if (waiting.length) run.after = Promise.all([run.after, ...waiting.map(r => r.over)])
    if (run.job && inFolder(run).length) void untilLeft(run).then(() => begin(run))
    else begin(run)
  }

  const inFolder = run => [...runs.values()].filter(r => r !== run && inTheWay(run, r) && UNSETTLED.has(r.state) && r.state !== 'settling')

  async function untilLeft(run) {
    for (const ms of LEAVES_WITHIN_MS) {
      const others = inFolder(run)
      if (!others.length || run.state !== 'claimed' || lifetime.signal.aborted) return
      for (const other of others) beat(other)
      await pause(ms)
    }
  }

  function begin(run) {
    if (run.state !== 'claimed' || lifetime.signal.aborted) return
    const busy = inFolder(run).length > 0
    if (busy && run.ask) return dispatch(run, { type: 'fail', error: 'This conversation is still at work, so it can’t answer another question yet.', reason: 'folder_busy' })
    if (busy) return dispatch(run, { type: 'fail', error: 'Another run is still working in this session’s folder.', reason: 'folder_busy' })
    if (probing && needsAgentHere(run)) void Promise.race([probing, pause(probeWaitMs)]).then(() => { probing = null; return prepare(run) })
    else prepare(run)
  }

  const talksOf = ({ ask, sessionId, resumeSessionId }) => ask === 'fork' ? [sessionId] : [sessionId, resumeSessionId]
  const inTheWay = (run, other) => run.ask || other.ask ? run.ask !== 'fork' && !!run.resumeSessionId && talksOf(other).includes(run.resumeSessionId) : other.folder === run.folder

  function askProblem({ ask, job, inputs, resumeSessionId }) {
    if (ask === null) return null
    if (!ASKS.includes(ask) || job || inputs.length) return 'This computer’s Legan runner can’t answer a question like this from a copy of a chat.'
    return resumeSessionId ? null : 'The question names no conversation to answer from.'
  }

  const needsAgentHere = ({ job }) => !job || (hasAgent(job) && !job.proxy?.address)

  function sharedRefusal(run, unavailable = false) {
    const source = computerMode === 'shared' && run.source ? home.readSources()[run.source] : null
    return sharedProblem(run, { mode: computerMode, blocked: unavailable, source, version: agents?.find(one => one.id === run.agent)?.version })
  }

  function jobProblem(run) {
    if (run.job.action === 'deliver' || run.job.action === 'issues' || run.job.action === 'feedback') return invalidJob(run.job)
    if (run.job.action === 'checks' || run.job.action === 'compare') return invalidJob(run.job)
    if (!hasAgent(run.job)) return 'This computer’s Legan runner is too old for this work. It updates itself when it is idle, so try again later.'
    if (run.agent === 'grok') return 'Legan can’t build with Grok Build yet. Choose Claude Code or Codex, then start it again.'
    return invalidRun({ ...run, resumeSessionId: null }, secrets) ?? (run.job.action === 'test' ? invalidTest(run) : invalidJob(run.job))
  }

  async function failWithoutSandbox(run) {
    const { agent } = run
    const { version } = agents.find(a => a.id === agent)
    const [{ name }, { name: other }] = [AGENTS[agent], AGENTS[agent === 'codex' ? 'claude' : 'codex']]
    const outdated = runProblem({ agent, version })
    const stopped = !outdated && agent === 'codex' && await sandbox.codexProblem()
    if (run.state !== 'claimed' || lifetime.signal.aborted) return
    const advice = stopped ? `${stopped} Until then, use ${other}.` : `Update ${name} there, or use ${other}.`
    const error = outdated ?? `${name}'s safety sandbox can't start on this computer, so Legan won't run it here. ${advice}`
    dispatch(run, { type: 'fail', error, ...(run.job && { reason: outdated ? 'agent_outdated' : 'sandbox_unavailable' }) })
  }

  async function failWithoutWall(run) {
    const found = await wallProblem()
    if (run.state !== 'claimed' || lifetime.signal.aborted) return
    if (found) return dispatch(run, { type: 'fail', error: found.error, reason: found.reason })
    await openAgent(run.agent)
    prepare(run, true)
  }

  function prepare(run, askedWall = false) {
    if (run.state !== 'claimed' || lifetime.signal.aborted) return
    if (needsAgentHere(run) && agents.some(a => a.id === run.agent && !a.version)) return void openAgent(run.agent).then(() => prepare(run, askedWall))
    const wide = needsAgentHere(run) ? agentFolderProblem(run.agent, commands[run.agent]) : folderProblem()
    if (wide) return dispatch(run, { type: 'fail', error: wide.error, ...(run.job && { reason: wide.problem === 'own_folder' ? 'account_folder' : 'computer_folder' }) })
    if (!needsAgentHere(run)) return dispatch(run, { type: 'prepare' })
    if (!agents.some(a => a.id === run.agent)) return dispatch(run, { type: 'fail', error: `${AGENTS[run.agent].name} is not installed on this computer.`, reason: 'agent_missing' })
    const { wall } = AGENTS[run.agent]
    if (wall && !askedWall && agents.some(a => a.id === run.agent && WALL_PROBLEMS.includes(a.problem))) return void failWithoutWall(run)
    if (!wall && agents.some(a => a.id === run.agent && (a.problem === 'sandbox' || ((run.source || run.hub) && a.noSandbox)))) return void failWithoutSandbox(run)
    if (run.ask && agents.some(a => a.id === run.agent && !forks(a))) return dispatch(run, { type: 'fail', error: `${AGENTS[run.agent].name} on this computer can’t answer from a copy of a chat. Update it there, then try again.`, reason: 'agent_outdated' })
    if (!run.source && !run.hub && agents.some(a => a.id === run.agent && a.problem === 'signed_out')) return dispatch(run, { type: 'fail', error: `${AGENTS[run.agent].name} is signed out on this computer. Sign in to it there, then try again.`, reason: 'agent_signed_out' })
    if (run.job && !run.source && !run.hub && agents.some(a => a.id === run.agent && a.ownProvider === null)) {
      void probeNow()
      return dispatch(run, { type: 'fail', ...unasked(AGENTS[run.agent].name) })
    }
    if (run.job && !run.source && !run.hub && agents.some(a => a.id === run.agent && a.ownProvider)) return dispatch(run, { type: 'fail', error: 'Codex on this computer uses a provider of its own, and Legan uses that for documents only. To build with Codex, sign in to it there.', reason: 'agent_signed_out' })
    dispatch(run, { type: 'prepare' })
  }

  function exited(child) {
    if (!child?.pid || child.exitCode !== null || child.signalCode !== null) return null
    return new Promise(ok => child.once('exit', ok))
  }

  function beat(run) {
    if (!run.flushing && run.state !== 'settling') void flush(run, true)
  }

  function watch(run) {
    run.sentAt = performance.now()
    run.beat = setInterval(() => {
      if (performance.now() - run.sentAt >= heartbeatMs) beat(run)
    }, Math.max(50, heartbeatMs / 4))
    run.beat.unref()
  }

  async function startJob(run) {
    await run.after
    await run.heard.promise
    if (run.state !== 'preparing' || lifetime.signal.aborted) return
    follow(run, work(run))
  }

  function follow(run, working) {
    jobs.add(run)
    run.working = working.then(event => jobEnded(run, event), error => jobFailed(run, error)).finally(() => jobs.delete(run))
  }

  function factoryAccess(run) {
    const shared = sharedStarter(run.job)
    if (!run.checkFactoryAccess && !shared) return undefined
    return async () => {
      const allowed = await retrying(run, () => api.factoryAccess(run.id, run.leaseToken, run.work.signal))
      if (shared && allowed?.allowed !== true) throw new WorkError('factory_access_lost', 'Legan can’t confirm access to this work on the shared computer.')
      return allowed
    }
  }

  async function deliverJob(run) {
    const starter = sharedStarter(run.job)
    if (starter) {
      const { pullRequest, onto, head, acceptedHead } = run.job
      sharedCode(home, starter, run.job.repository).require(pullRequest && !onto ? acceptedHead ?? head : head)
      await factoryAccess(run)()
    }
    dispatch(run, { type: 'spawned' })
    let steps = 0
    let open = null
    const finish = ok => { if (open) emit(run, { type: 'stepDone', ...open, ok }) }
    const ask = run.job.action === 'issues' ? issues : run.job.action === 'feedback' ? feedback : deliver
    const event = await ask(run.job, {
      repo: home.readRepos().find(repo => repo.key === run.job.repository) ?? null, commands, secrets, signal: run.work.signal, log: line => log(`run ${run.id}: ${line}`),
      checkAccess: factoryAccess(run),
      onStep(label) {
        finish(true)
        open = { id: `${run.job.action}-${++steps}`, tool: 'Legan', label, detail: '' }
        emit(run, { type: 'step', ...open })
      },
    })
    finish(event.type === 'done')
    return event
  }

  const keptBy = run => kept => {
    run.kept = kept
    save(run, true)
  }

  async function sourceOf(run) {
    if (!run.source && !run.hub) return null
    if (run.job?.proxy) throw Object.assign(new Error('Legan can’t use this AI address for this work.'), { reason: 'source_unsupported' })
    const loads = run.job || run.agent === 'codex' ? [] : [settingsOfPerson()]
    if (run.hub) return run.near = await openHub(run, { home, network, limits: hubLimits, loads, onLimit: () => visit?.askNow(), log: line => log(`run ${run.id}: ${line}`) })
    const known = home.readSources()
    if (!Object.hasOwn(known, run.source)) throw Object.assign(new Error('This AI address is no longer on this computer. Add it again there, or send the job to another account.'), { reason: 'source_missing' })
    if ((known[run.source].agent ?? 'claude') !== run.agent) throw Object.assign(new Error('Legan can’t use this AI address for this work.'), { reason: 'source_unsupported' })
    const source = openSource(known[run.source], { sources: home.sources, agent: run.agent, loads, home })
    hide(source.secrets)
    return source
  }

  const undoubted = run => run.source || run.hub ? null : accounts.steady(run.agent, AbortSignal.any([run.work.signal, lifetime.signal]))

  async function askAccount(run) {
    await undoubted(run)
    if (run.work.signal.aborted) return {}
    return accounts.before(run.agent, run.signIn, run.work.signal, { address: !!(run.source || run.hub) })
  }

  const modelOf = run => run.model ?? run.near?.model ?? null

  function agentEnded(run, error, source) {
    if (run.hub) return error === null ? null : run.near?.end(error) ?? null
    if (!source) return accounts.ended(run.agent, error)
    return error !== null && (source.refused() || signInRefused(run.agent, error) || /API Error: 403\b|unexpected status 403\b/.test(error)) ? { error: 'The AI address refused its key. Check the key on that computer, then try again.', reason: 'source_refused' } : null
  }

  async function signInProblem(run) {
    if (sharedStarter(run.job)) return null
    const { agent, signIn, source, hub, work } = run
    await undoubted(run)
    return await accounts.problem(agent, signIn, work.signal) ?? (agent === 'claude' && !source && !hub ? buildSignInProblem({ command: commands[agent], home, sent: signIn }) : null)
  }

  function agentFor(run, source) {
    const { agent, job } = run
    const starter = sharedStarter(job)
    const start = options => localAgent({ commands, sandboxed: !blocked && job.action === 'build', killGraceMs, source, refusalIn: keyCheck(run), onKept: keptBy(run), ...(starter && { shared: { home, starter } }) })(options)
    const runLocal = async options => {
      const problem = await signInProblem(run)
      if (problem) throw Object.assign(new Error(problem.error), { reason: problem.reason })
      return start(options)
    }
    const limited = ended => needsAgentHere(run) && !source ? limitNow(agent, { command: commands[agent], home, signal: run.work.signal }) : ended.limit
    if (!job.proxy) return { runAgent: run.near?.during(runLocal) ?? runLocal, limited, onLimits: source ? undefined : accounts.hears(agent), agentEnded: error => agentEnded(run, error, source) }
    return {
      onLimits: needsAgentHere(run) ? accounts.hears(agent) : undefined,
      runAgent: proxiedAgent({ api, proxy: job.proxy, signedIn, runLocal, onAway: job.action === 'build' ? files => leftovers.away(run.id, files) : undefined, ...network }),
      limited,
      agentEnded: needsAgentHere(run) ? error => accounts.ended(agent, error) : error => signInRefused(agent, error)
        ? { error: `The ${AGENTS[agent].name} sign-in on the computer with the account has expired. To sign in again, run this on that computer: ${ANYWHERE} account login ${agent}`, reason: 'account_expired' }
        : null,
    }
  }

  async function work(run) {
    if (computerMode === 'shared') {
      const problem = sharedRefusal(run, await sandbox.problem())
      if (problem) throw new WorkError(problem.reason, problem.error)
      await factoryAccess(run)()
    }
    if (run.job.action === 'deliver' || run.job.action === 'feedback' || run.job.action === 'issues') return deliverJob(run)
    if (run.job.action === 'compare') return compareJob(run)
    blocked = await sandbox.problem()
    if (run.job.action === 'checks') {
      dispatch(run, { type: 'spawned' })
      return (run.job.order ? checkAttempt : tryChecks)(run.job, buildContext(run))
    }
    const { agent, prompt, job } = run
    const refusal = needsAgentHere(run) && (buildProblem({ agent, version: agents.find(a => a.id === agent)?.version, commands: !blocked, notArranged: blocked && sandbox.arrangedState?.()?.problem === blocked ? blocked : null }) ?? await signInProblem(run))
    if (refusal) throw Object.assign(new Error(refusal.error), { reason: refusal.reason })
    const source = await sourceOf(run)
    if (job.order) leftovers.instead(job.order)
    const does = job.action === 'test' ? testAttempt : build
    return does(job, {
      ...buildContext(run), agent, model: modelOf(run), prompt, limitMs: buildMs, ...agentFor(run, source),
      onAgent(facts) {
        if (facts) leftovers.begin(run, facts.dir, { repository: job.repository, key: job.key, attempt: job.attempt, title: job.title, resolve: job.onto?.resolve, base: facts.base, start: facts.start, branch: facts.branch, order: job.order, apart: !!job.proxy?.address, ...(job.shared && { shared: job.shared }) })
        dispatch(run, { type: 'spawned' })
      },
      onEnded(over) {
        run.settled = Promise.withResolvers()
        if (!runs.has(run.id)) run.settled.resolve()
        void leftovers.take({ id: run.id, ended: Promise.race([run.settled.promise, closing.promise]), contextOf: leftContext, ...over })
      },
      onDone: () => dispatch(run, { type: 'finished' }),
      onSpent: event => { run.spent = spentAt(event) },
      saved: event => delivered(run, event),
      onBuilt: built => { run.built = redactAll(built, secrets); leftovers.saved(run.id, built.head); save(run) },
    }).finally(() => source?.close())
  }

  async function compareJob(run) {
    dispatch(run, { type: 'spawned' })
    const context = buildContext(run)
    await mayBuild(run.job, context)
    return compareResults(run.job, context)
  }

  function buildContext(run) {
    const repos = home.readRepos()
    const starter = sharedStarter(run.job)
    return {
      id: run.id, home, version, blocked, secrets, signal: run.work.signal, transfers, checkMs: buildCheckMs, compareFetchMs, contained: starter ? (command, options) => contained(command, { ...options, shared: true }) : sandbox.contained,
      repos, repo: repos.find(repo => repo.key === run.job.repository), commands, codex: commands.codex,
      ...(starter && { shared: starter, sharedCode: sharedCode(home, starter, run.job.repository), sharedProgram: commands[run.agent] }),
      checkAccess: factoryAccess(run), onKept: keptBy(run), sandboxProblem: () => sandbox.problem(),
      emit: event => emit(run, event), log: line => log(`run ${run.id}: ${line}`),
      askCode: () => retrying(run, () => api.codeFor(run.id, run.leaseToken, run.work.signal)), getCode: options => getCommit({ api, ...network, ...options }),
      send: (path, full) => retrying(run, () => sendFile(run, { path, full })),
      pictures: run.inputs, fetchPicture: (input, folder, name) => retrying(run, async () => writeInput(await api.input(run.id, input.fileId, run.work.signal), folder, name, promised(input))),
    }
  }

  async function finishBuilt(run, left = 0) {
    run.spent = spentAt({ ...run.built, type: 'done' })
    blocked = await sandbox.problem()
    if (state.sharedComputer || sharedStarter(run.job)) {
      const starter = sharedStarter(run.job)
      if (computerMode !== 'shared' || !starter || blocked) throw new WorkError('shared_sandbox', 'Legan can’t safely restart the checks on this shared computer.')
      await factoryAccess(run)()
    }
    return checkAgain(run.built, { ...buildContext(run), left })
  }

  async function leftContext({ repository, shared }) {
    const repo = home.readRepos().find(({ key }) => key === repository)
    if (shared) {
      const starter = sharedStarter({ shared })
      if (!starter || computerMode !== 'shared' || await sandbox.problem()) return { repo: null }
      return { repo, contain: (command, options) => contained(command, { ...options, shared: true }), secrets, identity: LEGAN, code: sharedCode(home, starter, repository) }
    }
    return { repo, contain: await sandbox.problem() ? uncontained : sandbox.contained, secrets, identity: repo && await identity(repo) }
  }

  const sweepLeft = () => leftovers.sweep({ active: id => runs.has(id) || [...jobs].some(run => run.id === id), contextOf: leftContext })

  function busy() {
    const working = [...runs.values()].filter(run => run.state !== 'settling')
    return [...new Set([...working, ...jobs, ...saving])].map(run => `${run.id} (${runs.has(run.id) ? run.state : 'ending'})`).concat(leftovers.doing().filter(([id]) => !runs.has(id)).map(([id, does]) => `${id} (${does})`), host.doing(), hubRequests.working().length ? 'a change of the hub that was asked for in Legan' : [], hubRequests.signingIn() ? 'a sign-in to Tailscale that was asked for in Legan' : [])
  }

  function jobEnded(run, event) {
    if (lifetime.signal.aborted) return
    if (event.type === 'done') leftovers.forget(run.id)
    if (run.state === 'stopping') return dispatch(run, { type: 'closed' })
    if (JOB_ENDS[run.state]) dispatch(run, { type: JOB_ENDS[run.state], event, error: event.error, reason: event.reason })
  }

  function jobFailed(run, error) {
    if (error instanceof Revoked || error instanceof LeaseLost) return handleError(run, error)
    jobEnded(run, { ...error.extra, type: 'failed', error: error.message, ...(error.reason && { reason: error.reason }) })
  }

  const preparing = run => run.state === 'preparing' && !lifetime.signal.aborted

  async function startAsk(run) {
    await run.after
    if (!preparing(run)) return
    if (!existsSync(run.cwd)) return dispatch(run, { type: 'fail', error: 'The folder of this chat is no longer on this computer, so Legan couldn’t answer from a copy of it.', reason: 'conversation_gone' })
    run.checked = askAccount(run)
    run.checked.catch(() => {})
    await spawnAgent(run)
  }

  async function start(run) {
    if (run.job) return startJob(run)
    if (run.ask) return startAsk(run)
    try {
      await run.after
      if (!preparing(run)) return
      run.checked = askAccount(run)
      run.checked.catch(() => {})
      await mkdir(run.cwd, { recursive: true })
      if (run.chat && run.state !== 'preparing') return removeChatFolder(run)
      if (!preparing(run)) return
      const targets = new Map()
      for (const input of run.inputs) {
        const target = inside(run.cwd, input?.path)
        if (!target || typeof input.fileId !== 'string') throw new Refused(400, 'bad_input', 'The run names an input file outside its folder.')
        targets.delete(target)
        targets.set(target, input)
      }
      const got = await inOrder([...targets], transfers, async ([target, input]) => {
        const name = relative(run.cwd, target).split(sep).join('/')
        const expected = promised(input)
        if (expected && await holds(run.cwd, name, expected)) {
          known(run.folder)[name] = expected.sha
          return { name, size: expected.size, kept: true }
        }
        const saved = await retrying(run, async () => writeInput(await api.input(run.id, input.fileId, run.work.signal), run.cwd, name, expected))
        if (!preparing(run)) return null
        known(run.folder)[name] = saved.sha
        return { name, size: saved.size }
      }, run.work.signal)
      if (!preparing(run)) return
      for (const { name, size, kept } of got) log(`run ${run.id}: ${kept ? 'already has' : 'got'} ${name} (${size} bytes)`)
    } catch (error) {
      if (error instanceof Revoked || error instanceof LeaseLost) return handleError(run, error)
      if (preparing(run)) dispatch(run, { type: 'fail', error: `Couldn't get the input files: ${error.message}` })
      return
    }
    if (run.closed) await readRepository(run)
    if (!preparing(run)) return
    await forgetCheck(run.cwd).catch(error => log(`run ${run.id}: ${error.message}`))
    if (preparing(run)) await spawnAgent(run)
  }

  function markCopy(folder, copy) {
    known(folder)
    if (copy) state.folders[folder].copy = true
    else delete state.folders[folder].copy
    snapshot()
  }

  function removeCopy(run) {
    const { folder, cwd, copying } = run
    run.copying = null
    run.fileIndex = null
    const removed = Promise.resolve(copying).catch(() => {}).then(() => dropCopy(cwd)).then(() => markCopy(folder, false)).catch(error => log(`${folder}: couldn't remove its copy of the repository: ${error.message}`))
      .finally(() => { if (copies.get(folder) === removed) copies.delete(folder) })
    copies.set(folder, removed)
  }

  async function readRepository(run) {
    await copies.get(run.folder)
    if (!preparing(run)) return
    const repo = run.read && home.readRepos().find(({ key }) => key === run.read)
    try {
      await dropCopy(run.cwd)
      if (!run.read) return
      if (!repo) return void (run.seen = { repository: run.read, reason: 'not_ready' })
      if (!preparing(run)) return
      markCopy(run.folder, true)
      run.copying = copyRepository(repo, run.cwd, {
        signal: run.work.signal, log, fetched, onIndex: index => { run.fileIndex = index },
      })
      run.seen = { repository: run.read, ...await run.copying }
    } catch (error) {
      if (!preparing(run)) return
      log(`run ${run.id}: no copy of ${run.read ?? 'a repository'}: ${error.message}`)
      if (run.read) run.seen = { repository: run.read, reason: error.reason ?? 'failed' }
    }
  }

  function goOn(run, before) {
    if (!before.fallback) log(`run ${run.id}: ${AGENTS[run.agent].name} is started again, because its sign-in ran out or was refused.`)
    run.goneOn = true
    run.stop = () => queueMicrotask(() => {
      run.work.abort()
      dispatch(run, { type: 'closed' })
    })
    run.checked = askAccount(run)
    run.checked.catch(() => {})
    return spawnAgent(run, before)
  }

  async function spawnAgent(run, before = null) {
    const { name, args, promptOf = text => text, parser, defaultModel, stopSignal, envOf, reachOf, settles, endsAfterFailure, unheld, goesOn, useOf, shutOut, saidAtLast, usualModel, silentMs: mostSilentMs, open } = AGENTS[run.agent]
    const going = () => before ? run.state === 'running' && !lifetime.signal.aborted : preparing(run)
    const again = before?.heard ? before : null
    const sessionId = again ? before.sessionId : run.resumeSessionId
    const fork = run.ask === 'fork'
    const { windowsSandbox, version } = agents.find(a => a.id === run.agent) ?? {}
    const elsewhere = !!(run.source || run.hub)
    let usual = null
    let reach
    let kept
    const door = openDoor(run)
    try {
      const { problem, kept: found } = await run.checked
      kept = found
      if (lifetime.signal.aborted) return
      if (problem && before && !before.fallback) return going() && dispatch(run, { type: 'fail', ...(problem.reason === 'agent_missing' ? problem : problem.reason === 'account_signed_out' ? { ...before.refused ? goesOn.refusal : goesOn.failure, reason: problem.reason } : grokChanged({ mark: problem.reason === 'account_changed' })) })
      if (problem) return going() && dispatch(run, { type: 'fail', ...problem })
      if (run.ask === 'again' && await goneOnIn(run.agent, sessionId, talkCopies.at(run.agent, sessionId))) {
        talkCopies.forget(run.agent, sessionId)
        snapshot()
        return going() && dispatch(run, { type: 'fail', ...NOT_A_COPY })
      }
      if (!elsewhere) usual = usualModel?.(commands[run.agent]) ?? null
      if (usualModel && elsewhere && !modelOf(run)) return going() && dispatch(run, { type: 'fail', error: `${name} needs the name of a model for this AI address, so the work didn’t start. Choose a model, then try again.`, reason: 'model' })
      reach = await reachOf({ ...(before && { newSession: before.sessionId }), command: commands[run.agent], cwd: run.cwd, sessionId, prompt: run.prompt + copyNote(run.seen), model: modelOf(run) ?? usual, web: run.web, closed: run.closed, chat: run.chat, fork, given: door && { ...givenTools(run), answers: door.answers }, noSkills: run.noSkills, signal: run.work.signal })
      if (reach.missedSkills) log(`run ${run.id}: not every folder with ${name} skills could be read (${reach.missedSkills}). The skills that the request names are off.`)
    } catch (error) {
      return going() && dispatch(run, { type: 'fail', ...(error.reason ? { error: error.message, reason: error.reason } : { error: `Couldn't start ${name}: ${shownWords(error.message)}` }) })
    } finally { if (!reach) door?.close() }
    const { temp } = reach
    const found = toolsFor(run, door, reach)
    const tools = found?.off ? null : found
    if (tools) door.ask()
    if (found?.off) log(`run ${run.id}: ${name} works without the tools of Legan, because ${WHY_NOT[found.off]}.`)
    let source = null
    let outer = null
    let unwatch = () => {}
    let ended = false
    let hearEnded = () => {}
    const drop = () => {
      unwatch()
      door?.close()
      source?.close()
      outer?.close()
      if (reach.close) return reach.close()
      return temp && removeReal(temp).catch(error => log(`run ${run.id}: ${error.message}`))
    }
    if (!going()) return drop()
    const refusal = runProblem({ agent: run.agent, version, cwd: run.cwd, chat: run.chat, ...reach })
    if (refusal) {
      void drop()
      return dispatch(run, { type: 'fail', error: refusal })
    }
    await run.heard.promise
    if (!going()) return drop()
    try {
      source = await sourceOf(run)
    } catch (error) {
      void drop()
      return going() && dispatch(run, { type: 'fail', error: error.message, reason: error.reason })
    }
    const changed = run.outside && await changedVersion({ agent: run.agent, allowed: run.allowed, command: commands[run.agent], cwd: run.cwd, signal: run.work.signal })
    if (!going()) return drop()
    if (changed) {
      void drop()
      void lookNow()
      return dispatch(run, { type: 'fail', error: changed })
    }
    const model = modelOf(run) ?? usual ?? defaultModel
    let launched
    let profile
    const began = Promise.withResolvers()
    const since = clock()
    const last = goesOn && !run.chat && !run.ask ? goesOn.lastAsked(reach.env?.GROK_HOME, sessionId) : null
    try {
      if (tools?.opens) await door.open(tools.opens)
      if (!going()) return drop()
      if (run.opens && !await canOpen(run, commands[run.agent], reach, agents.find(a => a.id === run.agent))) {
        run.opens = false
        run.toSay.clear()
      }
      if (!going()) return drop()
      const given = [...args({ opens: run.opens, model, sessionId, windowsSandbox, tools, closed: run.closed, chat: run.chat, web: run.web, source, fork, ...reach }), ...(run.opens ? open.args : [])]
      if (run.opens) profile = open.profileOf?.(given)
      const env = { ...(source ? source.env(reach.env ?? process.env) : reach.env ?? process.env), ...envOf?.(), ...tools?.env, ...(temp && { TMPDIR: temp, ...(WINDOWS && { TEMP: temp, TMP: temp }) }) }
      if (reach.place) {
        if (source) throw Object.assign(new Error('Legan can’t use this AI address for this work.'), { reason: 'source_unsupported' })
        outer = await wall({ args: given, env, ...reach.place, ...(tools && { tools: door }), onSignInEnded() { ended = true; hearEnded() } })
        if (!going()) return drop()
      }
      const start = outer?.start ?? { file: commands[run.agent], args: given, cwd: run.cwd, env }
      launched = startKept(start.file, start.args, { cwd: start.cwd, stopSignal: stopSignal ?? 'SIGTERM', graceMs: killGraceMs, onKept(record) { source?.usedBy(record.child.pid); door?.usedBy(record.child.pid); keptBy(run)(record); began.resolve() }, env: start.env, ...(reach.clears && { clears: reach.clears }), ...(useOf && !source && { use: useOf('run', useWaitMs) }) })
    } catch (error) {
      void drop()
      return dispatch(run, { type: 'fail', ...(error.reason ? { error: error.message, reason: error.reason } : { error: `Couldn't start ${name}: ${shownWords(error.message)}` }) })
    }
    if (!launched) void drop()
    if (!launched) return dispatch(run, { type: 'fail', error: `Couldn't start ${name}: it isn't installed on this computer in a way Legan can start.` })
    if (useOf && !source) {
      const leave = () => launched.stop()
      run.work.signal.addEventListener('abort', leave, { once: true })
      if (run.work.signal.aborted) leave()
      const busy = await Promise.race([began.promise, launched.closed.then(end => end.busy)])
      run.work.signal.removeEventListener('abort', leave)
      if (busy || !going()) {
        launched.stop()
        await launched.closed
        await drop()
        return going() && dispatch(run, { type: 'fail', ...grokUnnamed(isBusy(busy) ? 'busy' : 'unclear') })
      }
    }
    const { child, identity: command, stop } = launched
    Object.assign(run, { child, stop, over: launched.closed, ...(command && { pid: child.pid, command }) })
    if (before) save(run, true)
    else dispatch(run, { type: 'spawned' })
    const parse = parser({ cwd: run.cwd, streams: run.streams, model, secrets, sessionId: fork ? reach.newSession : sessionId ?? reach.newSession, source: !!source, ...(before && { before }) })
    run.rest = parse.rest
    const named = event => event.type === 'started' ? { ...event, ...(!event.model && model && { model }), ...(run.seen && { read: run.seen }), ...(run.opens && { opens: true }), ...(found?.off && { toolsOff: found.off }) } : event
    const isTheCopy = id => fork && !reach.newSession ? madeSince(id, since) : id === (fork ? reach.newSession : sessionId)
    const ending = createEnding(source ? undefined : accounts.hears(run.agent))
    let stderr = ''
    let differs = null
    let lingering = null
    let held = null
    let cut = null
    let silent = 0
    let halfway = null
    const results = []
    let isNamed = false
    const quietMs = mostSilentMs && (silentMs ?? mostSilentMs)
    const everyMs = quietMs / 60
    let looked = performance.now()
    const listening = quietMs ? setInterval(() => {
      const now = performance.now()
      silent = parse.working() ? 0 : silent + Math.min(now - looked, 2 * everyMs)
      looked = now
      if (silent < quietMs || differs || cut || run.state !== 'running') return
      differs = { error: `${name} gave no sign of work for ${Math.round(quietMs / 60000)} minutes, so Legan ended this work. If it changed files, they were not sent. Start the work again.` }
      kill(run)
    }, everyMs) : null
    listening?.unref()
    function signInEnded() {
      if (differs || cut || parse.working() || ending.outcome || run.state !== 'running') return
      cutHere()
      kill(run)
    }
    function cutHere(refused = false) {
      outer?.close()
      const soFar = parse.soFar()
      if (run.goneOn || run.ask || (run.chat && soFar.stepped)) {
        differs = refused ? goesOn.refusal : goesOn.failure
        return
      }
      cut = { ...soFar, told: !!run.sessionId, sessionId: sessionId ?? reach.newSession, refused }
      sendRest(run)
    }
    let moved = false
    const account = accounts.during(run.agent, kept, found => {
      if (differs || cut || run.state !== 'running') return
      differs = found
      moved = true
      kill(run)
    })
    unwatch = account.stop
    async function nameAgain() {
      const over = new AbortController()
      run.stop = () => over.abort()
      await account.certain(AbortSignal.any([over.signal, lifetime.signal]))
    }
    hearEnded = signInEnded
    if (ended) signInEnded()
    function took(event) {
      if (results.length) Object.assign(event, wholeOf(event === halfway ? results : [...results, event]))
      if (!ending.take(event)) return false
      const { outcome } = ending
      if (event === outcome) {
        run.spent = spentAt(event)
        if (event.type === 'done') account.hold()
        if (endsAfterFailure && event.type === 'failed') lingering = setTimeout(kill, failedEndsMs, run)
        if (run.state === 'stopping' && run.agent === 'claude' && !WINDOWS && !run.checking && !run.messages.size) {
          saving.add(run)
          run.work.abort()
          dispatch(run, { type: 'closed' })
        }
      }
      if (outcome?.type === 'done' && !run.overdue) clearTimeout(run.checkTimer)
      if (outcome?.type === 'done' && !questionOf(outcome.text) && run.agent === 'claude' && !run.ask && run.state === 'running') run.early ??= uploadEarly(run)
      return true
    }
    function goesOnAfter(event) {
      if (event.type === 'done') answered(run)
      if (!run.input || run.state !== 'running' || (event.type !== 'done' && event.type !== 'failed') || run.input.ended() === 'over') return false
      if (event.type === 'failed' || questionOf(event.text)) {
        kill(run)
        return false
      }
      halfway = event
      results.push(event)
      run.spent = spentOf(wholeOf(results))
      save(run, true)
      return true
    }
    if (run.opens) {
      run.input = (open.create ?? openInput)({
        cwd: reach.task ?? run.cwd, model, sessionId, version, profile, readOnly: run.closed, source: source?.codexRoute,
        onTimeout: () => kill(run), onFallback: () => stop(),
        stdin: child.stdin, words: open, onOver: () => took(halfway), onWrite: (uuid, id) => wrote(run, uuid, id),
        onState(id, state) {
          if (state === 'read') halfway = null
          tellMessage(run, id, state)
        },
      })
      for (const [id, text] of run.toSay) say(run, id, text)
      run.toSay.clear()
    }
    const differsIn = keyCheck(run)
    readJsonLines(child.stdout, line => {
      silent = 0
      const normalized = run.input?.hear(line)
      if (normalized === null) return
      line = normalized ?? line
      if (differs || cut) return
      differs = differsIn(line)
      if (differs) return kill(run)
      if (source?.refuses(line)) kill(run)
      const events = parse(line)
      if (goesOn && !source && !ending.outcome && run.state === 'running' && parse.refused()) {
        lingering = setTimeout(kill, failedEndsMs, run)
        accounts.ended(run.agent, events.find(({ type }) => type === 'failed').error)
        for (const event of events) if (event.type !== 'failed' && event.type !== 'started') emit(run, event)
        return cutHere(true)
      }
      const answered = settles && events.find(({ type }) => type === 'done')?.text
      held ??= events.find(({ type, text }) => answered && type === 'text' && text === answered) ?? null
      for (const event of events) {
        if (event === held) continue
        if (goesOnAfter(event) || took(event)) continue
        if (event.type === 'started') {
          if (run.ask && !isTheCopy(event.sessionId)) {
            differs = NOT_COPIED
            return kill(run)
          }
          run.sessionId = event.sessionId
          if (run.messages.size) save(run, true)
          if (run.ask) {
            talkCopies.use(run.agent, run.sessionId)
            snapshot()
          }
        }
        if (event.type === 'started' && (before?.told || isNamed)) continue
        isNamed ||= run.opens && event.type === 'started'
        const shown = watchCheck(run, named(event))
        if (shown) emit(run, shown)
      }
      if (ended) signInEnded()
    })
    let told = ''
    child.stderr.on('data', chunk => {
      stderr = hiding(child, secrets).tail(chunk, 2000)
      if (!unheld || differs) return
      told += chunk
      if (unheld.words.test(told)) {
        differs = unheld.failure
        kill(run)
      }
      told = told.slice(told.lastIndexOf('\n') + 1).slice(0, 2000)
    })
    const said = promptOf(promptWith(again ? goesOn.prompt : reach.request ?? run.prompt + copyNote(run.seen), found, run.tools?.search))
    const give = () => run.input ? run.input.first(said) : child.stdin.end(said)
    const hand = () => { if (!differs && !cut && run.state === 'running') give() }
    if (account.doubts()) void account.certain().then(hand)
    else give()
    run.near?.gone.addEventListener('abort', () => { if (run.state === 'running' && ending.outcome?.type !== 'done') kill(run) })
    void launched.closed.then(async ({ code, signal, error, left }) => {
      if (signal && AGENTS[run.agent].signalDiagnostic && !ending.outcome) {
        stderr = AGENTS[run.agent].signalDiagnostic(stderr)
        code ??= signal
      }
      clearTimeout(lingering)
      clearInterval(listening)
      if (run.ask && !left && talkCopies.has(run.agent, run.sessionId)) {
        talkCopies.use(run.agent, run.sessionId)
        snapshot()
      }
      if (halfway && !ending.outcome && !differs) took(halfway)
      run.input?.close()
      if (run.input?.preparing && !left && !differs && !run.work.signal.aborted && run.state === 'running' && !lifetime.signal.aborted) {
        run.opens = false
        run.input = null
        run.toSay.clear()
        for (const [id, message] of run.messages) if (message.state === 'taken') tellMessage(run, id, 'late')
        await drop()
        if (run.state === 'running') return goOn(run, { fallback: true })
        run.work.abort()
        return dispatch(run, { type: 'closed' })
      }
      if (run.opens) await learnRead(run)
      if (!differs && !cut && run.state === 'running' && account.doubts()) await nameAgain()
      const request = cut && !run.chat && run.state === 'running' ? goesOn.requestIs({ home: reach.env?.GROK_HOME, last, said, resumed: !!sessionId, ...cut }) : 'missing'
      if (request === 'unclear') differs = goesOn.unclear
      else if (cut && run.state === 'running' && !lifetime.signal.aborted) {
        await drop()
        if (run.state === 'running') return goOn(run, { ...cut, heard: request === 'there' })
        run.work.abort()
        return dispatch(run, { type: 'closed' })
      }
      const settled = settles?.({ outcome: ending.outcome, parse, reach, sessionId: run.sessionId, source: !!source, since })
      if (held && !moved && account.same()) emit(run, { ...held, text: settled ?? held.text })
      const dropped = drop()
      if (reach.close) await dropped
      if (saving.delete(run)) {
        if (run.copying) removeCopy(run)
        if (!run.pending.length) dispatch(run, { type: 'acked' })
      }
      if (run.near) await run.near.close()
      if (left) log(`run ${run.id}: ${left} of the processes that ${name} started could not be ended.`)
      if (error) return dispatch(run, run.state === 'stopping' ? { type: 'closed' } : { type: 'fail', error: `Couldn't start ${name}: ${shownWords(error)}` })
      if (moved && run.state === 'running' && ending.outcome?.type === 'done') differs = grokHeld(differs, (run.ask ? null : await changedFiles(run.cwd, known(run.folder)).catch(() => null))?.changed.map(({ path }) => path) ?? [], !run.chat && (Object.hasOwn(known(run.folder), REPORT_FILE) ? 'changed' : 'saved'))
      if (differs && run.state === 'running') return dispatch(run, { type: 'fail', ...differs })
      if (!run.check || (ending.outcome?.type === 'done' && !run.overdue && run.state === 'running')) return closed(code)
      return closedInCheck(code)
    })
    async function closedInCheck(code) {
      run.reportOpen?.resolve(false)
      await Promise.race([run.check, ...(run.state === 'stopping' ? [sleep(draftWaitMs)] : [])])
      run.checkReply = await checkReply(run.cwd, run.checkMarker, secrets)
      closed(code)
    }
    async function closed(code, limit) {
      const { outcome } = ending
      clearTimeout(run.checkTimer)
      if (lifetime.signal.aborted) return
      if (run.state === 'stopping') {
        run.work.abort()
        return dispatch(run, { type: 'closed' })
      }
      if (run.state !== 'running') return
      if (outcome?.type === 'done' && !run.overdue) {
        agentEnded(run, null, source)
        const question = run.ask ? null : questionOf(outcome.text)
        const asked = { type: 'question', text: question }
        if (question && !run.seen?.commit) return dispatch(run, { type: 'ended', event: asked })
        run.outcome = question ? asked : outcome
        if (shutOut && !run.chat && !run.closed && parse.shutOut()) run.unwritten = shutOut
        return dispatch(run, { type: 'finished' })
      }
      const last = run.input?.problem ?? stderr.trim().split('\n').at(-1)
      const raw = parse.trouble?.() ?? (saidAtLast && !outcome && last ? last : null)
      if (raw && limit === undefined) log(`run ${run.id}: ${name} ended with an error: ${errorLine(raw, { secrets, home: home.home })}`)
      const shown = !outcome && raw && saidAtLast(raw, !!source)
      const error = ((!outcome?.reason || outcome.reason === 'source_unreachable') && outer?.trouble?.()) || (outcome?.error ?? (shown?.error || last || `${name} exited with code ${code} before it finished.`))
      const refused = agentEnded(run, raw ?? error, source)
      if (run.draft) return deliverDraft(run)
      run.gone = conversationGone(run.resumeSessionId, `${raw ?? outcome?.error ?? ''}\n${stderr}`)
      const known = run.gone || run.overdue || refused || outcome?.reason || shown?.reason
      if (!known && limit === undefined) return closed(code, ending.limit ?? (source ? null : await limitNow(run.agent, { command: commands[run.agent], home, signal: (run.asking = new AbortController()).signal })))
      dispatch(run, { type: 'ended', event: { ...outcome, type: 'failed', ...(shown?.reason && { reason: shown.reason, ...(shown.limit && { limit: shown.limit }) }), error: run.overdue ? checkWords(run).notSent : saidAtLast ? error : shownWords(error), ...limitFields(limit), ...refused, ...(run.gone && { reason: 'conversation_gone' }) } })
    }
  }

  function watchCheck(run, event) {
    if (run.ask) return event
    const marker = event.type === 'step' && Object.keys(CHECKS).find(file => event.label.endsWith(file))
    if (marker) {
      run.checkStep = { id: event.id, marker }
      if (marker === CHECK_FILE && run.reportWritten) startCheck(run, event, marker)
    }
    if (run.checkStep && event.id === run.checkStep.id) {
      const { marker: written } = run.checkStep
      if (event.type === 'stepDone' && event.ok) {
        if (written === DECK_CHECK_FILE && run.deckSteps?.size) run.deckWaits = event
        else startCheck(run, event, written)
      }
      return null
    }
    if (event.type === 'step' && event.tool?.startsWith('mcp__legan__')) (run.deckSteps ??= new Set()).add(event.id)
    if (event.type === 'stepDone' && run.deckSteps?.delete(event.id) && !run.deckSteps.size && run.deckWaits) startCheck(run, run.deckWaits, DECK_CHECK_FILE)
    if (event.type === 'step' && WRITES.has(event.tool) && event.label.endsWith(` ${REPORT_FILE}`)) {
      run.reportSteps ??= new Set()
      run.reportSteps.add(event.id)
      run.reportWritten = false
      run.reportOpen ??= Promise.withResolvers()
    }
    if (event.type === 'stepDone' && run.reportSteps?.delete(event.id) && !run.reportSteps.size) {
      run.reportWritten = event.ok
      run.reportOpen.resolve(true)
      run.reportOpen = null
    }
    return event
  }

  function startCheck(run, event, marker) {
    run.checks ??= new Set()
    if (run.checks.has(marker)) return
    run.checks.add(marker)
    run.checking = (run.checking ?? 0) + 1
    run.check = (run.check ?? Promise.resolve()).then(() => showCheck(run, event, marker)).finally(() => { run.checking-- })
  }

  async function showCheck(run, { id, tool }, marker) {
    if (!(await beginCheck(run, marker)) || run.state !== 'running') return
    const shown = { id, label: CHECKS[run.checkMarker].shown, detail: '' }
    emit(run, { type: 'step', tool: tool ?? 'Write', ...shown })
    emit(run, { type: 'stepDone', ok: true, ...shown })
  }

  async function beginCheck(run, marker) {
    run.checkMarker = marker
    clearTimeout(run.checkTimer)
    run.checkTimer = setTimeout(() => {
      if (run.state !== 'running') return
      log(`run ${run.id}: the check took over ${Math.round(checkMs / 1000)} s, so the result goes out as it was.`)
      run.overdue = true
      kill(run)
    }, checkMs)
    const save = async report => {
      const copy = readDraft(run.cwd, report)
      const { fileId } = await retrying(run, () => sendFile(run, copy, true))
      return { fileId, path: copy.path }
    }
    try {
      if (marker === DECK_CHECK_FILE) {
        const note = await save(false)
        run.draft ??= note
      }
      if (run.checks.has(CHECK_FILE)) {
        if (!((await run.reportOpen?.promise) ?? true)) return false
        run.draft = await save(true)
      }
      return true
    } catch (error) {
      if (run.work.signal.aborted) return false
      if (error instanceof Revoked || error instanceof LeaseLost) {
        handleError(run, error)
        return false
      }
      log(`run ${run.id}: couldn't keep the draft: ${error.message}`)
      return false
    }
  }

  const deliverDraft = run => {
    run.names = [run.draft.path]
    return dispatch(run, { type: 'ended', event: { type: 'done', text: run.checkReply || checkWords(run).unchecked, files: [run.draft.fileId], unchecked: true, ...run.spent } })
  }

  const sendFile = (run, file, draft, signal) => api.artifact(run.id, run.leaseToken, file.path, file.bytes ?? file.full ?? file, file.sha, AbortSignal.any([run.work.signal, lifetime.signal, ...(signal ? [signal] : [])]), draft)

  const sendResult = (run, { path, sha }, signal) => withResult(run.cwd, path, file => sendFile(run, { ...file, path, sha }, false, signal))

  async function uploadEarly(run) {
    const sent = new Map()
    try {
      const { changed } = await changedFiles(run.cwd, known(run.folder), hashes(run.folder), run.closed ? COPY_FOLDER : null)
      await inOrder(changed, transfers, async file => {
        const { fileId, sha256 } = await run.files?.before(file.path, file.sha) ?? await sendResult(run, file)
        sent.set(file.path, { sha: sha256 ?? file.sha, fileId })
      }, run.work.signal)
    } catch (error) {
      if ((error instanceof Revoked || error instanceof LeaseLost) && run.state === 'running') handleError(run, error)
    }
    return sent
  }

  async function filesNamed(run) {
    const { commit, repository } = run.seen ?? {}
    const repo = commit && home.readRepos().find(({ key }) => key === repository)
    if (!repo) return null
    try {
      const { files } = await api.names(run.id, run.leaseToken, run.work.signal)
      return files.length ? { read: { files: await lookUp(repo, commit, files, { signal: run.work.signal, index: run.fileIndex }) } } : null
    } catch (error) {
      log(`run ${run.id}: the files that it named were not looked up: ${error.message}`)
      return null
    }
  }

  async function upload(run) {
    if (run.job) return
    if (run.ask) return dispatch(run, { type: 'uploaded', event: { ...run.outcome, files: [] } })
    try {
      const early = await run.early
      if (run.state !== 'uploading') return
      const read = await filesNamed(run)
      if (run.state !== 'uploading') return
      if (run.outcome.type === 'question') return dispatch(run, { type: 'uploaded', event: { ...run.outcome, ...read } })
      const { changed, skipped, notReal, cache } = await changedFiles(run.cwd, known(run.folder), hashes(run.folder), run.closed ? COPY_FOLDER : null)
      state.folders[run.folder].stat = cache
      let reused = 0
      const files = await inOrder(changed, transfers, async file => {
        const first = early?.get(file.path)?.sha === file.sha ? early.get(file.path) : await run.files?.before(file.path, file.sha)
        if (first) {
          reused++
          run.sent[file.path] = file.sha
          return first.fileId
        }
        const sent = await retrying(run, () => sendResult(run, file))
        if (run.state === 'uploading') run.sent[file.path] = sent.sha256 ?? file.sha
        return sent.fileId
      }, run.work.signal)
      if (run.state !== 'uploading') return
      for (const file of changed) log(`run ${run.id}: sent ${file.path} (${file.size} bytes)`)
      for (const path of skipped) log(`run ${run.id}: ${path} is over 50 MB, so it stays on this computer.`)
      for (const path of notReal) log(`run ${run.id}: ${path} is not a plain file of its own, so it stays on this computer.`)
      if (reused) log(`run ${run.id}: ${reused} of ${changed.length} files went up before the agent had closed.`)
      run.names = changed.map(({ path }) => path)
      if (run.unwritten && !changed.length && !skipped.length) {
        const { text: _text, ...spent } = run.outcome
        return dispatch(run, { type: 'uploaded', event: { ...spent, type: 'failed', error: run.unwritten } })
      }
      dispatch(run, { type: 'uploaded', event: { ...run.outcome, files, ...read } })
    } catch (error) {
      if (error instanceof Revoked || error instanceof LeaseLost) return handleError(run, error)
      if (run.state === 'uploading' && !lifetime.signal.aborted) dispatch(run, { type: 'fail', error: `Couldn't send the result files: ${error.message}` })
    }
  }

  function openDoor(run) {
    const given = givenTools(run)
    if (given?.key) hide([given.key])
    if (given?.key) run.toolsKeys = [...run.toolsKeys ?? [], given.key]
    if (!given?.path) return null
    if (!run.job && !run.ask && !run.chat) run.files ??= filesFirst({
      cwd: run.cwd, skip: run.closed ? COPY_FOLDER : null, known: () => known(run.folder), cache: () => hashes(run.folder), log: line => log(`run ${run.id}: ${line}`),
      send: (file, signal) => sendResult(run, file, signal).catch(error => {
        if ((error instanceof Revoked || error instanceof LeaseLost) && run.state === 'running') handleError(run, error)
        throw error
      }),
    })
    const door = toolsDoor({ ask: (body, options) => api.tools(given, body, options), folder: home.sources, files: run.files && { prepared: run.files.prepared, isOpen: () => run.state === 'running' } })
    hide([door.secret])
    run.toolsKeys.push(door.secret)
    run.door = door
    run.work.signal.addEventListener('abort', door.close, { once: true })
    return door
  }

  function kill(run) {
    run.door?.close()
    if (run.job) return run.work.abort()
    run.asking?.abort()
    run.stop?.(run.input?.leave())
  }

  async function killOrphan(pid, command) {
    if (WINDOWS && pid && command) await endAgent(pid, basename(command))
  }

  async function endAgent(pid, mark) {
    if (!alive(pid)) return true
    const line = await commandLineOf(pid)
    if (!line.includes(mark)) return line !== ''
    log(`Ending agent process ${pid}, left from before the runner restarted.`)
    if (WINDOWS) await killTree(pid)
    else try { process.kill(pid, 'SIGTERM') } catch {}
    for (const end = performance.now() + killGraceMs; performance.now() < end && alive(pid);) await sleep(50)
    if (alive(pid)) try { process.kill(pid, 'SIGKILL') } catch {}
    for (const end = performance.now() + 2000; performance.now() < end && alive(pid);) await sleep(50)
    return !alive(pid)
  }

  function adopt() {
    const saved = Object.values(state.runs ?? {}).filter(r => UNSETTLED.has(r.state))
    for (const s of saved) {
      const run = { ...s, pending: s.pending ?? [], ...(s.messages && { messages: new Map(s.messages) }), sent: {}, work: new AbortController(), acked: 0, confirmed: true }
      run.unordered = run.pending.some(({ seq }, i, events) => !Number.isSafeInteger(seq) || seq <= (i ? events[i - 1].seq : 0))
      run.seq = Math.max(run.seq ?? 0, run.pending.at(-1)?.seq ?? 0)
      runs.set(run.id, run)
      compact(run)
    }
    journals.keep(runs.keys())
    if (state.runs && Object.keys(state.runs).length) snapshot()
  }

  async function recover() {
    for (const run of [...runs.values()]) {
      watch(run)
      if (run.state === 'settling') {
        if (run.kept && run.pending.at(-1)?.type === 'stopped') await endLeft(run.kept, killGraceMs)
        log(`run ${run.id}: sending what the last runner left unsent.`)
        void flush(run)
        continue
      }
      const left = run.kept ? await endLeft(run.kept, killGraceMs) : 0
      if (run.state === 'uploading' && canCheckAgain(run.built)) {
        log(`run ${run.id}: its build was saved before the runner stopped, so its checks run again.`)
        run.job = run.built.job
        Object.assign(run, { built: { ...run.built, restarts: (run.built.restarts ?? 0) + 1 }, savedBuilt: false })
        save(run)
        follow(run, finishBuilt(run, left))
        void flush(run, true)
        continue
      }
      await killOrphan(run.pid, run.command)
      await learnRead(run)
      log(`run ${run.id}: it was working when the runner stopped, so it is reported as failed (runner_restarted).`)
      dispatch(run, { type: 'restarted' })
    }
    for (const [folder, { copy }] of Object.entries(state.folders)) if (copy && validFolder(folder)) removeCopy({ folder, cwd: join(home.tasks, folder) })
    rmSync(home.ends, { recursive: true, force: true })
  }

  function revoke() {
    if (lifetime.signal.aborted) return
    log('This computer is no longer linked to Legan: the server refused its device token. Polling stopped.')
    for (const run of [...runs.values()]) dispatch(run, { type: 'revoked' })
    lifetime.abort()
    hub.removed()
    void host.close().catch(error => log(`Couldn't close the proxy: ${error.message}`)).then(() => finished('revoked'))
  }

  function stop(reason) {
    if (lifetime.signal.aborted) return
    lifetime.abort()
    for (const run of runs.values()) run.heard?.resolve()
    hub.close()
    finished(reason)
  }

  function pause(ms, signal) {
    return sleep(ms, undefined, { signal: signal ? AbortSignal.any([signal, lifetime.signal]) : lifetime.signal }).catch(() => {})
  }

  async function probe() {
    const turn = ++gathering.turn
    gathering.open = true
    const release = () => {
      if (turn !== gathering.turn) return
      gathering.open = false
      refreshPoll()
    }
    const asked = Promise.all([accounts.check(), learnGitHub()])
    gathering.asked = asked.catch(() => {})
    let fresh
    try {
      fresh = await probeAgents(commands, home.tasks, { open: agent => isKnown({ agent }), wallProblem })
    } catch (error) {
      release()
      throw error
    }
    const known = new Map((agents ?? []).map(a => [a.id, a.models]))
    learned(fresh.map(a => ({ ...a, ...(known.get(a.id) && { models: known.get(a.id) }) })))
    void Promise.race([asked, pause(GATHER_MS)]).then(release)
    const open = sayAgents()
    for (const said of new Set([folderProblem(), ...open.map(a => agentFolderProblem(a.id, commands[a.id]))].filter(Boolean).map(({ error }) => error))) log(said)
    learnModels(fresh, turn).catch(error => log(`Couldn't list the models on this computer: ${error.message}`))
  }

  async function learnModels(probed, turn) {
    const found = await withModels(commands, probed, home.tasks, { timeout: modelListMs, signal: lifetime.signal })
    if (turn === gathering.turn) learned(found)
  }

  function sayAgents() {
    const open = agents.filter(a => !a.held)
    log(`Agents on this computer: ${open.map(a => `${a.name} ${a.version}${a.problem ? ` (${a.problem} problem)` : ''}`).join(', ') || 'none'}`)
    return open
  }

  const opening = new Map()
  function openAgent(id) {
    if (!opening.has(id)) opening.set(id, learnAgent(id).finally(() => opening.delete(id)))
    return opening.get(id)
  }

  async function learnAgent(id) {
    void accounts.checkOne(id)
    const found = await probeAgents({ [id]: commands[id] }, home.tasks, { whole: true, wallProblem }).catch(error => {
      log(`Couldn't check ${AGENTS[id].name} on this computer: ${error.message}`)
      return []
    })
    learned(agents.flatMap(a => a.id === id ? found : [a]))
    if (!lifetime.signal.aborted) sayAgents()
  }

  function openKnown() {
    if (lifetime.signal.aborted) return
    for (const { id } of (agents ?? []).filter(a => a.held && isKnown(a))) void openAgent(id)
  }

  function learned(list) {
    const before = new Map((agents ?? []).map(a => [a.id, a]))
    agents = list.map(a => {
      const was = before.get(a.id)
      if (!a.held || !was) return a
      return !was.held && isKnown(a) ? was : { ...was, ...a }
    })
    openKnown()
    if (lifetime.signal.aborted) return
    snapshot()
    refreshPoll()
  }

  async function learnGitHub() {
    gitHub = await gitHubSignIn({ commands, signal: lifetime.signal, log }).catch(() => null)
    refreshPoll()
  }

  function refreshPoll() {
    if (polling && !gathering.open && newest() !== polling.sent) polling.cut.abort()
  }

  async function learnRepos() {
    repos = await reportRepos(home, log)
    refreshPoll()
  }

  async function learnSandbox() {
    blocked = await sandbox.problem()
    snapshot()
    refreshPoll()
  }

  async function tidyWork() {
    await forgetOld(home.work, [...runs.keys()], { olderThanMs: keepWorkMs, log })
  }

  async function tidyLeft() {
    for (const { path } of home.readRepos()) await tidyUnfinished(path).catch(error => log(`couldn’t tidy the unfinished code in ${path}: ${error.message}`))
  }

  let toldOfTalks = false
  async function tidyTalks() {
    if (lifetime.signal.aborted) return
    void deleteOldCopies().catch(error => log(`Couldn't delete old copies with Codex (${error.code ?? error.name}). Legan tries again later.`))
    try {
      await clearLeft()
      await removeUnused({ busy: () => [...runs.values(), ...saving].flatMap(run => [run.sessionId, run.resumeSessionId]) })
      toldOfTalks = false
    } catch (error) {
      if (!toldOfTalks) log(`Couldn't remove the unused conversations with Grok Build (${error.code ?? error.name}). Legan tries again later.`)
      toldOfTalks = true
    }
  }

  const triedToDelete = new Set()
  let deleting = false

  async function deleteOldCopies() {
    if (deleting) return
    deleting = true
    try {
      for (const { id, at } of talkCopies.old()) {
        if (lifetime.signal.aborted) return
        if (triedToDelete.has(id) || [...runs.values(), ...saving].some(run => talksOf(run).includes(id))) continue
        const changed = await codexChanged(id).catch(error => {
          triedToDelete.add(id)
          log(`Couldn't look at an old copy with Codex (${error.code ?? error.name}). Legan keeps it.`)
          return null
        })
        const due = dueFor({ at, changed, now: clock() })
        if (due === 'keep') continue
        if (due === 'delete') {
          triedToDelete.add(id)
          if ((await quiet(commands.codex, ['delete', '--force', id], home.tasks, DELETE_MS, lifetime.signal)).failed) continue
        }
        talkCopies.forget('codex', id)
        snapshot()
      }
    } finally {
      deleting = false
    }
  }

  const changedAt = file => {
    try {
      return statSync(file, { throwIfNoEntry: false })?.mtimeMs ?? 0
    } catch {
      return 0
    }
  }

  async function watchRepos() {
    let seen = null
    let sourcesSeen = changedAt(home.sourceList)
    const look = async () => {
      const sourcesAt = changedAt(home.sourceList)
      if (sourcesAt !== sourcesSeen) refreshPoll()
      sourcesSeen = sourcesAt
      const at = changedAt(home.repos)
      if (at === seen) return
      seen = at
      await learnRepos().catch(error => log(`Couldn't read the repositories on this computer: ${error.message}`))
    }
    await look()
    setInterval(() => {
      void look()
      if (accounts.due()) void accounts.check()
    }, wakeCheckMs).unref()
  }

  const isKnown = ({ agent, id }) => knownThere.has(agent ?? id)

  function namesHeld() {
    const left = unnamedAgents.until - clock()
    return !(left > 0 && left <= UNNAMED_MS.at(-1))
  }

  function stopNaming() {
    unnamedAgents.until = clock() + UNNAMED_MS[Math.min(unnamedAgents.times++, UNNAMED_MS.length - 1)]
    unnamedAgents.atOnce = 0
  }

  const notChecked = ({ id }) => accounts.unchecked(id)

  function facts(more) {
    hideKeys()
    const sources = reportSources(home, { managed })
    const shown = agents?.filter(agent => isKnown(agent) && agent.version).map(({ windowsSandbox: _windows, noSandbox: _closed, ownProvider: _own, held: _held, unsure: _unsure, ...agent }) => ({ ...agent, ...(!agent.problem && notChecked(agent) && { problem: 'unchecked' }), ...(forks({ ...agent, noSandbox: _closed }) && { forks: true }), ...(AGENTS[agent.id]?.takesPictures && { takesPictures: true }), ...(takesMessages({ ...agent, noSandbox: _closed }) && { takesMessages: true, ...(AGENTS[agent.id].open.messagesStay && { messagesStay: true }) }) }))
    const agentsHeld = namesHeld() ? agents?.filter(agent => !isKnown(agent)).map(({ id }) => id) : []
    return pollReport({ agents: shown, ...(agentsHeld?.length && { agentsHeld }), accounts: accounts.report(isKnown), ...(sources?.length && !sourcesOpen ? { sourcesHeld: true } : { sources: sources?.filter(isKnown) }), ...(repos && { repos }), ...(blocked !== undefined && { commands: !blocked }), proxy: host.reported(), hub: { ...hub.facts(), ...visit?.uses() }, ...(gitHub && { github: gitHub }), closes: true, ...more }, secrets, unnamed(log))
  }

  const newest = () => JSON.stringify([facts(), accounts.left(), stays.latest()])

  let looking = null

  function probeNow() {
    looking ??= probe().catch(error => log(`Couldn't check the agents on this computer: ${error.message}`)).finally(() => { looking = null })
    return looking
  }

  let seeing = null
  let again = false
  let answering = false

  async function lookAround() {
    let began
    do {
      again = false
      began = clock()
      await looking
      await Promise.all([probeNow().then(() => gathering.asked), learnSandbox(), learnRepos()])
    } while (again && !lifetime.signal.aborted)
    lookedAt = began
    if (answering) polling?.cut.abort()
    answering = false
  }

  function lookNow({ answer = false } = {}) {
    again ||= !(answer && answering)
    answering ||= answer
    seeing ??= lookAround().catch(error => log(`Couldn't look at this computer again: ${error.message}`)).finally(() => { seeing = null })
    return seeing
  }

  function watchForWake() {
    let last = clock()
    silence.look()
    setInterval(() => {
      silence.look()
      const passed = clock() - last
      last += passed
      if (passed < wakeCheckMs + wokeAfterMs) return
      log('This computer was asleep. Polling again.')
      stays.again()
      woke.abort()
      for (const run of runs.values()) beat(run)
    }, wakeCheckMs).unref()
  }

  function retryIn(error, attempt) {
    const gap = isGap(error)
    const steps = gap ? gapRetryMs : pollRetryMs
    const step = steps[Math.min(attempt, steps.length - 1)]
    return gap ? spread(step) : step
  }

  function obey(command, told) {
    if (command?.type === 'run') claim(command, told)
    else if (command?.type === 'look') void lookNow({ answer: true })
    else if (command?.type === 'check') around.check(command).catch(error => log(`Couldn't tell Legan about the check of an address: ${error.message}`))
    else if (command?.type === 'connect') connections.check(command).catch(error => log(`Couldn't check a connection: ${error.message}`))
    else if (command?.type === 'hub_request') hubRequests.take(command).catch(error => log(`hub: couldn’t do what was asked in Legan: ${error.message}`)).finally(() => stays.refresh())
    else if (command?.type === 'stop') {
      const run = runs.get(command.runId)
      if (run) heardStop(run)
    } else if (command?.type === 'say' || command?.type === 'unsay') heardMessage(command)
    else log(`Ignored a command the runner doesn't know: ${command?.type}`)
  }

  function giveUp({ id, leaseToken }) {
    const run = runs.get(id)
    if (run?.leaseToken !== leaseToken || !UNSETTLED.has(run.state)) return
    try {
      if (!run.beat) watch(run)
      dispatch(run, { type: 'fail', error: 'This computer couldn’t start the work. Its log says why.' })
    } catch {
      run.work.abort()
      clearInterval(run.beat)
      runs.delete(id)
    }
  }

  async function setComputerMode(mode) {
    if ((mode !== 'shared' && mode !== 'personal') || computerMode === mode) return
    computerMode = mode
    const active = [...new Set([...runs.values(), ...jobs, ...saving])]
    for (const run of active) if (UNSETTLED.has(run.state)) heardStop(run)
    await Promise.allSettled(active.flatMap(run => [run.working, run.over, run.starting]))
    if (mode === 'personal') await clearSharedHomes(home)
    state.sharedComputer = mode === 'shared'
    snapshot()
  }

  async function loop() {
    let attempt = 0
    while (!lifetime.signal.aborted) {
      let answer
      if (woke.signal.aborted) {
        woke = new AbortController()
        attempt = 0
      }
      const began = performance.now()
      const cut = new AbortController()
      let asked = null
      let named = null
      let told = null
      try {
        const working = [...runs.values()].filter(r => UNSETTLED.has(r.state))
        const [running, stopping] = [working, working.filter(r => r.told)].map(list => list.map(r => r.id))
        polling = { sent: newest(), cut }
        const passed = notTaken()
        const left = accounts.left().filter(isKnown).map(({ at, ...said }) => ({ ...said, agoMs: Math.max(0, clock() - at) }))
        const near = around.report()
        const checking = [...(near.checking ?? []), ...connections.checking(), ...hubRequests.working()]
        sender.number++
        const report = facts({ sender, left, ...(lookedAt !== null && { looked: { mark: lookedAt, agoMs: Math.max(0, clock() - lookedAt) } }), ...near, ...stays.report(), ...silence.report(), running, stopping, ...(seeing && answering && { looking: true }), version, sharedLinux: process.platform === 'linux', ...(state.sharedComputer && { sharedComputer: true }), ...(checking.length && { checking }), ...(passed && { notTaken: passed }) })
        asked = hub.asking(report)
        told = report.agents
        named = { held: !!report.agentsHeld, later: !!report.agentsHeld || !!report.agents?.some(({ id }) => !KNOWN_EVERYWHERE.includes(id)) }
        answer = await api.poll(report, AbortSignal.any([lifetime.signal, cut.signal, woke.signal]))
      } catch (error) {
        if (lifetime.signal.aborted) break
        if (error instanceof Revoked) return revoke()
        if (cut.signal.aborted || woke.signal.aborted) continue
        wellSince = null
        if (error instanceof Refused) {
          knownThere = new Set(KNOWN_EVERYWHERE)
          if (named?.later) stopNaming()
        }
        if (attempt === 0) log(`Couldn't poll ${api.origin}: ${error.message} Trying again.`)
        await pause(Math.max(0, retryIn(error, attempt++) - (performance.now() - began)), woke.signal)
        continue
      } finally {
        polling = null
      }
      if (answer?.replaced) {
        sender = newSender()
        continue
      }
      silence.answered()
      wellSince ??= steady()
      if (attempt > 0) log(`Polling ${api.origin} again.`)
      attempt = 0
      await setComputerMode(answer?.computerMode)
      for (const command of Array.isArray(answer?.commands) ? answer.commands : []) {
        try {
          obey(command, told)
        } catch (error) {
          log(`Couldn't follow a command from the server: ${errorLine(error, { secrets, home: home.home })}`)
          if (command.type === 'run') giveUp(command.run)
        }
      }
      hub.heard(answer?.hub, asked)
      sourcesOpen = answer?.sources === true
      if (performance.now() - began >= quickAnswerMs) unnamedAgents.atOnce = 0
      else if (named.held && !answer?.commands?.length && ++unnamedAgents.atOnce >= MOST_AT_ONCE) stopNaming()
      if (Array.isArray(answer?.agents) && namesHeld()) {
        knownThere = new Set([...KNOWN_EVERYWHERE, ...answer.agents])
        openKnown()
      }
      if (answer?.newestRunner) onNewest(answer.newestRunner)
    }
  }

  return {
    async run() {
      const holder = home.takeLock()
      if (holder?.unknown) throw new Error(`Legan couldn’t tell if another runner (process ${holder.pid}) is already working on this computer. Try again.`)
      if (holder) throw new Error(`Another runner (process ${holder.pid}) is already working from ${home.home}.`)
      openCodex(commands.codex)
      lifetime.signal.addEventListener('abort', () => home.unlock(), { once: true })
      adopt()
      hubRequests.resume().catch(error => log(`hub: couldn’t finish what was asked in Legan: ${error.message}`))
      const began = clock()
      const first = probeNow()
      if (agents) probing = first.finally(() => { probing = null })
      else await first
      agents ??= []
      setInterval(() => { if (!seeing) void lookNow() }, probeEveryMs).unref()
      log(`Polling ${api.origin} for work.`)
      const tidy = () => tidyWork().catch(error => log(`Couldn't tidy the build folders: ${error.message}`))
      void tidy()
      setInterval(() => void tidy(), probeEveryMs).unref()
      const tidyCode = () => tidyLeft().catch(error => log(`Couldn't tidy the unfinished code: ${error.message}`))
      void tidyCode()
      setInterval(() => void tidyCode(), DAY_MS).unref()
      try { repos = savedRepos(home) } catch (error) { log(`Couldn't read the repositories on this computer: ${error.message}`) }
      const saved = agents
      const learnVersions = async () => {
        if (!probing) return
        const now = await versionsNow(saved, commands)
        if (agents === saved) agents = now
      }
      const lend = () => host.start().catch(error => log(`Couldn't start the proxy: ${error.message}`))
      const learned = Promise.all([learnSandbox(), watchRepos(), lend()])
      const firstLook = async () => {
        await Promise.all([first.then(() => gathering.asked), learned])
        lookedAt ??= began
      }
      firstLook().catch(() => {})
      await Promise.race([Promise.all([learned, learnVersions(), hub.start()]), pause(blocked === undefined ? FIRST_FACTS_MS : FACTS_MS)])
      await recover()
      void sweepLeft()
      setInterval(() => void sweepLeft(), sweepLeftMs).unref()
      void tidyTalks()
      setInterval(() => void tidyTalks(), probeEveryMs).unref()
      await forgetSources(home.sources, endAgent, log).catch(error => log(`Couldn't look for folders of ended runs (${error.code ?? error.name}).`))
      watchForWake()
      void sendHubUsage({ home, api, log, signal: lifetime.signal })
      visit = createVisit({ home, network, api, log, signal: lifetime.signal, lookMs: wakeCheckMs, onChange: () => refreshPoll() })
      loop().catch(failed)
      return done
    },
    async close() {
      stop('closed')
      for (const run of runs.values()) { sendRest(run); save(run); clearInterval(run.beat); kill(run); if (run.state === 'preparing') run.work.abort() }
      if (saveTimer) saveAll()
      await Promise.all([...[...runs.values(), ...jobs, ...saving].flatMap(r => [r.over, r.working, r.starting]), ...copies.values(), host.close(), closeCodex(commands.codex, codexEndsMs), within(leftEnded(commands.codex), codexEndsMs)])
      await Promise.all([...copies.values(), ...leftovers.working(), within(waitTidying(), 5000)])
      if (saveTimer) saveAll()
      journals.closeAll()
      clearOwnRuns()
    },
    runs,
    busy,
    secrets,
    wellFor: () => wellSince === null ? 0 : steady() - wellSince,
  }
}
