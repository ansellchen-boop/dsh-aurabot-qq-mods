// 会话换新 · 状态文件与备份单测（临时目录，不碰生产）
// 跑法：node --test modules/session-rotation/test/state.test.mjs

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import {
  appendHistory,
  emptyState,
  normalizeState,
  pruneBackups,
  readState,
  writeBackup,
  writeState,
} from '../lib/state.mjs'

function tmp() {
  const dir = mkdtempSync(join(tmpdir(), 'session-rotation-state-'))
  return { dir, cleanup: () => rmSync(dir, { recursive: true, force: true }) }
}

test('readState：没有文件 → 空状态，不算坏', () => {
  const { dir, cleanup } = tmp()
  try {
    const r = readState(dir)
    assert.equal(r.corrupt, '')
    assert.deepEqual(r.state, emptyState())
  } finally {
    cleanup()
  }
})

test('writeState / readState：原子写往返，不留 tmp', () => {
  const { dir, cleanup } = tmp()
  try {
    const state = emptyState()
    state.lastRotateAt = 123
    state.stats.rotated = 2
    state.chats['private:10001'] = { lastRotatedAt: 123, currentBy: 'self' }
    writeState(dir, state)
    const back = readState(dir).state
    assert.equal(back.lastRotateAt, 123)
    assert.equal(back.stats.rotated, 2)
    assert.equal(back.chats['private:10001'].currentBy, 'self')
    assert.ok(!readdirSync(dir).some((n) => n.includes('.tmp-')), '不能留 tmp 文件')
  } finally {
    cleanup()
  }
})

test('readState：坏 JSON → 当 {} 继续，坏文件改名留证', () => {
  const { dir, cleanup } = tmp()
  try {
    writeFileSync(join(dir, 'state.json'), '{ 这不是 json')
    const warns = []
    const r = readState(dir, { warn: (m) => warns.push(m) })
    assert.ok(r.corrupt.includes('state.json.corrupt-'))
    assert.ok(existsSync(r.corrupt), '坏文件应改名保留')
    assert.deepEqual(r.state, emptyState())
    assert.equal(warns.length, 1)
  } finally {
    cleanup()
  }
})

test('normalizeState：缺字段补默认、类型不对换掉', () => {
  const s = normalizeState({ stats: { rotated: '3' }, chats: [], history: 'x', lastActivityAt: null })
  assert.equal(s.stats.rotated, 3)
  assert.deepEqual(s.chats, {})
  assert.deepEqual(s.history, [])
  assert.deepEqual(s.lastActivityAt, {})
  assert.equal(normalizeState(null).v, 1)
})

test('S-1：normalizeState 保留 lastBusyAt（数字原样），缺省为 0，非数字归 0', () => {
  assert.equal(normalizeState({ lastBusyAt: 12345 }).lastBusyAt, 12345)
  assert.equal(normalizeState({}).lastBusyAt, 0)
  assert.equal(normalizeState({ lastBusyAt: 'x' }).lastBusyAt, 0)
  assert.equal(emptyState().lastBusyAt, 0)
})

test('appendHistory：最新在最前，留最近 200 条', () => {
  const s = emptyState()
  for (let i = 0; i < 205; i += 1) appendHistory(s, { at: i })
  assert.equal(s.history.length, 200)
  assert.equal(s.history[0].at, 204)
  assert.equal(s.history[199].at, 5)
})

test('writeBackup：同秒第 n 份加 -n，内容 = 换前整表', () => {
  const { dir, cleanup } = tmp()
  try {
    const ts = new Date(2026, 11, 10, 3, 1, 0).getTime()
    const sessions = { 'private:10001': { sessionId: 'session-aaaaaaaa' }, 'group:20002': { sessionId: 'session-bbbbbbbb' } }
    const f1 = writeBackup(dir, 'dafeiyu', sessions, ts)
    const f2 = writeBackup(dir, 'dafeiyu', sessions, ts)
    assert.match(f1, /sessions\.dafeiyu\.20261210-030100\.json$/)
    assert.match(f2, /sessions\.dafeiyu\.20261210-030100-1\.json$/)
    assert.deepEqual(JSON.parse(readFileSync(f1, 'utf8')), sessions)
  } finally {
    cleanup()
  }
})

test('pruneBackups：只留最近 keep 份，删最旧', async () => {
  const { dir, cleanup } = tmp()
  try {
    const sessions = { 'private:10001': {} }
    for (let i = 0; i < 5; i += 1) {
      writeBackup(dir, 'dafeiyu', sessions, new Date(2026, 11, 10, 3, 0, i).getTime())
      await new Promise((r) => setTimeout(r, 5))
    }
    const backups = join(dir, 'backups')
    assert.equal(readdirSync(backups).filter((n) => n.endsWith('.json')).length, 5)
    const gone = pruneBackups(backups, 2)
    assert.equal(gone.length, 3)
    const left = readdirSync(backups).filter((n) => n.endsWith('.json'))
    assert.equal(left.length, 2)
    assert.ok(left.includes('sessions.dafeiyu.20261210-030004.json'), '最新的留下')
  } finally {
    cleanup()
  }
})
