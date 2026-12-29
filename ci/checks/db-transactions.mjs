import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { join } from 'node:path'

const { parseSync } = createRequire(new URL('../../app/package.json', import.meta.url))('oxc-parser')

export const summary = 'Postgres transactions run queries sequentially on one connection, multi-row FOR UPDATE locks specify ORDER BY, and ROLLBACK in catch blocks cannot mask the original error'
export const fix = 'await queries on tx sequentially in a loop instead of Promise.all, pass tx instead of db/pool inside .transaction(), add deterministic ORDER BY before multi-row FOR UPDATE, and guard bare ROLLBACK inside catch blocks.'

const PROMISE_CONCURRENT = new Set(['all', 'allSettled', 'any', 'race'])
const TX_TYPES = new Set(['Tx', 'Queryable', 'PoolClient', 'Client', 'ClientBase'])
const QUERY_METHODS = new Set(['query', 'one', 'all'])
const TEST_FILE = /(\.(test|spec|testkit)\.[cm]?[jt]sx?$|\/testing\/)/
const NEEDS_PARSE = /\bPromise\b|\bquery\b|\\u/

function walk(node, visit, ctx) {
  if (!node || typeof node !== 'object') return
  const next = visit(node, ctx) ?? ctx
  for (const [k, v] of Object.entries(node)) {
    if (k === 'start' || k === 'end' || k === 'loc') continue
    if (Array.isArray(v)) for (const item of v) walk(item, visit, next)
    else if (v && typeof v === 'object' && 'type' in v) walk(v, visit, next)
  }
}

function sqlText(node) {
  if (!node) return null
  if (node.type === 'Literal' && typeof node.value === 'string') return node.value
  if (node.type === 'TemplateLiteral') return node.quasis.map(q => q.value?.cooked ?? q.value?.raw ?? '').join(' ${EXPR} ')
  if (node.type === 'BinaryExpression' && node.operator === '+') {
    const l = sqlText(node.left)
    const r = sqlText(node.right)
    if (l !== null || r !== null) return `${l ?? ' ${EXPR} '}${r ?? ' ${EXPR} '}`
  }
  return null
}

function paramTxNames(fn) {
  const names = []
  for (const raw of fn.params ?? []) {
    const p = raw?.type === 'AssignmentPattern' ? raw.left : raw
    if (p?.type !== 'Identifier') continue
    const typeName = p.typeAnnotation?.typeAnnotation?.typeName?.name
    if (p.name === 'tx' || (typeName && TX_TYPES.has(typeName))) names.push(p.name)
  }
  return names
}

function hasSingleRowIdPredicate(sql) {
  return /\bwhere\b[\s\S]*?(?<![\w.])(?:\w+\.)?(?:id|key|token_hash|verify_hash)\s*=\s*\$\d+/i.test(sql)
}

