// 会话换新 · 纯函数单测（不碰插件、不碰 QQ、不写生产路径）
// 跑法：node --test modules/session-rotation/test/plan.test.mjs

import { test } from 'node:test'
import assert from 'node:assert/strict'

import {
  backupName,
  dateKey,
  decide,
  due,
  kindOf,
  parseTargets,
  shortId,
  windowOf,
} from '../lib/plan.mjs'

const DAY = 86400000
const T = (y, m, d, h = 0, min = 0) => new Date(y, m - 1, d, h, min, 0, 0).getTime()
const SID = 'session-aaaaaaaa-1111-4111-8111-111111111111'

// ---------- parseTargets ----------

test('parseTargets：合法两行、注释与空行、去重保序', () => {
  const r = parseTargets(`
    # 老板私聊
    private:10001
    group:20002
    private:10001   # 重复
  `)
  assert.equal(r.error, '')
  assert.deepEqual(r.targets, ['private:10001', 'group:20002'])
})

test('parseTargets：留空 = 不换任何聊天，无错', () => {
  assert.deepEqual(parseTargets(''), { targets: [], error: '' })
  assert.deepEqual(parseTargets('  \n # 只有注释\n'), { targets: [], error: '' })
})

test('parseTargets：裸数字 / 通配 / 空格 / 太短 → 整份判错、返回空', () => {
  for (const bad of ['123456789', 'group:*', 'private: 10001', 'group:12', '群:123456']) {
    const r = parseTargets(`private:10001\n${bad}`)
    assert.ok(r.error, `应当报错：${bad}`)
    assert.deepEqual(r.targets, [], `报错时不能返回任何目标：${bad}`)
    assert.match(r.error, /第 2 行/)
  }
})

// ---------- parseTargets / kindOf：system:*（P-1…P-5） ----------

test('P-1：system 精确名 + 带 scope 合法，与 QQ 行同份保序', () => {
  const r = parseTargets('private:10001\nsystem:demo\nsystem:bili-groupshare:understand')
  assert.equal(r.error, '')
  assert.deepEqual(r.targets, ['private:10001', 'system:demo', 'system:bili-groupshare:understand'])
})

test('P-2：kindOf 三种形态，认不出来给空串', () => {
  assert.equal(kindOf('private:10001'), 'private')
  assert.equal(kindOf('group:20002'), 'group')
  assert.equal(kindOf('system:demo'), 'system')
  assert.equal(kindOf('system:a:b'), 'system')
  assert.equal(kindOf('x'), '')
})

test('P-3：system 通配 / 畸形 / 超长逐个 → 整份判错、返回空，错误带行号', () => {
  const bads = [
    'system:*',
    'system:bili-*',
    'system:bili-groupshare:*',
    'system:',
    'system::x',
    'system:foo:',
    'system:foo::bar',
    'system:fo.o',
    'system:foo bar',
    'system:后台',
    'system:bili?',
    'SYSTEM:bili',
    `system:${'a'.repeat(200)}`,
  ]
  for (const bad of bads) {
    const r = parseTargets(`private:10001\n${bad}`)
    assert.ok(r.error, `应当报错：${bad}`)
    assert.deepEqual(r.targets, [], `报错时不能返回任何目标：${bad}`)
    assert.match(r.error, /第 2 行/)
  }
})

test('P-4：保留名单 system:ext-subagent-parent 硬拒，文案说清父会话', () => {
  const r = parseTargets('system:ext-subagent-parent')
  assert.ok(r.error)
  assert.match(r.error, /父会话/)
  assert.deepEqual(r.targets, [])
})

test('P-5：合法行 + 一行非法 → 合法行也不返回（整份判错没被改掉）', () => {
  const r = parseTargets('private:10001\nsystem:demo\nsystem:bili-groupshare:understand\nsystem:*')
  assert.ok(r.error)
  assert.deepEqual(r.targets, [])
})

// ---------- windowOf ----------

test('windowOf：普通窗口，含起点不含终点', () => {
  const inside = windowOf(T(2026, 12, 10, 4, 0), '03:00', '05:00')
  assert.equal(inside.open, true)
  assert.equal(inside.key, '2026-12-10')
  assert.equal(inside.startMs, T(2026, 12, 10, 3, 0))
  assert.equal(inside.nextStart, T(2026, 12, 11, 3, 0))

  const atStart = windowOf(T(2026, 12, 10, 3, 0), '03:00', '05:00')
  assert.equal(atStart.open, true)

  const atEnd = windowOf(T(2026, 12, 10, 5, 0), '03:00', '05:00')
  assert.equal(atEnd.open, false)
  assert.equal(atEnd.key, '2026-12-10', '窗口刚关，最近一个已开始窗口仍是今天 03:00')
  assert.equal(atEnd.nextStart, T(2026, 12, 11, 3, 0))
})

