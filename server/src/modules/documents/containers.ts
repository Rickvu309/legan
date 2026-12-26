import { list } from 'micromark-core-commonmark'

type Construct = typeof list
type Tokenize = Construct['tokenize']
type Context = ThisParameterType<Tokenize>
type Effects = Parameters<Tokenize>[0]
type State = Parameters<Tokenize>[1]
type Code = Parameters<State>[0]
type Token = Context['events'][number][1]
type Point = Token['end']
type Open = [Construct, NonNullable<Context['containerState']>]

const STARTS = [...'*+-0123456789>'].map(sign => sign.charCodeAt(0))
const INDENT = 3

const isSpace = (code: Code): boolean => code === -2 || code === -1 || code === 32
const isLineEnd = (code: Code): boolean => code !== null && code < -2
const isFlowEnd = ([step, token]: Context['events'][number]): boolean => step === 'exit' && token.type === 'chunkFlow'

const keepFlowOpen = (state: Context['containerState']) => {
  if (state) Object.assign(state, { _closeFlow: undefined })
}

const rulesFor = ({ parser }: Context, code: Code): Construct[] =>
  (code === null ? [] : [parser.constructs.document[code] ?? []].flat()).filter(rule => rule !== takesOver)

const container: Construct = {
  tokenize(effects, ok, nok) {
    let size = 0
    const first: State = code => {
      const rules = rulesFor(this, code)
      return rules.length ? effects.attempt(rules, ok, nok)(code) : nok(code)
    }
    const spaces: State = code => {
      if (isSpace(code) && size++ < (this.parser.constructs.disable.null?.includes('codeIndented') ? Infinity : INDENT)) {
        effects.consume(code)
        return spaces
      }
      effects.exit('linePrefix')
      return first(code)
    }
    return code => {
      if (!isSpace(code)) return first(code)
      effects.enter('linePrefix')
      return spaces(code)
    }
  },
}

function documentFrom(self: Context, effects: Effects): State {
  const stack: Open[] = []
  let continued = 0
  let flow: Context | undefined
  let chunk: Token | undefined
  let lineStart = 0
  let across = -1

  const start: State = code => {
    const open = stack[continued]
    if (!open) return newContainers(code)
    self.containerState = open[1]
    return effects.attempt(open[0].continuation as Construct, goesOn, newContainers)(code)
  }

  const goesOn: State = code => {
    continued++
    const { _closeFlow: closes } = self.containerState ?? {}
    if (!closes) return start(code)
    keepFlowOpen(self.containerState)
    if (flow) closeFlow()
    closeAfterFlow(1)
    return newContainers(code)
  }

  const newContainers: State = code => {
    if (continued === stack.length) {
      if (!flow) return opened(code)
      const { currentConstruct, _gfmTableDynamicInterruptHack: startsTable } = flow
      if (currentConstruct?.concrete) return flowStart(code)
      self.interrupt = Boolean(currentConstruct && !startsTable)
    }
    self.containerState = {}
    return effects.check(container, opens, opensNone)(code)
  }

  const opens: State = code => {
    if (flow) closeFlow()
    exitContainers(continued)
    return opened(code)
  }

  const opensNone: State = code => {
    self.parser.lazy[self.now().line] = continued !== stack.length
    lineStart = self.now().offset
    return flowStart(code)
  }

  const opened: State = code => {
    self.containerState = {}
    return effects.attempt(container, goesDeeper, flowStart)(code)
  }

  const goesDeeper: State = code => {
    continued++
    stack.push([self.currentConstruct as Construct, self.containerState ?? {}])
    return opened(code)
  }

  const flowStart: State = code => {
    if (code === null) {
      if (flow) closeFlow()
      exitContainers(0)
      effects.consume(code)
      return undefined
    }
    flow ??= self.parser.flow(self.now())
    effects.enter('chunkFlow', { _tokenizer: flow, contentType: 'flow', previous: chunk })
    return flowGoesOn(code)
  }

  const flowGoesOn: State = code => {
    if (code === null) {
      write(effects.exit('chunkFlow'), true)
      exitContainers(0)
      effects.consume(code)
      return undefined
    }
    effects.consume(code)
    if (!isLineEnd(code)) return flowGoesOn
    write(effects.exit('chunkFlow'), false)
    continued = 0
    self.interrupt = undefined
    return start
  }

  function write(token: Token, isLast: boolean) {
    const stream = self.sliceStream(token)
    if (isLast) stream.push(null)
    token.previous = chunk
    if (chunk) chunk.next = token
    chunk = token
    flow?.defineSkip(token.start)
    flow?.write(stream)
    if (!self.parser.lazy[token.start.line]) return
    if (isAcross(flow?.events[across])) return
    across = flow?.events.findLastIndex(isAcross) ?? -1
    if (across >= 0) return
    closeAfterFlow(2)
  }

  function isAcross(event?: Context['events'][number]): boolean {
    return Boolean(event && event[1].start.offset < lineStart && (!event[1].end || event[1].end.offset > lineStart))
  }

  function closeAfterFlow(nth: number) {
    const before = self.events.length
    let at = before
    let point: Point | undefined
    for (let seen = 0; at-- > 0;) {
      const event = self.events[at]
      if (event && isFlowEnd(event) && ++seen === nth) {
        point = event[1].end
        break
      }
    }
    exitContainers(continued)
    const exits = self.events.splice(before)
    for (const [, token] of exits) token.end = { ...point } as Point
    self.events.splice(at + 1, 0, ...exits)
  }

  function exitContainers(size: number) {
    for (const [construct, state] of stack.splice(size).toReversed()) {
      self.containerState = state
      construct.exit?.call(self, effects)
    }
  }

  function closeFlow() {
    flow?.write([null])
    chunk = undefined
    flow = undefined
    keepFlowOpen(self.containerState)
  }

  return goesDeeper
}

const looked = new WeakMap<Context, number>()

const takesOver: Construct = {
  partial: true,
  tokenize(effects, _ok, nok) {
    return code => {
      const { line, offset } = this.now()
      if (line > 1 && looked.get(this) !== offset) {
        looked.set(this, offset)
        return nok(code)
      }
      return effects.attempt(rulesFor(this, code), documentFrom(this, effects), nok)(code)
    }
  },
}

export const nestedContainers = { document: Object.fromEntries(STARTS.map(code => [code, takesOver])) }
