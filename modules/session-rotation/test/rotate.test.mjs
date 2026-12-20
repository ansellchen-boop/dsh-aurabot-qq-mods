// 会话换新 · 假宿主端到端（临时目录当 dataDir，不碰插件 / QQ / 生产）
// 假 Hub 端到端：十四条端到端断言。
// 跑法：node --test modules/session-rotation/test/rotate.test.mjs

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { normalizeState, writeState } from '../lib/state.mjs'

const mod = await import('../index.mjs')

const T = (y, m, d, h = 0, min = 0) => new Date(y, m - 1, d, h, min, 0, 0).getTime()
const DAY = 86400000
const A = 'private:10001'
const B = 'group:20002'
const C = 'private:10003'
const S = 'system:demo'
const S2 = 'system:bili-groupshare:understand'
const sidA = 'session-aaaaaaaa-1111-4111-8111-111111111111'
const sidB = 'session-bbbbbbbb-2222-4222-8222-222222222222'
const sidC = 'session-cccccccc-3333-4333-8333-333333333333'
const sidS = 'session-ssssssss-4444-4444-8444-444444444444'
const sidS2 = 'session-tttttttt-7777-4777-8777-777777777777'
const OLD = T(2026, 12, 1)
const NOW = T(2026, 12, 10, 3, 5)
const WINDOW_START = T(2026, 12, 10, 3, 0)

const entry = (sid, createdAt, title = '') => ({
  sessionId: sid,
  mode: 'live',
  sessions: { live: sid },
  preset: 'aurabot-private',
  level: 'full',
  createdAt,
  title,
})

function fixture() {
  return {
    [A]: entry(sidA, OLD, 'QQ · 老板私聊'),
    [B]: entry(sidB, OLD, 'QQ 群 · 测试'),
    [C]: entry(sidC, OLD, 'QQ · 别人'),
    [S]: entry(sidS, OLD, '读懂回复'),
    [S2]: entry(sidS2, OLD, 'QQ · 群分享问一句'),
  }
}

function tmpRoot() {
  return mkdtempSync(join(tmpdir(), 'session-rotation-e2e-'))
}

async function boot({
  sessions = fixture(),
  settings = {},
  config = {},
  seedState = null,
  dir = null,
  throwFor = [],
  hubBusy = false,
  noBusy = false,
  biliOnRequest = null,
} = {}) {
  const base = dir || tmpRoot()
  const map = structuredClone(sessions)
  const calls = []
  const logs = []
  const routes = new Map()
  const commands = new Map()
  const handlers = {}
  const busy = new Set()
  const archived = new Set()
  let everyFn = null
  // 测试里用一个对象包住，钩子可以改 hubBusy / map 再触发竞态
  const ctx = { hubBusy, biliOnRequest }

  const settingsObj = {
    targets: '',
    maxAgeDays: 3,
    maxContextTokens: 200000,
    maxRequests: 0,
    windowStart: '03:00',
    windowEnd: '05:00',
    quietMinutes: 10,
    urgentOutsideWindow: false,
    biliUrl: '',
    dryRun: false,
    ...settings,
  }
  const configObj = {
    debug: false,
    dryRun: false,
    modules: { 'session-rotation': { enabled: true } },
    persona: { dataOwner: 'dafeiyu' },
    ...config,
  }

  if (seedState) writeState(base, normalizeState(seedState))

  const hub = {
    sessions: () => structuredClone(map),
    resetChat: (...args) => {
      calls.push(args)
      const chatId = args[0]
      if (throwFor.includes(chatId)) throw new Error('ENOSPC: no space left on device')
      if (!(chatId in map)) return false
      delete map[chatId]
      return true
    },
    turnRunning: noBusy ? undefined : (chatId) => busy.has(chatId),
    ...(noBusy ? {} : { busy: () => ctx.hubBusy === true || busy.size > 0 }),
  }

  const api = {
    id: 'session-rotation',
    dir: base,
    dataDir: (...p) => join(base, ...p),
    settings: () => settingsObj,
    saveSettings: (patch) => {
      Object.assign(settingsObj, patch)
      return { ...settingsObj }
    },
    config: () => configObj,
    log: {
      info: (m) => logs.push(['info', String(m)]),
      warn: (m) => logs.push(['warn', String(m)]),
      error: (m) => logs.push(['error', String(m)]),
      debug: (m) => logs.push(['debug', String(m)]),
    },
    on: (ev, fn) => {
      ;(handlers[ev] ||= []).push(fn)
    },
    onDispose: () => {},
    every: (ms, fn) => {
      everyFn = fn
    },
    command: (def) => commands.set(def.name, def),
    route: (path, fn) => routes.set(path, fn),
    core: {
      hub,
      http: { query: () => ({}), body: async (req) => req?.body || {} },
    },
    dsh: {
      workspaceRegistry: {
        archivedSessionIds: archived,
        archiveSession: async (id) => {
          archived.add(id)
        },
      },
    },
  }

  const exp = mod.default.setup(api)
  return {
    base,
    map,
    calls,
    logs,
    routes,
    commands,
    handlers,
    busy,
    archived,
    everyFn,
    ctx,
    settings: settingsObj,
    config: configObj,
    exp,
    api,
    cleanup: () => rmSync(base, { recursive: true, force: true }),
  }
}

function backupNames(base) {
  try {
    return readdirSync(join(base, 'backups'))
  } catch {
    return []
  }
}

async function biliServer(payload, onRequest = null) {
  const server = createServer(async (req, res) => {
    if (onRequest) await onRequest()
    res.setHeader('content-type', 'application/json')
    res.end(JSON.stringify(payload))
  })
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  const port = server.address().port
  return {
    url: `http://127.0.0.1:${port}`,
    close: () => new Promise((resolve) => server.close(resolve)),
  }
}

// ---------- 1 / 14：只动目标 + 备份 ----------