test('windowOf：窗口开始前取昨天起点，下一次是今天', () => {
  const w = windowOf(T(2026, 12, 10, 2, 0), '03:00', '05:00')
  assert.equal(w.open, false)
  assert.equal(w.key, '2026-12-09')
  assert.equal(w.startMs, T(2026, 12, 9, 3, 0))
  assert.equal(w.nextStart, T(2026, 12, 10, 3, 0))
})

test('windowOf：跨午夜 23:00–02:00', () => {
  const oneAm = windowOf(T(2026, 12, 10, 1, 0), '23:00', '02:00')
  assert.equal(oneAm.open, true)
  assert.equal(oneAm.key, '2026-12-09')
  assert.equal(oneAm.startMs, T(2026, 12, 9, 23, 0))
  assert.equal(oneAm.nextStart, T(2026, 12, 10, 23, 0))

  const tenPm = windowOf(T(2026, 12, 10, 22, 0), '23:00', '02:00')
  assert.equal(tenPm.open, false)
  assert.equal(tenPm.key, '2026-12-09')
  assert.equal(tenPm.nextStart, T(2026, 12, 10, 23, 0))

  const twoAm = windowOf(T(2026, 12, 10, 2, 0), '23:00', '02:00')
  assert.equal(twoAm.open, false, '终点不含')
})

test('windowOf：非法时间串回默认 03:00–05:00 并带 error', () => {
  for (const [a, b] of [['3:00', '05:00'], ['03:00', '25:00'], ['03:00', '03:00'], ['', '']]) {
    const w = windowOf(T(2026, 12, 10, 4, 0), a, b)
    assert.equal(w.start, '03:00')
    assert.equal(w.end, '05:00')
    assert.ok(w.error, `应当带 error：${a}/${b}`)
    assert.equal(w.open, true, '回默认后 04:00 在窗口里')
  }
})

// ---------- shortId / dateKey ----------

test('shortId：取 8 位；空值不炸', () => {
  assert.equal(shortId(SID), 'aaaaaaaa')
  assert.equal(shortId(''), '')
  assert.equal(shortId(null), '')
  assert.equal(shortId('short'), 'short')
})

test('dateKey：本地日期', () => {
  assert.equal(dateKey(T(2026, 12, 10, 4, 0)), '2026-12-10')
})

// ---------- due ----------

const settings = (over = {}) => ({
  maxAgeDays: 3,
  maxContextTokens: 200000,
  maxRequests: 0,
  quietMinutes: 10,
  urgentOutsideWindow: false,
  dryRun: false,
  ...over,
})

test('due：三条各自 OR；0 = 关', () => {
  const now = T(2026, 12, 10, 3, 5)
  const old = { createdAt: now - 4 * DAY }
  const fresh = { createdAt: now - 1 * DAY }
  assert.equal(due(old, null, settings(), now).age, true)
  assert.equal(due(fresh, null, settings(), now).age, false)

  const big = { contextTokens: 250000, requests: 9 }
  assert.equal(due(fresh, big, settings(), now).ctx, true)
  assert.equal(due(fresh, { contextTokens: 50000, requests: 9 }, settings({ maxAgeDays: 0 }), now).any, false)
  assert.equal(due(fresh, { contextTokens: 50000, requests: 11 }, settings({ maxAgeDays: 0, maxRequests: 10 }), now).req, true)
  assert.equal(due(fresh, { contextTokens: 50000, requests: 11 }, settings({ maxAgeDays: 0, maxRequests: 10 }), now).ctx, false)
})

test('due：ctx=null 时不参与；createdAt 缺失走 firstSeenAt', () => {
  const now = T(2026, 12, 10, 3, 5)
  const r = due({}, null, settings(), now, now - 9 * DAY)
  assert.equal(r.ctx, false, 'metrics 为 null 时体积不参与')
  assert.equal(r.age, true)
  assert.equal(r.ageDays, 9)
})

// ---------- decide ----------

function caseOf(over = {}) {
  const now = T(2026, 12, 10, 3, 5)
  return {
    entry: { sessionId: SID, createdAt: T(2026, 12, 1, 0) },
    record: {},
    windowKey: '2026-12-10',
    windowStartMs: T(2026, 12, 10, 3, 0),
    inWindow: true,
    manual: false,
    force: false,
    running: false,
    lastActivityAt: T(2026, 12, 10, 2, 0),
    now,
    cfg: {},
    settings: settings(),
    metrics: null,
    gateLimited: false,
    targeted: true,
    ...over,
  }
}

test('decide：1 不在 targets → bad-target', () => {
  assert.equal(decide(caseOf({ targeted: false })).why, 'bad-target')
})

test('decide：2 没有映射 → no-session', () => {
  assert.equal(decide(caseOf({ entry: null })).why, 'no-session')
})

