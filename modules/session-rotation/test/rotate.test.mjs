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
const sidA = 'session-aaaaaaaa-1111-4111-8111-111111111111'
const sidB = 'session-bbbbbbbb-2222-4222-8222-222222222222'
const sidC = 'session-cccccccc-3333-4333-8333-333333333333'
const sidS = 'session-ssssssss-4444-4444-8444-444444444444'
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
  }
}

function tmpRoot() {
  return mkdtempSync(join(tmpdir(), 'session-rotation-e2e-'))
}

async function boot({ sessions = fixture(), settings = {}, config = {}, seedState = null, dir = null, throwFor = [] } = {}) {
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
    turnRunning: (chatId) => busy.has(chatId),
  }

  const api = {
    id: 'session-rotation',
    dir: base,
    dataDir: (...p) => join(base, ...p),
    settings: () => settingsObj,
    saveSettings: () => {},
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

async function biliServer(payload) {
  const server = createServer((req, res) => {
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
    assert.deepEqual(Object.keys(snap).sort(), [A, B, C, S].sort(), '备份必须是换前整表')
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