test('1：到点只对 targets 调 resetChat（只一个参数），备份是换前整表', async () => {
  const h = await boot({
    settings: { targets: `${A}\n${B}` },
    seedState: { lastActivityAt: { [A]: NOW - 3600000, [B]: NOW - 3600000 } },
  })
  try {
    const r = await h.exp.runRound({ now: NOW, manual: false })
    assert.equal(r.ok, true)
    assert.deepEqual(
      r.results.map((x) => [x.chatId, x.action, x.reason]),
      [
        [A, 'rotate', 'age'],
        [B, 'rotate', 'age'],
      ],
    )
    assert.equal(h.calls.length, 2)
    assert.deepEqual(h.calls, [[A], [B]], '不能有第二个参数（memoryResetAt）')
    assert.ok(!(A in h.map), '目标 A 的映射应删掉')
    assert.ok(!(B in h.map), '目标 B 的映射应删掉')
    assert.ok(C in h.map, '没点名的 C 原样')
    assert.ok(S in h.map, 'system:* 原样')
    assert.equal(h.map[C].sessionId, sidC)

    const names = backupNames(h.base)
    assert.equal(names.length, 1)
    assert.match(names[0], /^sessions\.dafeiyu\.\d{8}-\d{6}(-\d+)?\.json$/)
    const snap = JSON.parse(readFileSync(join(h.base, 'backups', names[0]), 'utf8'))
    assert.deepEqual(Object.keys(snap).sort(), [A, B, C, S, S2].sort(), '备份必须是换前整表')
    assert.equal(snap[A].sessionId, sidA)

    const state = h.exp.state()
    assert.equal(state.stats.rotated, 2)
    assert.equal(state.chats[A].archive, 'done', '归档回读应标 done')
    assert.equal(state.history[0].chatId, B, 'history 最新在最前')
    assert.ok(h.logs.some(([lv, m]) => lv === 'info' && m.startsWith('换新 ')))
  } finally {
    h.cleanup()
  }
})

test('2：同一窗口第二跳不连换；窗口开始后建的新会话判 fresh', async () => {
  const h = await boot({
    settings: { targets: `${A}\n${B}` },
    seedState: { lastActivityAt: { [A]: NOW - 3600000, [B]: NOW - 3600000 } },
  })
  try {
    await h.exp.runRound({ now: NOW, manual: false })
    assert.equal(h.calls.length, 2)
    // 换新后下一条消息会建新会话；这里模拟它已经建好
    h.map[A] = entry('session-dddddddd-5555-4555-8555-555555555555', WINDOW_START + 60000, 'QQ · 老板私聊')
    h.map[B] = entry('session-eeeeeeee-6666-4666-8666-666666666666', WINDOW_START + 60000, 'QQ 群 · 测试')
    const r2 = await h.exp.runRound({ now: NOW + 120000, manual: false })
    assert.equal(h.calls.length, 2, '第二跳不能再调 resetChat')
    assert.deepEqual(
      r2.results.map((x) => x.why),
      ['fresh', 'fresh'],
    )
  } finally {
    h.cleanup()
  }
})

// ---------- 3：忙不换 ----------

test('3：turnRunning=true → 不换，state 显示 gate.running', async () => {
  const h = await boot({ settings: { targets: A } })
  try {
    h.busy.add(A)
    const r = await h.exp.runRound({ now: NOW, manual: false })
    assert.equal(h.calls.length, 0)
    assert.equal(r.results[0].why, 'busy')
    const st = await h.routes.get('/state')({ method: 'GET', headers: { host: '127.0.0.1' } })
    assert.equal(st.targets[0].gate.running, true)
  } finally {
    h.cleanup()
  }
})

// ---------- 4：安静期 ----------

test('4：3 分钟前有动静 → not-quiet；30 分钟前 → 换', async () => {
  const h = await boot({
    settings: { targets: A },
    seedState: { lastActivityAt: { [A]: NOW - 3 * 60000 } },
  })
  try {
    const r1 = await h.exp.runRound({ now: NOW, manual: false })
    assert.equal(r1.results[0].why, 'not-quiet')
    assert.equal(h.calls.length, 0)
    h.exp.state().lastActivityAt[A] = NOW - 30 * 60000
    const r2 = await h.exp.runRound({ now: NOW + 1000, manual: false })
    assert.equal(r2.results[0].action, 'rotate')
    assert.equal(h.calls.length, 1)
  } finally {
    h.cleanup()
  }
})

// ---------- 5：演练 ----------

test('5：模块 / 插件 dryRun → 不调用，history 记 dryRun', async () => {
  const h1 = await boot({
    settings: { targets: A, dryRun: true },
    seedState: { lastActivityAt: { [A]: NOW - 3600000 } },
  })
  try {
    const r = await h1.exp.runRound({ now: NOW, manual: false })
    assert.equal(h1.calls.length, 0)
    assert.equal(r.results[0].action, 'dry')
    assert.equal(h1.exp.state().history[0].dryRun, true)
  } finally {
    h1.cleanup()
  }

  const h2 = await boot({
    settings: { targets: A },
    config: { dryRun: true },
    seedState: { lastActivityAt: { [A]: NOW - 3600000 } },
  })
  try {
    const r = await h2.exp.runRound({ now: NOW, manual: false })
    assert.equal(h2.calls.length, 0)
    assert.equal(r.results[0].why, 'plugin-dry-run')
  } finally {
    h2.cleanup()
  }
})

// ---------- 6：调试模式 ----------

test('6：cfg.debug=true 时 POST /run 拒绝', async () => {
  const h = await boot({ settings: { targets: A }, config: { debug: true } })
  try {
    const r = await h.exp.runRound({ now: NOW, manual: true })
    assert.equal(r.ok, false)
    assert.match(r.message, /调试模式/)

    const route = await h.routes.get('/run')({
      method: 'POST',
      headers: { host: '127.0.0.1' },
      body: {},
    })
    assert.equal(route.ok, false)
    assert.equal(h.calls.length, 0)
    assert.equal(h.handlers.activity.length, 1, 'activity 钩子要挂上')
  } finally {
    h.cleanup()
  }
})

