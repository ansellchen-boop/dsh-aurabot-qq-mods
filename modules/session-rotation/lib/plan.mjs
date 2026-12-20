// 会话换新 · 纯函数（无 IO、不 import 插件）
// 判定顺序与口径：十一条顺序不能换（见 decide 注释与 README）。
// 这些函数只回答「该不该换」，真换由 index.mjs 调 hub.resetChat。

/** 时间窗默认值：生产 CST 凌晨 3–5 点没人说话。 */
export const DEFAULT_START = '03:00'
export const DEFAULT_END = '05:00'

/**
 * 目标三种形态，整行精确匹配，不通配、不做前缀匹配：
 * private:QQ号 / group:群号（不变）、system:<name>[:<scope>]（§3.1）。
 */
export const QQ_TARGET_RE = /^(private|group):\d{5,}$/
/** 旧名保留：= QQ 两种形态。 */
export const TARGET_RE = QQ_TARGET_RE
/** system: 每段只认 [\w-]+、冒号只做分隔，整行 ≤ SYSTEM_TARGET_MAX。 */
export const SYSTEM_TARGET_RE = /^system:[\w-]+(?::[\w-]+)*$/
export const SYSTEM_TARGET_MAX = 128
/** 保留名单：不走 runSystemTurn、句柄常驻闭包，永不换新（hub.js:4348-4361）。 */
export const SYSTEM_RESERVED = new Set(['system:ext-subagent-parent'])

/** gateLimited（拿不到 turnRunning）时安静期下限抬到 30 分钟。 */
export const GATE_MIN_QUIET_MINUTES = 30

/** system: 安静期下限 5 分钟（SYSTEM_STUCK_GRACE_MS=5min，hub.js:275）。 */
export const SYSTEM_MIN_QUIET_MINUTES = 5

const HHMM_RE = /^([01]\d|2[0-3]):([0-5]\d)$/
const DAY_MS = 86400000

function pad2(n) {
  return String(n).padStart(2, '0')
}

function num(v) {
  if (v === null || v === undefined || v === '') return null
  const n = Number(v)
  return Number.isFinite(n) ? n : null
}

function hhmm(v) {
  const m = HHMM_RE.exec(String(v ?? '').trim())
  if (!m) return null
  return { h: Number(m[1]), m: Number(m[2]) }
}

function hhmmText(t) {
  return `${pad2(t.h)}:${pad2(t.m)}`
}