test('decide：3 本窗口已对同一条会话换过 → done-this-window', () => {
  const c = caseOf()
  c.record = { lastWindowKey: '2026-12-10', fromSessionId: SID }
  assert.equal(decide(c).why, 'done-this-window')
})

test('decide：4 窗口开始后建的会话 → fresh（主规则）', () => {
  const c = caseOf({ entry: { sessionId: SID, createdAt: T(2026, 12, 10, 4, 0) } })
  assert.equal(decide(c).why, 'fresh')
})

test('decide：5 未到期 → not-due；force 可跳过', () => {
  const c = caseOf({ entry: { sessionId: SID, createdAt: T(2026, 12, 10, 1, 0) } })
  assert.equal(decide(c).why, 'not-due')
  assert.equal(decide({ ...c, force: true }).action, 'rotate')
  assert.equal(decide({ ...c, force: true }).reason, 'force')
})

test('decide：6 窗口外不换；manual 不看窗口；urgent 只看体积', () => {
  const c = caseOf({ inWindow: false })
  assert.equal(decide(c).why, 'outside-window')

  const manual = decide({ ...c, manual: true })
  assert.equal(manual.action, 'rotate')
  assert.equal(manual.reason, 'age')

  // 只有体积到线：会话是昨天建的（早于本窗口起点，所以不 fresh，年龄也不到线）
  const ctxBig = { contextTokens: 250000, requests: 2 }
  const ctxOnly = { ...c, entry: { sessionId: SID, createdAt: T(2026, 12, 9, 20, 0) }, metrics: ctxBig }
  assert.equal(decide(ctxOnly).why, 'outside-window')
  assert.equal(decide({ ...ctxOnly, settings: settings({ urgentOutsideWindow: true }) }).reason, 'ctx')

  const ageOnly = decide({ ...c, settings: settings({ urgentOutsideWindow: true }) })
  assert.equal(ageOnly.why, 'outside-window', 'urgent 不因为年龄到线就在窗口外换')
})

test('decide：7 调试模式 → debug', () => {
  assert.equal(decide(caseOf({ cfg: { debug: true } })).why, 'debug')
})

test('decide：8 演练 → dry（插件 / 模块）', () => {
  assert.equal(decide(caseOf({ cfg: { dryRun: true } })).why, 'plugin-dry-run')
  assert.equal(decide(caseOf({ settings: settings({ dryRun: true }) })).why, 'module-dry-run')
  assert.equal(decide(caseOf({ cfg: { dryRun: true } })).action, 'dry')
})

test('decide：9 忙 → busy；force 也跳不过', () => {
  assert.equal(decide(caseOf({ running: true })).why, 'busy')
  assert.equal(decide(caseOf({ running: true, force: true })).why, 'busy')
})

test('decide：10 安静期，未知 / 太近都不换；gateLimited 抬到 30 分钟', () => {
  assert.equal(decide(caseOf({ lastActivityAt: null })).why, 'not-quiet')
  const now = T(2026, 12, 10, 3, 5)
  assert.equal(decide(caseOf({ lastActivityAt: now - 3 * 60000 })).why, 'not-quiet')
  assert.equal(decide(caseOf({ lastActivityAt: now - 15 * 60000, gateLimited: true })).why, 'not-quiet')
  assert.equal(decide(caseOf({ lastActivityAt: now - 15 * 60000 })).action, 'rotate')
  assert.equal(decide(caseOf({ lastActivityAt: now - 31 * 60000, gateLimited: true })).action, 'rotate')
})

test('decide：11 到期原因 age / ctx / req / force', () => {
  assert.equal(decide(caseOf()).reason, 'age')
  assert.equal(decide(caseOf({ entry: { sessionId: SID, createdAt: T(2026, 12, 10, 2, 0) }, metrics: { contextTokens: 250000, requests: 9 } })).reason, 'ctx')
  assert.equal(
    decide(
      caseOf({
        entry: { sessionId: SID, createdAt: T(2026, 12, 10, 2, 0) },
        metrics: { contextTokens: 1000, requests: 9 },
        settings: settings({ maxAgeDays: 0, maxContextTokens: 0, maxRequests: 3 }),
      }),
    ).reason,
    'req',
  )
})

test('decide：force 跳不过 fresh（刚换过的不连换）', () => {
  const c = caseOf({ entry: { sessionId: SID, createdAt: T(2026, 12, 10, 4, 0) }, force: true })
  assert.equal(decide(c).why, 'fresh')
})

// ---------- decide：system: 的忙与安静（P-6…P-16） ----------

function sysCase(over = {}) {
  const now = T(2026, 12, 10, 3, 5)
  return {
    ...caseOf(),
    kind: 'system',
    lastActivityAt: null,
    hubBusy: false,
    lastSeenAt: now - 30 * 60000,
    idleSince: 0,
    ...over,
  }
}