// ---------- 7：窗口外 / urgent ----------

test('7：窗口外定时路径不换；urgent 开且体积到线才换；只有年龄到线不换', async () => {
  const noon = T(2026, 12, 10, 12, 0)
  const h = await boot({
    settings: { targets: A },
    seedState: { lastActivityAt: { [A]: noon - 3600000 } },
  })
  try {
    const r = await h.exp.runRound({ now: noon, manual: false })
    assert.equal(r.results[0].why, 'outside-window')
    assert.equal(h.calls.length, 0)
  } finally {
    h.cleanup()
  }

  const bili = await biliServer({ sessions: [{ id: sidA, contextTokens: 250000, requests: 9 }] })
  const h2 = await boot({
    sessions: { ...fixture(), [A]: entry(sidA, T(2026, 12, 9, 20, 0)) },
    settings: { targets: A, urgentOutsideWindow: true, biliUrl: bili.url },
    seedState: { lastActivityAt: { [A]: noon - 3600000 } },
  })
  try {
    const r = await h2.exp.runRound({ now: noon, manual: false })
    assert.equal(r.results[0].action, 'rotate')
    assert.equal(r.results[0].reason, 'ctx')
    assert.equal(h2.calls.length, 1)
  } finally {
    h2.cleanup()
    await bili.close()
  }

  const bili2 = await biliServer({ sessions: [{ id: sidA, contextTokens: 1000, requests: 9 }] })
  const h3 = await boot({
    settings: { targets: A, urgentOutsideWindow: true, biliUrl: bili2.url },
    seedState: { lastActivityAt: { [A]: noon - 3600000 } },
  })
  try {
    const r = await h3.exp.runRound({ now: noon, manual: false })
    assert.equal(r.results[0].why, 'outside-window')
    assert.equal(h3.calls.length, 0)
  } finally {
    h3.cleanup()
    await bili2.close()
  }
})

test('7b：窗口外手动 force 过闸就换；fresh 的 force 也跳不过', async () => {
  const noon = T(2026, 12, 10, 12, 0)
  const h = await boot({
    settings: { targets: A },
    seedState: { lastActivityAt: { [A]: noon - 3600000 } },
  })
  try {
    const r = await h.exp.runRound({ chatId: A, force: true, manual: true, now: noon })
    assert.equal(r.results[0].action, 'rotate')
    assert.equal(h.calls.length, 1)
  } finally {
    h.cleanup()
  }

  const h2 = await boot({
    settings: { targets: A },
    sessions: { ...fixture(), [A]: entry(sidA, T(2026, 12, 10, 11, 0)) },
    seedState: { lastActivityAt: { [A]: noon - 3600000 } },
  })
  try {
    const r = await h2.exp.runRound({ chatId: A, force: true, manual: true, now: noon })
    assert.equal(r.results[0].why, 'fresh')
    assert.equal(h2.calls.length, 0)
  } finally {
    h2.cleanup()
  }
})

// ---------- 8：重启 / 热加载 ----------

test('8：重新 setup 读回 state，lastRotatedAt 不变，判定一致', async () => {
  const h1 = await boot({
    settings: { targets: A },
    seedState: { lastActivityAt: { [A]: NOW - 3600000 } },
  })
  try {
    await h1.exp.runRound({ now: NOW, manual: false })
    const rotatedAt = h1.exp.state().chats[A].lastRotatedAt
    assert.ok(rotatedAt > 0)

    h1.map[A] = entry('session-dddddddd-5555-4555-8555-555555555555', WINDOW_START + 60000)
    const h2 = await boot({
      dir: h1.base,
      sessions: h1.map,
      settings: { targets: A },
      seedState: null,
    })
    assert.equal(h2.exp.state().chats[A].lastRotatedAt, rotatedAt, '重启后 lastRotatedAt 要读回来')
    const r = await h2.exp.runRound({ now: NOW + 60000, manual: false })
    assert.equal(r.results[0].why, 'fresh')
    assert.equal(h2.calls.length, 0)
  } finally {
    h1.cleanup()
  }
})

// ---------- 9：bili 精确 id / 不可达 ----------

test('9：bili 只认精确 id（|sub: 干扰不算）；bili 不可达时年龄线照常', async () => {
  const bili = await biliServer({
    sessions: [
      { id: sidA, contextTokens: 250000, requests: 9 },
      { id: `${sidA}|sub:03b3f8ddbd4f593f`, contextTokens: 501, requests: 1 },
    ],
  })
  const h = await boot({
    settings: { targets: A, maxAgeDays: 0, biliUrl: bili.url },
    seedState: { lastActivityAt: { [A]: NOW - 3600000 } },
  })
  try {
    const r = await h.exp.runRound({ now: NOW, manual: false })
    assert.equal(r.results[0].ctxTokens, 250000, '不能把 |sub: 的 501 当成父会话')
    assert.equal(r.results[0].reason, 'ctx')
    assert.equal(h.calls.length, 1)
  } finally {
    h.cleanup()
    await bili.close()
  }

  const h2 = await boot({
    settings: { targets: A, biliUrl: 'http://127.0.0.1:1' },
    seedState: { lastActivityAt: { [A]: NOW - 3600000 } },
  })
  try {
    const r = await h2.exp.runRound({ now: NOW, manual: false })
    assert.equal(r.results[0].action, 'rotate')
    assert.equal(r.results[0].reason, 'age')
    assert.equal(r.results[0].ctxTokens, null)
  } finally {
    h2.cleanup()
  }
})

// ---------- 10：别人换过（手动 /reset） ----------

