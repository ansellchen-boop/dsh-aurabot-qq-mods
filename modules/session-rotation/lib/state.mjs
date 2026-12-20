// 会话换新 · 状态与备份（只写 api.dataDir()，一律 tmp + rename）
// 不 import 插件、不碰 sessions.json；坏状态改名留证，主规则不依赖它。

import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, statSync, unlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

import { backupName } from './plan.mjs'

export const HISTORY_CAP = 200
export const BACKUP_KEEP = 50

export function emptyState() {
  return {
    v: 1,
    lastTickAt: 0,
    lastRotateAt: 0,
    lastBusyAt: 0,
    stats: { rotated: 0, skipped: 0, failed: 0 },
    lastActivityAt: {},
    chats: {},
    history: [],
  }
}

/** 把读到的任意 JSON 收成当前形状：缺的补、类型不对的换掉。 */
export function normalizeState(raw) {
  const base = emptyState()
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return base
  const stats = raw.stats && typeof raw.stats === 'object' ? raw.stats : {}
  return {
    v: 1,
    lastTickAt: Number(raw.lastTickAt) || 0,
    lastRotateAt: Number(raw.lastRotateAt) || 0,
    lastBusyAt: Number(raw.lastBusyAt) || 0,
    stats: {
      rotated: Number(stats.rotated) || 0,
      skipped: Number(stats.skipped) || 0,
      failed: Number(stats.failed) || 0,
    },
    lastActivityAt: raw.lastActivityAt && typeof raw.lastActivityAt === 'object' ? { ...raw.lastActivityAt } : {},
    chats: raw.chats && typeof raw.chats === 'object' && !Array.isArray(raw.chats) ? { ...raw.chats } : {},
    history: Array.isArray(raw.history) ? raw.history.filter((x) => x && typeof x === 'object') : [],
  }
}

function stamp() {
  const d = new Date()
  const p = (n) => String(n).padStart(2, '0')
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`
}

/**
 * 读 state.json。读不出来当 {} 继续；坏文件改名 state.json.corrupt-<时间戳> 留证。
 * @returns {{ state: object, corrupt: string }}
 */
export function readState(dir, log = null) {
  const file = join(dir, 'state.json')
  try {
    return { state: normalizeState(JSON.parse(readFileSync(file, 'utf8'))), corrupt: '' }
  } catch (error) {
    if (error?.code === 'ENOENT') return { state: emptyState(), corrupt: '' }
    const bad = `${file}.corrupt-${stamp()}`
    try {
      renameSync(file, bad)
    } catch {
      // 改不了名就留在原地；下一次还会走这里
    }
    try {
      log?.warn?.(`状态文件读不出来，已改名留证：${bad}（${error?.message || error}）`)
    } catch {
      // 日志失败不影响继续
    }
    return { state: emptyState(), corrupt: bad }
  }
}

/** 原子写 state.json：写 tmp、rename；失败清 tmp 并抛出，由调用方记 warn。 */
export function writeState(dir, state) {
  mkdirSync(dir, { recursive: true })
  const file = join(dir, 'state.json')
  const tmp = `${file}.tmp-${process.pid}`
  try {
    writeFileSync(tmp, JSON.stringify(state, null, 2))
    renameSync(tmp, file)
  } catch (error) {
    try {
      unlinkSync(tmp)
    } catch {
      // 没写出来就没得清
    }
    throw error
  }
  return file
}

/** history 只追加，留最近 cap 条。 */
export function appendHistory(state, item, cap = HISTORY_CAP) {
  const history = Array.isArray(state.history) ? state.history : []
  history.unshift(item)
  if (history.length > cap) history.length = cap
  state.history = history
  return item
}

/**
 * 换新前整表快照。同秒第 n 份加 -n；只留最近 keep 份。
 * @returns {string} 备份文件路径
 */
export function writeBackup(dir, persona, sessions, ts = Date.now(), keep = BACKUP_KEEP) {
  const backups = join(dir, 'backups')
  mkdirSync(backups, { recursive: true })
  let file = ''
  for (let seq = 0; seq < 100; seq += 1) {
    const candidate = join(backups, backupName(persona, ts, seq))
    if (!existsSync(candidate)) {
      file = candidate
      break
    }
  }
  if (!file) throw new Error('同一秒的备份太多，写不进去')
  writeFileSync(file, JSON.stringify(sessions ?? {}, null, 2))
  pruneBackups(backups, keep)
  return file
}

/** 只留最近 keep 份 sessions.*.json，按 mtime 从旧到新删。 */
export function pruneBackups(backups, keep = BACKUP_KEEP) {
  let names = []
  try {
    names = readdirSync(backups).filter((n) => /^sessions\..*\.json$/.test(n))
  } catch {
    return []
  }
  if (names.length <= keep) return []
  const rows = names.map((name) => {
    const file = join(backups, name)
    let mtime = 0
    try {
      mtime = statSync(file).mtimeMs
    } catch {
      // 刚被删
    }
    return { file, name, mtime }
  })
  rows.sort((a, b) => a.mtime - b.mtime || a.name.localeCompare(b.name))
  const gone = rows.slice(0, Math.max(0, rows.length - keep))
  for (const row of gone) {
    try {
      unlinkSync(row.file)
    } catch {
      // 删不掉就留着，不影响换新
    }
  }
  return gone.map((x) => x.name)
}