function isMultiRowForUpdate(sql) {
  if (!/\bfor\s+(?:no\s+key\s+)?update\b/i.test(sql)) return false
  if (/\bskip\s+locked\b/i.test(sql) || /\blimit\s+1\b/i.test(sql)) return false
  if (/\border\s+by\b/i.test(sql)) return false
  if (hasSingleRowIdPredicate(sql)) return false
  return /\bany\s*\(|\bin\s*\(/i.test(sql) || !/\bwhere\b/i.test(sql)
}

function usesTxConcurrently(argNode, txNames) {
  let found = null
  walk(argNode, node => {
    if (found) return
    if (node.type === 'CallExpression' && node.callee?.type === 'MemberExpression' &&
        node.callee.object?.type === 'Identifier' && txNames.has(node.callee.object.name) &&
        QUERY_METHODS.has(node.callee.property?.name)) {
      found = `${node.callee.object.name}.${node.callee.property.name}()`
      return
    }
    if (node.type === 'CallExpression') {
      for (const a of node.arguments ?? []) {
        if (a?.type === 'Identifier' && txNames.has(a.name)) {
          found = `passing ${a.name}`
          return
        }
        if (a?.type === 'ObjectExpression') {
          for (const prop of a.properties ?? []) {
            if (prop?.type === 'Property' && prop.value?.type === 'Identifier' && txNames.has(prop.value.name)) {
              found = `passing ${prop.value.name}`
              return
            }
          }
        }
      }
    }
  })
  return found
}

export function scanSource(file, src) {
  if (!NEEDS_PARSE.test(src)) return []
  let program
  try {
    program = parseSync(file, src).program
  } catch {
    return []
  }
  const lineAt = pos => src.slice(0, pos).split('\n').length
  const problems = []

  walk(program, (node, ctx) => {
    let next = ctx

    if (node.type === 'CallExpression' && node.callee?.type === 'MemberExpression' &&
        (node.callee.property?.name === 'tx' || node.callee.property?.name === 'transaction') &&
        (node.arguments[0]?.type === 'ArrowFunctionExpression' || node.arguments[0]?.type === 'FunctionExpression')) {
      const firstParam = node.arguments[0].params?.[0]
      const paramName = (firstParam?.type === 'AssignmentPattern' ? firstParam.left : firstParam)?.name
      if (paramName) {
        const txNames = new Set(ctx.txNames)
        txNames.add(paramName)
        next = { ...next, txNames, inTx: paramName, txMethod: node.callee.property.name, txOwner: node.callee.object?.type === 'Identifier' ? node.callee.object.name : null }
      }
    } else if (node.type === 'CallExpression' && node.callee?.type === 'MemberExpression' &&
        node.callee.property?.name === 'afterCommit') {
      next = { ...next, inTx: null, txOwner: null }
    } else if (node.type === 'FunctionDeclaration' || node.type === 'FunctionExpression' || node.type === 'ArrowFunctionExpression') {
      const added = paramTxNames(node)
      if (added.length) {
        const txNames = new Set(ctx.txNames)
        for (const n of added) txNames.add(n)
        next = { ...next, txNames }
      }
    }

    if (node.type === 'CatchClause') {
      next = { ...next, inCatch: true, inInnerTry: false }
    } else if (node.type === 'TryStatement' && ctx.inCatch) {
      next = { ...next, inInnerTry: true }
    }

    if (next.txNames.size && node.type === 'CallExpression' && node.callee?.type === 'MemberExpression' &&
        node.callee.object?.type === 'Identifier' && node.callee.object.name === 'Promise' &&
        PROMISE_CONCURRENT.has(node.callee.property?.name)) {
      const hit = usesTxConcurrently(node.arguments[0], next.txNames)
      if (hit) {
        problems.push(`${file}:${lineAt(node.start)}  tx-concurrent  Promise.${node.callee.property.name}() runs ${hit} concurrently on one Postgres transaction; await each step sequentially`)
      }
    }

    if (next.inTx && node.type === 'CallExpression' && node.callee?.type === 'MemberExpression' &&
        node.callee.property?.name === 'query' && node.callee.object?.type === 'Identifier') {
      const obj = node.callee.object.name
      if (obj !== next.inTx && (obj === 'db' || obj === 'pool' || (next.txOwner && obj === next.txOwner))) {
        problems.push(`${file}:${lineAt(node.start)}  tx-outer-db  ${obj}.query() called inside .${next.txMethod}(${next.inTx} => ...); query through ${next.inTx} so the transaction uses one connection`)
      }
    }

    if (node.type === 'CallExpression' && node.callee?.type === 'MemberExpression' && node.callee.property?.name === 'query') {
      const q = sqlText(node.arguments[0])
      if (q && isMultiRowForUpdate(q)) {
        problems.push(`${file}:${lineAt(node.start)}  for-update-order  multi-row FOR UPDATE without ORDER BY can deadlock under concurrent transactions`)
      }
      if (q && /^\s*rollback\s*;?\s*$/i.test(q) && next.inCatch && !next.inInnerTry && !next.chainedCatch) {
        problems.push(`${file}:${lineAt(node.start)}  rollback-guarded  bare ROLLBACK in catch block without its own try/catch or .catch() can mask the original error`)
      }
    }

    if (node.type === 'CallExpression' && node.callee?.type === 'MemberExpression' && node.callee.property?.name === 'catch') {
      next = { ...next, chainedCatch: true }
    }

    return next
  }, { txNames: new Set(), inTx: null, txMethod: 'tx', txOwner: null, inCatch: false, inInnerTry: false, chainedCatch: false })

  return problems
}

export function check({ root, cache }) {
  const scan = cache?.wrap(import.meta.filename, scanSource) ?? scanSource
  const files = [...new Set(execFileSync('git', ['ls-files', '-co', '--exclude-standard', '-z', 'server/src'], { cwd: root, encoding: 'utf8' }).split('\0'))]
    .filter(f => f && f.endsWith('.ts') && !TEST_FILE.test(f) && existsSync(join(root, f)))
    .sort()
  const problems = []
  for (const file of files) {
    problems.push(...scan(file, readFileSync(join(root, file), 'utf8')))
  }
  return problems
}