test('10：夹具里 sessionId 变了 → 记 currentBy=external，不重复换', async () => {
  const h = await boot({
    settings: { targets: A },
    seedState: { lastActivityAt: { [A]: NOW - 3600000 } },
  })
  try {
    h.map[A] = entry('session-dddddddd-5555-4555-8555-555555555555', WINDOW_START + 120000)
    const r = await h.exp.runRound({ now: NOW, manual: false })
    assert.equal(h.calls.length, 0)
    assert.equal(r.results[0].why, 'fresh')
    assert.equal(h.exp.state().chats[A].currentBy, 'external')
  } finally {
    h.cleanup()
  }
})

// ---------- 11：一个失败不影响另一个 ----------

test('11：resetChat(B) 抛错 → B 记 lastError，A 照换', async () => {
  const h = await boot({
    settings: { targets: `${A}\n${B}` },
    throwFor: [B],
    seedState: { lastActivityAt: { [A]: NOW - 3600000, [B]: NOW - 3600000 } },
  })
  try {
    const r = await h.exp.runRound({ now: NOW, manual: false })
    assert.equal(h.calls.length, 2)
    assert.equal(r.results[0].action, 'rotate')
    assert.equal(r.results[1].action, 'failed')
    assert.match(h.exp.state().chats[B].lastError, /ENOSPC/)
    assert.equal(h.exp.state().stats.rotated, 1)
    assert.equal(h.exp.state().stats.failed, 1)
  } finally {
    h.cleanup()
  }
})

// ---------- 12：命令 + 模拟 ----------

test('12：模拟命令只回计划、不调用；真命令会换', async () => {
  const h = await boot({
    settings: { targets: A },
    seedState: { lastActivityAt: { [A]: Date.now() - 3600000 } },
  })
  try {
    const cmd = h.commands.get('换新')
    const text = await cmd.run(A, { chatId: A, messageId: 'sim', raw: { simulated: true } })
    assert.match(text, /【模拟】/)
    assert.equal(h.calls.length, 0)

    const real = await cmd.run(A, { chatId: A })
    assert.match(real, /换新了/)
    assert.equal(h.calls.length, 1)
  } finally {
    h.cleanup()
  }
})

// ---------- 13：路由闸门 ----------

test('13：GET /run 拒、跨站拒、陌生 Host 拒；/preview 不动映射', async () => {
  const h = await boot({
    settings: { targets: A },
    seedState: { lastActivityAt: { [A]: NOW - 3600000 } },
  })
  try {
    const run = h.routes.get('/run')
    const get = await run({ method: 'GET', headers: { host: '127.0.0.1' } })
    assert.equal(get.ok, false)

    const cross = await run({
      method: 'POST',
      headers: { host: '127.0.0.1', origin: 'http://evil.example' },
      body: {},
    })
    assert.equal(cross.ok, false)
    assert.match(cross.message, /跨站/)

    const badHost = await run({ method: 'POST', headers: { host: 'evil.example' }, body: {} })
    assert.equal(badHost.ok, false)
    assert.match(badHost.message, /Host/)

    const preview = await h.routes.get('/preview')({
      method: 'POST',
      headers: { host: '127.0.0.1' },
      body: {},
    })
    assert.equal(preview.ok, true)
    assert.equal(preview.dryRun, true)
    assert.equal(h.calls.length, 0, '/preview 永不动映射')

    const st = await h.routes.get('/state')({ method: 'GET', headers: { host: '127.0.0.1' } })
    assert.equal(st.ok, true)
    assert.equal(st.targets.length, 1)
    assert.equal(st.targets[0].chatId, A)
    assert.equal(st.window.start, '03:00')
    assert.equal(typeof st.window.open, 'boolean')
  } finally {
    h.cleanup()
  }
})

// ---------- 补：activity 钩子 ----------

test('activity：收到事件就把 lastActivityAt 记进状态', async () => {
  const h = await boot({ settings: { targets: A } })
  try {
    h.handlers.activity[0]({ kind: 'in', chatId: A, text: '在吗' })
    assert.ok(h.exp.state().lastActivityAt[A] > 0)
  } finally {
    h.cleanup()
  }
})

// ---------- system:* 端到端（E-1…E-24, S-2） ----------

const sysBili = (seenAt) => ({
  sessions: [
    { id: sidS, contextTokens: 90000, requests: 24, live: false, lastSeen: new Date(seenAt).toISOString() },
    { id: sidS2, contextTokens: 88000, requests: 24, live: false, lastSeen: new Date(seenAt).toISOString() },
    { id: sidA, contextTokens: 1000, requests: 1 },
  ],
})

test('E-1：点名一条后台会话 → 只对它调 resetChat（一个参数），备份是换前整表', async () => {
  const bili = await biliServer(sysBili(NOW - 30 * 60000))
  const h = await boot({ settings: { targets: S, biliUrl: bili.url } })
  try {
    const r = await h.exp.runRound({ now: NOW, manual: false })
    assert.equal(r.ok, true)
    assert.deepEqual(h.calls, [[S]], '只能有一个参数，不能带 memoryResetAt')
    assert.ok(!(S in h.map))
    assert.ok(S2 in h.map)
    assert.ok(A in h.map && B in h.map && C in h.map)
    const names = backupNames(h.base)
    assert.equal(names.length, 1)
    const snap = JSON.parse(readFileSync(join(h.base, 'backups', names[0]), 'utf8'))
    assert.deepEqual(Object.keys(snap).sort(), [A, B, C, S, S2].sort())
    assert.equal(h.exp.state().chats[S].archive, 'done')
    assert.equal(h.exp.state().history[0].chatId, S)
    assert.equal(h.exp.state().history[0].dryRun, false)
  } finally {
    h.cleanup()
    await bili.close()
  }
})