test('P-6：system lastActivityAt=null、lastSeen 30 分钟前、hubBusy=false → rotate（reason=age）', () => {
  const d = decide(sysCase())
  assert.equal(d.action, 'rotate')
  assert.equal(d.reason, 'age')
  assert.equal(d.whyDetail, 'seen')
})

test('P-7：system lastSeen 3 分钟前 → not-quiet / seen-recent', () => {
  const now = T(2026, 12, 10, 3, 5)
  const d = decide(sysCase({ lastSeenAt: now - 3 * 60000 }))
  assert.equal(d.why, 'not-quiet')
  assert.equal(d.whyDetail, 'seen-recent')
})

test('P-8：system 没 lastSeen、idleSince=0 → not-quiet / no-evidence（null 不放行）', () => {
  const d = decide(sysCase({ lastSeenAt: null, idleSince: 0 }))
  assert.equal(d.why, 'not-quiet')
  assert.equal(d.whyDetail, 'no-evidence')
})

test('P-9：system 没 lastSeen、idleSince 30 分钟前 → rotate（降级证据 idle）', () => {
  const now = T(2026, 12, 10, 3, 5)
  const d = decide(sysCase({ lastSeenAt: null, idleSince: now - 30 * 60000 }))
  assert.equal(d.action, 'rotate')
  assert.equal(d.whyDetail, 'idle')
})

test('P-10：system 没 lastSeen、idleSince 3 分钟前 → not-quiet / idle-recent', () => {
  const now = T(2026, 12, 10, 3, 5)
  const d = decide(sysCase({ lastSeenAt: null, idleSince: now - 3 * 60000 }))
  assert.equal(d.why, 'not-quiet')
  assert.equal(d.whyDetail, 'idle-recent')
})

test('P-11：安静下限 5 分钟：quietMinutes=1 时 3 分钟前不换、6 分钟前换', () => {
  const now = T(2026, 12, 10, 3, 5)
  const s = settings({ quietMinutes: 1 })
  const r3 = decide(sysCase({ settings: s, lastSeenAt: now - 3 * 60000 }))
  assert.equal(r3.why, 'not-quiet')
  const r6 = decide(sysCase({ settings: s, lastSeenAt: now - 6 * 60000 }))
  assert.equal(r6.action, 'rotate')
})

test('P-12：system hubBusy=true → busy；force 也跳不过', () => {
  assert.equal(decide(sysCase({ hubBusy: true })).why, 'busy')
  assert.equal(decide(sysCase({ hubBusy: true, force: true })).why, 'busy')
})

test('P-13：system hubBusy=null（拿不到）→ busy-unknown', () => {
  assert.equal(decide(sysCase({ hubBusy: null })).why, 'busy-unknown')
})

test('P-14：演练先于忙（和 QQ 目标一致）', () => {
  const d = decide(sysCase({ hubBusy: true, cfg: { dryRun: true } }))
  assert.equal(d.action, 'dry')
  assert.equal(d.why, 'plugin-dry-run')
  const live = decide(sysCase({ hubBusy: true }))
  assert.equal(live.action, 'skip')
  assert.equal(live.why, 'busy')
})

test('P-15：回归 QQ 目标 running 仍是 busy、lastActivityAt=null 仍是 not-quiet、gateLimited 下限 30 不变', () => {
  assert.equal(decide(caseOf({ running: true })).why, 'busy')
  assert.equal(decide(caseOf({ lastActivityAt: null })).why, 'not-quiet')
  const now = T(2026, 12, 10, 3, 5)
  assert.equal(decide(caseOf({ lastActivityAt: now - 15 * 60000, gateLimited: true })).why, 'not-quiet')
  assert.equal(decide(caseOf({ lastActivityAt: now - 31 * 60000, gateLimited: true })).action, 'rotate')
})

test('P-16：回归 due 对 metrics=null 的 system 会话 ctx/req 不参与，年龄线照常', () => {
  const now = T(2026, 12, 10, 3, 5)
  const r = due({ createdAt: now - 9 * DAY }, null, settings(), now)
  assert.equal(r.ctx, false)
  assert.equal(r.req, false)
  assert.equal(r.age, true)
})

// ---------- backupName ----------

test('backupName：人格 id 清洗、同秒 -n、时间戳格式', () => {
  const ts = T(2026, 12, 10, 3, 1, 0)
  assert.equal(backupName('dafeiyu', ts), 'sessions.dafeiyu.20261210-030100.json')
  assert.equal(backupName('a/b:c', ts, 2), 'sessions.abc.20261210-030100-2.json')
  assert.equal(backupName('', ts), 'sessions.unknown.20261210-030100.json')
})