/** 本地日期 YYYY-MM-DD（窗口 key 用）。 */
export function dateKey(ts) {
  const d = new Date(ts)
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`
}

/** 本地时刻 ISO（带 +08:00 这类偏移），给 /state 和日志看。 */
export function isoLocal(ts) {
  const d = new Date(ts)
  const off = -d.getTimezoneOffset()
  const sign = off >= 0 ? '+' : '-'
  const abs = Math.abs(off)
  return (
    `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}` +
    `T${pad2(d.getHours())}:${pad2(d.getMinutes())}:${pad2(d.getSeconds())}` +
    `${sign}${pad2(Math.floor(abs / 60))}:${pad2(abs % 60)}`
  )
}

/** chatId 属于哪一种目标；认不出来给 ''。 */
export function kindOf(chatId) {
  const s = String(chatId ?? '')
  if (QQ_TARGET_RE.test(s)) return s.startsWith('private:') ? 'private' : 'group'
  if (SYSTEM_TARGET_RE.test(s) && s.length <= SYSTEM_TARGET_MAX) return 'system'
  return ''
}

/** 一行 targets 合不合法（保留名单在这一步单独判错）。 */
function targetKind(line) {
  if (QQ_TARGET_RE.test(line)) return 'qq'
  if (SYSTEM_TARGET_RE.test(line) && line.length <= SYSTEM_TARGET_MAX) return 'system'
  return ''
}

/**
 * 解析 targets 多行文本。
 * 注释（# 起到行尾）、空行忽略；去重保序；任何一行不合法 → 整份配置判错、返回空列表。
 * @returns {{ targets: string[], error: string }}
 */
export function parseTargets(text) {
  const lines = String(text ?? '').split(/\r?\n/)
  const targets = []
  const errors = []
  for (let i = 0; i < lines.length; i += 1) {
    let line = lines[i]
    const hash = line.indexOf('#')
    if (hash >= 0) line = line.slice(0, hash)
    line = line.trim()
    if (!line) continue
    const kind = targetKind(line)
    if (kind === 'system' && SYSTEM_RESERVED.has(line)) {
      errors.push(`第 ${i + 1} 行「${line}」是子智能体的常驻父会话，换了 Hub 手里还攥着旧的，不能换`)
      continue
    }
    if (!kind) {
      errors.push(`第 ${i + 1} 行「${line}」不是 private:QQ号 / group:群号 / system:后台会话全名（不认通配）`)
      continue
    }
    if (!targets.includes(line)) targets.push(line)
  }
  if (errors.length) return { targets: [], error: errors.join('；') }
  return { targets, error: '' }
}

function startOnDay(nowMs, h, m, dayOffset) {
  const d = new Date(nowMs)
  return new Date(d.getFullYear(), d.getMonth(), d.getDate() + dayOffset, h, m, 0, 0).getTime()
}

/**
 * 算最近一个已开始窗口、窗口是否开着、下一次什么时候开。
 * - key 归窗口起点那天；startMs 是最近一个「已开始」窗口的起点（窗口内外都这么取）
 * - 跨午夜（23:00–02:00）时 startMs 取昨天；含起点、不含终点
 * - 时间串非法 → 回默认 03:00–05:00，并把 error 带出去（模块不罢工）
 * @returns {{ start: string, end: string, key: string, open: boolean, startMs: number, nextStart: number, error: string }}
 */
export function windowOf(now, startText, endText) {
  const nowMs = num(now) ?? Date.now()
  let error = ''
  let start = hhmm(startText)
  let end = hhmm(endText)
  if (!start) {
    error = `窗口开始「${String(startText ?? '')}」不是 HH:mm，用默认 ${DEFAULT_START}`
    start = hhmm(DEFAULT_START)
  }
  if (!end) {
    const more = `窗口结束「${String(endText ?? '')}」不是 HH:mm，用默认 ${DEFAULT_END}`
    error = error ? `${error}；${more}` : more
    end = hhmm(DEFAULT_END)
  }
  let duration = (end.h * 60 + end.m - (start.h * 60 + start.m)) * 60000
  if (duration <= 0) duration += DAY_MS
  if (duration === DAY_MS) {
    error = error ? `${error}；开始和结束不能相同，用默认时段` : '窗口开始和结束不能相同，用默认 03:00–05:00'
    start = hhmm(DEFAULT_START)
    end = hhmm(DEFAULT_END)
    duration = (end.h * 60 + end.m - (start.h * 60 + start.m)) * 60000
  }

  const candidates = [startOnDay(nowMs, start.h, start.m, -1), startOnDay(nowMs, start.h, start.m, 0), startOnDay(nowMs, start.h, start.m, 1)]
  let startMs = candidates[0]
  for (const c of candidates) if (c <= nowMs) startMs = c
  let nextStart = candidates[candidates.length - 1]
  for (const c of candidates) {
    if (c > nowMs) {
      nextStart = c
      break
    }
  }
  const open = nowMs >= startMs && nowMs < startMs + duration
  return {
    start: hhmmText(start),
    end: hhmmText(end),
    key: dateKey(startMs),
    open,
    startMs,
    nextStart,
    error,
  }
}

/** session-444a258d-… → 444a258d；空值不炸。 */
export function shortId(sessionId) {
  const s = String(sessionId ?? '')
  if (!s) return ''
  if (s.startsWith('session-')) return s.slice(8, 16)
  return s.slice(0, 8)
}

/**
 * 三条到期条件 OR；0 = 关；ctx 拿不到（null）时不参与。
 * createdAt 缺失时用 firstSeenAt 起算。
 * @returns {{ age: boolean, ctx: boolean, req: boolean, any: boolean, ageDays: number|null, ctxTokens: number|null, requests: number|null }}
 */
export function due(entry, metrics, settings = {}, now = Date.now(), firstSeenAt = null) {
  const createdAt = num(entry?.createdAt) ?? num(firstSeenAt)
  const ageDays = createdAt === null ? null : Math.max(0, (now - createdAt) / DAY_MS)
  const maxAge = num(settings.maxAgeDays) ?? 3
  const maxCtx = num(settings.maxContextTokens) ?? 200000
  const maxReq = num(settings.maxRequests) ?? 0
  const ctxTokens = num(metrics?.contextTokens)
  const requests = num(metrics?.requests)
  const age = maxAge > 0 && ageDays !== null && ageDays >= maxAge
  const ctx = maxCtx > 0 && ctxTokens !== null && ctxTokens >= maxCtx
  const req = maxReq > 0 && requests !== null && requests >= maxReq
  return { age, ctx, req, any: age || ctx || req, ageDays, ctxTokens, requests }
}

/**
 * 单个目标的判定（§7.1 十一条，顺序不能换）。
 * 返回 action: 'rotate' | 'skip' | 'dry'，附 whyDetail（system: 的细因，给面板/日志看）。
 * kind 不传或传 '' = 按 QQ 规则走，老调用方不用改；
 * kind='system' 时忙只认 hubBusy（true/false/null=拿不到）、安静只看 lastSeenAt / idleSince。
 */
export function decide({
  entry = null,
  record = {},
  windowKey = '',
  windowStartMs = 0,
  inWindow = false,
  manual = false,
  force = false,
  running = false,
  lastActivityAt = null,
  now = Date.now(),
  cfg = {},
  settings = {},
  metrics = null,
  gateLimited = false,
  targeted = true,
  kind = '',
  hubBusy = null,
  lastSeenAt = null,
  idleSince = 0,
} = {}) {
  const checks = due(entry, metrics, settings, now, record?.firstSeenAt)
  const base = {
    due: { age: checks.age, ctx: checks.ctx, req: checks.req, any: checks.any },
    ageDays: checks.ageDays,
    ctxTokens: checks.ctxTokens,
    requests: checks.requests,
  }
  const skip = (why, whyDetail = '') => ({ action: 'skip', why, whyDetail, ...base })
  const isSystem = kind === 'system'

  // 1 不在 targets / 目标非法
  if (!targeted) return skip('bad-target')
  // 2 没有映射
  if (!entry) return skip('no-session')
  // 3 本窗口已经对这条会话换过（回滚把旧 entry 写回来时靠它挡住）
  if (record?.lastWindowKey && record.lastWindowKey === windowKey && record.fromSessionId && entry.sessionId === record.fromSessionId) {
    return skip('done-this-window')
  }
  // 4 主规则：本窗口开始之后建的会话不换
  const createdAt = num(entry.createdAt) ?? num(record?.firstSeenAt)
  if (createdAt !== null && windowStartMs > 0 && createdAt > windowStartMs) return skip('fresh')
  // 5 到期（force 只跳过这一条）
  if (!checks.any && !force) return skip('not-due')
  // 6 窗口外：手动路径不看窗口；urgent 只在体积到线时生效
  const urgent = settings.urgentOutsideWindow === true
  if (!manual && !inWindow && !(urgent && checks.ctx)) return skip('outside-window')
  // 7 调试模式
  if (cfg.debug === true) return skip('debug')
  // 8 演练
  if (cfg.dryRun === true || settings.dryRun === true) {
    return { action: 'dry', why: cfg.dryRun === true ? 'plugin-dry-run' : 'module-dry-run', whyDetail: '', ...base }
  }
  // 9 忙（system 只认 hubBusy；null = 拿不到这个信号，一律不换）
  if (isSystem) {
    if (hubBusy === null || hubBusy === undefined) return skip('busy-unknown')
    if (hubBusy) return skip('busy')
  } else if (running) {
    return skip('busy')
  }
  // 10 安静期
  let quiet = num(settings.quietMinutes)
  if (quiet === null) quiet = 10
  if (isSystem) {
    // 后台会话的 lastActivityAt 恒为 null：证据只认 bili 的 lastSeen，
    // 降级看模块自己观测到的全局空闲（idleSince=0 = 从没采到过）。缺证据绝不放行。
    const q = Math.max(quiet, SYSTEM_MIN_QUIET_MINUTES) * 60000
    const seenAt = num(lastSeenAt)
    if (seenAt !== null) {
      if (now - seenAt < q) return skip('not-quiet', 'seen-recent')
      const r0 = checks.age ? 'age' : checks.ctx ? 'ctx' : checks.req ? 'req' : 'force'
      return { action: 'rotate', reason: r0, whyDetail: 'seen', ...base }
    }
    const idleAt = num(idleSince) ?? 0
    if (idleAt > 0 && now - idleAt >= q) {
      const r1 = checks.age ? 'age' : checks.ctx ? 'ctx' : checks.req ? 'req' : 'force'
      return { action: 'rotate', reason: r1, whyDetail: 'idle', ...base }
    }
    return skip('not-quiet', idleAt > 0 ? 'idle-recent' : 'no-evidence')
  }
  if (gateLimited) quiet = Math.max(quiet, GATE_MIN_QUIET_MINUTES)
  const lastAt = num(lastActivityAt)
  if (lastAt === null || now - lastAt < quiet * 60000) return skip('not-quiet')
  // 11 换
  const reason = checks.age ? 'age' : checks.ctx ? 'ctx' : checks.req ? 'req' : 'force'
  return { action: 'rotate', reason, whyDetail: '', ...base }
}

/** 备份文件名：sessions.<人格id>.<YYYYMMDD-HHMMSS>[-n].json */
export function backupName(persona, ts, seq = 0) {
  const d = new Date(ts)
  const stamp =
    `${d.getFullYear()}${pad2(d.getMonth() + 1)}${pad2(d.getDate())}` +
    `-${pad2(d.getHours())}${pad2(d.getMinutes())}${pad2(d.getSeconds())}`
  const clean = String(persona ?? '').replace(/[^a-zA-Z0-9_-]/g, '') || 'unknown'
  const suffix = Number(seq) > 0 ? `-${Math.floor(Number(seq))}` : ''
  return `sessions.${clean}.${stamp}${suffix}.json`
}

/** 给日志/面板的年龄，保留一位小数。 */
export function round1(n) {
  return typeof n === 'number' && Number.isFinite(n) ? Math.round(n * 10) / 10 : null
}