test('E-2：精确匹配 — 点 system:bili 不误伤 system:bili-danmaku', async () => {
  const biliMap = {
    [A]: entry(sidA, OLD),
    'system:bili': entry(sidS, OLD, 'QQ · 刷B站'),
    'system:bili-danmaku': entry(sidS2, OLD, 'QQ · B站弹幕'),
  }
  const bili = await biliServer(sysBili(NOW - 30 * 60000))
  const h = await boot({ sessions: biliMap, settings: { targets: 'system:bili', biliUrl: bili.url } })
  try {
    await h.exp.runRound({ now: NOW, manual: false })
    assert.deepEqual(h.calls, [['system:bili']])
    assert.equal(h.map['system:bili-danmaku'].sessionId, sidS2, '没点名的不许动')
  } finally {
    h.cleanup()
    await bili.close()
  }
})

test('E-3：带 scope 的全名命中（system:bili-groupshare:understand）', async () => {
  const bili = await biliServer(sysBili(NOW - 30 * 60000))
  const h = await boot({ settings: { targets: S2, biliUrl: bili.url } })
  try {
    await h.exp.runRound({ now: NOW, manual: false })
    assert.deepEqual(h.calls, [[S2]])
  } finally {
    h.cleanup()
    await bili.close()
  }
})

test('E-4：只点 QQ 目标时后台会话原样', async () => {
  const h = await boot({
    settings: { targets: A },
    seedState: { lastActivityAt: { [A]: NOW - 3600000 } },
  })
  try {
    await h.exp.runRound({ now: NOW, manual: false })
    assert.deepEqual(h.calls, [[A]])
    assert.ok(S in h.map && S2 in h.map)
  } finally {
    h.cleanup()
  }
})

test('E-5：全局忙 → 后台会话 busy 不换；/state 里 gate.hubBusy 与 gate.running 并存', async () => {
  const bili = await biliServer(sysBili(NOW - 30 * 60000))
  const h = await boot({ settings: { targets: S, biliUrl: bili.url }, hubBusy: true })
  try {
    const r = await h.exp.runRound({ now: NOW, manual: false })
    assert.equal(h.calls.length, 0)
    assert.equal(r.results[0].why, 'busy')
    const st = await h.routes.get('/state')({ method: 'GET', headers: { host: '127.0.0.1' } })
    assert.equal(st.targets[0].gate.hubBusy, true)
    assert.equal(st.targets[0].gate.running, false, 'turnRunning 对后台会话恒盲，两个信号要分得开')
  } finally {
    h.cleanup()
    await bili.close()
  }
})

test('E-6：别的 QQ 聊天在忙也算忙（hub.busy 是全局信号）', async () => {
  const bili = await biliServer(sysBili(NOW - 30 * 60000))
  const h = await boot({ settings: { targets: S, biliUrl: bili.url } })
  try {
    h.busy.add(A)
    const r = await h.exp.runRound({ now: NOW, manual: false })
    assert.equal(r.results[0].why, 'busy')
    assert.equal(h.calls.length, 0)
  } finally {
    h.cleanup()
    await bili.close()
  }
})

test('E-7：安静 — lastSeen 2 分钟前不换，30 分钟前换', async () => {
  const bili = await biliServer(sysBili(NOW - 2 * 60000))
  const h = await boot({ settings: { targets: S, biliUrl: bili.url } })
  try {
    const r1 = await h.exp.runRound({ now: NOW, manual: false })
    assert.equal(r1.results[0].why, 'not-quiet')
    assert.equal(h.calls.length, 0)
    const srv = await biliServer(sysBili(NOW - 30 * 60000))
    h.settings.biliUrl = srv.url
    const r2 = await h.exp.runRound({ now: NOW + 1000, manual: false })
    assert.equal(r2.results[0].action, 'rotate')
    assert.equal(h.calls.length, 1)
    await srv.close()
  } finally {
    h.cleanup()
    await bili.close()
  }
})

test('E-8：没证据不放行 — bili 没有这个 sid、刚启动走 idle-recent，置 0 后走 no-evidence', async () => {
  const bili = await biliServer({ sessions: [{ id: sidA, contextTokens: 1000, requests: 1 }] })
  const h = await boot({ settings: { targets: S, biliUrl: bili.url } })
  try {
    const r1 = await h.exp.runRound({ now: NOW, manual: false })
    assert.equal(r1.results[0].why, 'not-quiet')
    assert.equal(h.calls.length, 0)
    h.exp.state().lastBusyAt = 0
    const r2 = await h.exp.runRound({ now: NOW + 1000, manual: false })
    assert.equal(r2.results[0].why, 'not-quiet')
    assert.equal(r2.results[0].whyDetail, 'no-evidence')
    assert.equal(h.calls.length, 0)
  } finally {
    h.cleanup()
    await bili.close()
  }
})

test('E-9：降级证据 — 没 lastSeen 但全局空闲采到过 30 分钟前 → rotate', async () => {
  const bili = await biliServer({ sessions: [{ id: sidA, contextTokens: 1000, requests: 1 }] })
  const h = await boot({ settings: { targets: S, biliUrl: bili.url } })
  try {
    h.exp.state().lastBusyAt = NOW - 30 * 60000
    const r = await h.exp.runRound({ now: NOW, manual: false })
    assert.equal(r.results[0].action, 'rotate')
    assert.equal(r.results[0].whyDetail, 'idle')
    assert.equal(h.calls.length, 1)
  } finally {
    h.cleanup()
    await bili.close()
  }
})

test('E-10：C3 复读 — bili 请求期间 sessionId 被换掉 → raced 不换，下一跳记 external', async () => {
  const h = await boot({ settings: { targets: S, biliUrl: 'http://127.0.0.1:9' } })
  let hooked = false
  const bili = await biliServer(sysBili(NOW - 30 * 60000), async () => {
    if (hooked) return
    hooked = true
    h.map[S] = entry('session-zzzzzzzz-8888-4888-8888-888888888888', OLD)
  })
  h.settings.biliUrl = bili.url
  try {
    const r = await h.exp.runRound({ now: NOW, manual: false })
    assert.equal(h.calls.length, 0)
    assert.equal(r.results[0].why, 'raced')
    h.map[S] = entry('session-zzzzzzzz-8888-4888-8888-888888888888', WINDOW_START + 60000)
    await h.exp.runRound({ now: NOW + 1000, manual: false })
    assert.equal(h.exp.state().chats[S].currentBy, 'external')
  } finally {
    h.cleanup()
    await bili.close()
  }
})

test('E-11：C3 忙复查 — bili 请求期间全局忙了 → busy 不换', async () => {
  const h = await boot({ settings: { targets: S, biliUrl: 'http://127.0.0.1:9' } })
  let hooked = false
  const bili = await biliServer(sysBili(NOW - 30 * 60000), async () => {
    if (hooked) return
    hooked = true
    h.ctx.hubBusy = true
  })
  h.settings.biliUrl = bili.url
  try {
    const r = await h.exp.runRound({ now: NOW, manual: false })
    assert.equal(h.calls.length, 0)
    assert.equal(r.results[0].why, 'busy')
  } finally {
    h.cleanup()
    await bili.close()
  }
})

test('E-12：C3 复读发现已被换掉 — 映射没了 → no-session 不调用', async () => {
  const h = await boot({ settings: { targets: S, biliUrl: 'http://127.0.0.1:9' } })
  let hooked = false
  const bili = await biliServer(sysBili(NOW - 30 * 60000), async () => {
    if (hooked) return
    hooked = true
    delete h.map[S]
  })
  h.settings.biliUrl = bili.url
  try {
    const r = await h.exp.runRound({ now: NOW, manual: false })
    assert.equal(h.calls.length, 0)
    assert.equal(r.results[0].why, 'no-session')
  } finally {
    h.cleanup()
    await bili.close()
  }
})

test('E-13：同窗口不连换（后台版）— 换完新建判 fresh，旧 entry 写回判 done-this-window', async () => {
  const bili = await biliServer(sysBili(NOW - 30 * 60000))
  const h = await boot({ settings: { targets: S, biliUrl: bili.url } })
  try {
    await h.exp.runRound({ now: NOW, manual: false })
    assert.equal(h.calls.length, 1)
    h.map[S] = entry('session-dddddddd-5555-4555-8555-555555555555', WINDOW_START + 60000)
    const r2 = await h.exp.runRound({ now: NOW + 60000, manual: false })
    assert.equal(r2.results[0].why, 'fresh')
    assert.equal(h.calls.length, 1)
    h.map[S] = entry(sidS, OLD)
    const r3 = await h.exp.runRound({ now: NOW + 120000, manual: false })
    assert.equal(r3.results[0].why, 'done-this-window')
    assert.equal(h.calls.length, 1)
  } finally {
    h.cleanup()
    await bili.close()
  }
})

test('E-14：缺 hub.busy — 后台会话 busy-unknown 不换；QQ 目标仍按 30 分钟下限', async () => {
  const bili = await biliServer(sysBili(NOW - 30 * 60000))
  const h = await boot({
    settings: { targets: `${S}\n${A}`, biliUrl: bili.url },
    noBusy: true,
    seedState: { lastActivityAt: { [A]: NOW - 15 * 60000 } },
  })
  try {
    const r = await h.exp.runRound({ now: NOW, manual: false })
    const byId = Object.fromEntries(r.results.map((x) => [x.chatId, x]))
    assert.equal(byId[S].why, 'busy-unknown')
    assert.equal(byId[A].why, 'not-quiet', 'gateLimited 下 15 分钟不够 30 分钟下限')
    assert.equal(h.calls.length, 0)
  } finally {
    h.cleanup()
    await bili.close()
  }
})

test('E-15：归档重试上限 — 后台会话 12 次后 unknown、QQ 3 次后 unknown；实参只有一个', async () => {
  const bili = await biliServer(sysBili(NOW - 30 * 60000))
  const archiveArgs = []
  const h = await boot({ settings: { targets: `${S}\n${A}`, biliUrl: bili.url } })
  h.api.dsh.workspaceRegistry.archiveSession = async (...args) => {
    archiveArgs.push(args)
    throw new Error('active session')
  }
  h.exp.state().lastActivityAt[A] = NOW - 3600000
  try {
    await h.exp.runRound({ now: NOW, manual: false })
    assert.equal(h.calls.length, 2, 'S 和 A 都应该真换了')
    for (let i = 0; i < 16; i += 1) {
      await h.exp.runRound({ now: NOW + (i + 1) * 60000, manual: false })
    }
    assert.equal(h.exp.state().chats[S].archive, 'unknown', '后台会话 12 次后标 unknown')
    assert.equal(h.exp.state().chats[A].archive, 'unknown', 'QQ 目标 3 次后标 unknown')
    assert.ok(archiveArgs.length > 0)
    assert.ok(archiveArgs.every((a) => a.length === 1), 'archiveSession 永不传第二个参数（stopActivity）')
    assert.ok(h.logs.some(([lv, m]) => lv === 'warn' && m.includes('归档未确认')))
  } finally {
    h.cleanup()
    await bili.close()
  }
})

test('E-16：演练 — 模块 dryRun 时不调用、history 记 dryRun；/preview 同样不动映射', async () => {
  const bili = await biliServer(sysBili(NOW - 30 * 60000))
  const h = await boot({ settings: { targets: S, biliUrl: bili.url, dryRun: true } })
  try {
    const r = await h.exp.runRound({ now: NOW, manual: false })
    assert.equal(h.calls.length, 0)
    assert.equal(r.results[0].action, 'dry')
    assert.equal(h.exp.state().history[0].dryRun, true)
    h.settings.dryRun = false
    const pv = await h.routes.get('/preview')({
      method: 'POST',
      headers: { host: '127.0.0.1' },
      body: { chatId: S },
    })
    assert.equal(pv.ok, true)
    assert.equal(h.calls.length, 0)
    assert.ok(S in h.map)
  } finally {
    h.cleanup()
    await bili.close()
  }
})

test('E-17：手动 — hubBusy 时 /run force 仍 busy 不换；空闲安静时换', async () => {
  const bili = await biliServer(sysBili(NOW - 30 * 60000))
  const h = await boot({ settings: { targets: S, biliUrl: bili.url }, hubBusy: true })
  try {
    const r1 = await h.exp.runRound({ chatId: S, force: true, manual: true, now: NOW })
    assert.equal(r1.results[0].why, 'busy')
    assert.equal(h.calls.length, 0)
    h.ctx.hubBusy = false
    await h.exp.runRound({ chatId: S, force: true, manual: true, now: NOW + 1000 })
    assert.deepEqual(h.calls, [[S]])
  } finally {
    h.cleanup()
    await bili.close()
  }
})

test('E-18：手动也跳不过点名 — 没在 targets 里的 system 名 → bad-target', async () => {
  const h = await boot({ settings: { targets: S } })
  try {
    const route = await h.routes.get('/run')({
      method: 'POST',
      headers: { host: '127.0.0.1' },
      body: { chatId: 'system:not-in-targets', force: true },
    })
    assert.equal(route.ok, false)
    assert.equal(route.results[0].why, 'bad-target')
    assert.equal(h.calls.length, 0)
  } finally {
    h.cleanup()
  }
})

test('E-19：命令 — 模拟消息里的 /换新 只回计划不调用', async () => {
  const bili = await biliServer(sysBili(NOW - 30 * 60000))
  const h = await boot({ settings: { targets: S, biliUrl: bili.url } })
  try {
    const cmd = h.commands.get('换新')
    const text = await cmd.run(S, { chatId: S, messageId: 'sim', raw: { simulated: true } })
    assert.match(text, /【模拟】/)
    assert.equal(h.calls.length, 0)
  } finally {
    h.cleanup()
    await bili.close()
  }
})

test('E-20：备份写不出来就不换（后台会话版）— backups 被占成文件 → backup-failed', async () => {
  const bili = await biliServer(sysBili(NOW - 30 * 60000))
  const h = await boot({ settings: { targets: S, biliUrl: bili.url } })
  try {
    const { writeFileSync } = await import('node:fs')
    writeFileSync(join(h.base, 'backups'), '占位')
    const r = await h.exp.runRound({ now: NOW, manual: false })
    assert.equal(r.results[0].action, 'failed')
    assert.equal(r.results[0].why, 'backup-failed')
    assert.equal(h.calls.length, 0)
  } finally {
    h.cleanup()
    await bili.close()
  }
})

test('E-21：一个失败不影响另一个 — S 换了、S2 抛错记 failed', async () => {
  const bili = await biliServer(sysBili(NOW - 30 * 60000))
  const h = await boot({ settings: { targets: `${S}\n${S2}`, biliUrl: bili.url }, throwFor: [S2] })
  try {
    const r = await h.exp.runRound({ now: NOW, manual: false })
    const byId = Object.fromEntries(r.results.map((x) => [x.chatId, x]))
    assert.equal(byId[S].action, 'rotate')
    assert.equal(byId[S2].action, 'failed')
    assert.ok(h.exp.state().chats[S2].lastError)
  } finally {
    h.cleanup()
    await bili.close()
  }
})

test('E-22：resetChat 返回 false（entry 已不在）→ no-session，不算失败', async () => {
  const bili = await biliServer(sysBili(NOW - 30 * 60000))
  const h = await boot({ settings: { targets: S, biliUrl: bili.url } })
  const origReset = h.api.core.hub.resetChat
  h.api.core.hub.resetChat = (...args) => {
    h.calls.push(args)
    return false
  }
  try {
    const failedBefore = h.exp.state().stats.failed
    const r = await h.exp.runRound({ now: NOW, manual: false })
    assert.equal(r.results[0].why, 'no-session')
    assert.equal(h.exp.state().stats.failed, failedBefore)
  } finally {
    h.api.core.hub.resetChat = origReset
    h.cleanup()
    await bili.close()
  }
})

test('E-23：/state 带 kind、minutesSinceSeen、evidence；顶层 busyKnown/systemSessions/hasLastSeen', async () => {
  const bili = await biliServer(sysBili(NOW - 30 * 60000))
  const h = await boot({ settings: { targets: S, biliUrl: bili.url } })
  try {
    const st = await h.routes.get('/state')({ method: 'GET', headers: { host: '127.0.0.1' } })
    assert.equal(st.ok, true)
    const row = st.targets[0]
    assert.equal(row.kind, 'system')
    assert.equal(typeof row.gate.minutesSinceSeen, 'number')
    assert.equal(row.gate.evidence, 'lastSeen')
    assert.equal(st.busyKnown, true)
    assert.ok(st.systemSessions.some((s) => s.chatId === S && s.targeted === true))
    assert.ok(st.systemSessions.some((s) => s.chatId === S2 && s.targeted === false))
    assert.equal(st.bili.hasLastSeen, true)
  } finally {
    h.cleanup()
    await bili.close()
  }
})

test('E-25：/state 的 chatOptions 汇总会话表 + 白名单 + 已点名，带 targeted 标记', async () => {
  const h = await boot({
    settings: { targets: `${A}\nsystem:ghost` },
    config: {
      ownerQQ: '10001',
      allow: { groups: ['20002', '30003'], private: ['40004'] },
      chatModels: { groups: { 50005: {} }, privates: {} },
    },
  })
  try {
    const st = await h.routes.get('/state')({ method: 'GET', headers: { host: '127.0.0.1' } })
    assert.equal(st.ok, true)
    const byId = new Map(st.chatOptions.map((c) => [c.chatId, c]))
    for (const id of [A, B, C, S, S2, 'group:30003', 'private:40004', 'group:50005', 'system:ghost']) {
      assert.ok(byId.has(id), `chatOptions 缺 ${id}`)
    }
    assert.equal(byId.get(A).targeted, true)
    assert.equal(byId.get(B).targeted, false)
    assert.equal(byId.get(A).title, 'QQ · 老板私聊')
    assert.equal(byId.get('group:30003').kind, 'group')
    assert.equal(byId.get('private:40004').kind, 'private')
    assert.equal(byId.get('system:ghost').targeted, true)
    const rank = { private: 0, group: 1, system: 2 }
    const kinds = st.chatOptions.map((c) => rank[c.kind])
    assert.deepEqual(kinds, [...kinds].sort((x, y) => x - y))
  } finally {
    h.cleanup()
  }
})

test('E-24：启动日志含「后台会话 支持」；noBusy 夹具含「不支持」', async () => {
  const h1 = await boot({ settings: { targets: S } })
  try {
    assert.ok(h1.logs.some(([, m]) => m.includes('后台会话 支持')))
  } finally {
    h1.cleanup()
  }
  const h2 = await boot({ settings: { targets: S }, noBusy: true })
  try {
    assert.ok(h2.logs.some(([, m]) => m.includes('后台会话 不支持')))
  } finally {
    h2.cleanup()
  }
})

test('S-2：重新加载就重置空闲证据 — 很旧的 lastBusyAt 不会被带进新实例', async () => {
  const h1 = await boot({
    settings: { targets: S },
    seedState: { lastBusyAt: Date.now() - DAY, lastActivityAt: { [A]: NOW - 3600000 } },
  })
  try {
    assert.ok(h1.exp.state().lastBusyAt >= Date.now() - 60000, '启动对齐后 lastBusyAt 应被重置到最近')
  } finally {
    h1.cleanup()
  }
})

test('M-1：总开关关了 timer 一轮不换、手动 /run 被拒、state.masterOn=false', async () => {
  const h = await boot({ settings: { targets: A, masterSwitch: false } })
  try {
    const r = await h.exp.runRound({ now: NOW, manual: false, by: 'timer' })
    assert.equal(r.ok, false)
    assert.equal(r.masterOff, true)
    assert.equal(h.calls.length, 0, '关了不能调 resetChat')
    assert.ok(A in h.map, '会话映射不能动')
    const m = await h.routes.get('/run')({ method: 'POST', headers: { host: '127.0.0.1' }, body: {} })
    assert.equal(m.ok, false)
    assert.equal(h.calls.length, 0)
    const st = await h.routes.get('/state')({ method: 'GET', headers: { host: '127.0.0.1' } })
    assert.equal(st.masterOn, false)
  } finally {
    h.cleanup()
  }
})

test('M-2：总开关重开后恢复换新；/preview 在关着时也拒', async () => {
  const h = await boot({
    settings: { targets: A, masterSwitch: false },
    seedState: { lastActivityAt: { [A]: NOW - 3600000 } },
  })
  try {
    const p = await h.routes.get('/preview')({ method: 'POST', headers: { host: '127.0.0.1' }, body: {} })
    assert.equal(p.ok, false)
    assert.equal(h.calls.length, 0)
    h.settings.masterSwitch = true
    const r = await h.exp.runRound({ now: NOW, manual: true, force: true, by: 'manual' })
    assert.equal(r.ok, true)
    assert.deepEqual(h.calls, [[A]])
  } finally {
    h.cleanup()
  }
})

test('M-3：/toggle 只认布尔 — 非法值被拒、合法值写入设置并可回读', async () => {
  const h = await boot({ settings: { targets: A } })
  try {
    for (const bad of [{}, { on: 0 }, { on: 'false' }, { on: null }]) {
      const r = await h.routes.get('/toggle')({ method: 'POST', headers: { host: '127.0.0.1' }, body: bad })
      assert.equal(r.ok, false, `非法值应拒：${JSON.stringify(bad)}`)
      assert.notEqual(h.settings.masterSwitch, false, '非法值不能改成关')
    }
    const off = await h.routes.get('/toggle')({ method: 'POST', headers: { host: '127.0.0.1' }, body: { on: false } })
    assert.equal(off.ok, true)
    assert.equal(off.masterOn, false)
    assert.equal(h.settings.masterSwitch, false)
    const on = await h.routes.get('/toggle')({ method: 'POST', headers: { host: '127.0.0.1' }, body: { on: true } })
    assert.equal(on.ok, true)
    assert.equal(h.settings.masterSwitch, true)
    const st = await h.routes.get('/state')({ method: 'GET', headers: { host: '127.0.0.1' } })
    assert.equal(st.masterOn, true)
  } finally {
    h.cleanup()
  }
})

test('M-4：轮次中途点停手 — 本轮剩余目标不再换，stoppedMidRound=true', async () => {
  const h = await boot({ settings: { targets: `${A}\n${B}` }, seedState: { lastActivityAt: { [A]: NOW - 3600000, [B]: NOW - 3600000 } } })
  try {
    const orig = h.api.core.hub.resetChat
    h.api.core.hub.resetChat = (...args) => {
      const r = orig(...args)
      h.settings.masterSwitch = false // 第一条换完就点停手
      return r
    }
    const r = await h.exp.runRound({ now: NOW, manual: false, by: 'timer' })
    assert.equal(r.stoppedMidRound, true)
    assert.deepEqual(h.calls, [[A]], 'B 不能在本轮被换')
    assert.ok(B in h.map, 'B 的映射要留着')
  } finally {
    h.cleanup()
  }
})

test('M-5：停手时 /state 判定列显示已停手，不是会换', async () => {
  const h = await boot({ settings: { targets: A, masterSwitch: false }, seedState: { lastActivityAt: { [A]: NOW - 3600000 } } })
  try {
    const st = await h.routes.get('/state')({ method: 'GET', headers: { host: '127.0.0.1' } })
    assert.equal(st.targets[0].judge.why, 'master-off')
    assert.equal(st.targets[0].judge.label, '已停手')
  } finally {
    h.cleanup()
  }
})
