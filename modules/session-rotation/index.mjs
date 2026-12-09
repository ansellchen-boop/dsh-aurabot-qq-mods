// 会话换新：每天低峰窗口检查点名的聊天，会话太老 / 上下文太大就调 hub.resetChat(chatId)。
// 六条铁律：
//   1 永不传 memoryResetAt（只调 resetChat(chatId)）
//   2 只换 targets 点名的 private:/group:，留空不换，system:* 硬拒
//   3 忙不换 + 安静期；回合进行中换新会丢那一轮
//   4 不直接写 sessions.json；状态/备份只写 api.dataDir()，一律 tmp + rename
//   5 不发消息
//   6 写接口 crossGuard + POST；模拟命令只回计划

import { join } from 'node:path'

import { createBili } from './lib/bili.mjs'
import {
  decide,
  due,
  isoLocal,
  parseTargets,
  round1,
  shortId,
  windowOf,
} from './lib/plan.mjs'
import { appendHistory, readState, writeBackup, writeState } from './lib/state.mjs'

const VERSION = '0.1.0'
const ID = 'session-rotation'
const TICK_MS = 60_000

const SETTING_DEFAULTS = {
  targets: '',
  maxAgeDays: 3,
  maxContextTokens: 200000,
  maxRequests: 0,
  windowStart: '03:00',
  windowEnd: '05:00',
  quietMinutes: 10,
  urgentOutsideWindow: false,
  biliUrl: 'http://127.0.0.1:18787',
  dryRun: false,
}

const WHY_LABELS = {
  'bad-target': '没点名',
  'no-session': '还没会话',
  'done-this-window': '本窗口已换过',
  fresh: '会话还新',
  'not-due': '未到期',
  'outside-window': '窗口外',
  debug: '调试模式',
  'plugin-dry-run': '插件演练',
  'module-dry-run': '模块演练',
  busy: '正在回合中',
  'not-quiet': '刚有动静',
  'config-error': '配置有误',
  preview: '只演练',
}

const REASON_LABELS = { age: '年龄', ctx: '上下文', req: '请求数', force: '手动' }

function reasonText(reason) {
  return REASON_LABELS[reason] || reason || ''
}

function whyText(why) {
  return WHY_LABELS[why] || why || ''
}

function jsonLine(kind, obj) {
  return `${kind} ${JSON.stringify(obj)}`
}

function isSimulated(msg) {
  return msg?.raw?.simulated === true || msg?.messageId === 'sim'
}

export default {
  id: ID,
  name: '会话换新',
  version: VERSION,
  api: 1,
  description:
    '每天低峰窗口检查点名的聊天：会话太老或上下文太大就换新（只删会话映射，下一条消息自动开新会话；不碰记忆、不发消息）。',
  category: 'social',
  navGroup: 'system',
  tags: ['会话', '换新', '上下文', '自动'],
  author: 'ansellchen-boop',
  license: 'MIT',
  minPluginVersion: '1.3.2',
  requires: [],
  capabilities: ['filesystem', 'network', 'plugin-config', 'plugin-internals'],
  panel: 'panel.js',
  defaults: { ...SETTING_DEFAULTS },
  settings: [
    {
      key: 'targets',
      label: '要换新的聊天',
      type: 'textarea',
      hint: '每行一个 private:QQ号 或 group:群号；# 开头是注释。留空 = 什么都不换，system:* 一律拒绝',
    },
    { key: 'maxAgeDays', label: '会话最多用几天', type: 'number', min: 0, max: 365, step: 1, hint: '0 = 不按年龄。默认 3 天' },
    {
      key: 'maxContextTokens',
      label: '上下文 token 上限',
      type: 'number',
      min: 0,
      max: 2000000,
      step: 10000,
      hint: '0 = 不按体积。数据来自 bili，默认 20 万',
    },
    { key: 'maxRequests', label: '请求数上限', type: 'number', min: 0, max: 100000, step: 10, hint: '0 = 不按请求数（默认关）' },
    { key: 'windowStart', label: '窗口开始', type: 'text', hint: 'HH:mm，进程本地时区。默认 03:00' },
    { key: 'windowEnd', label: '窗口结束', type: 'text', hint: 'HH:mm，可跨午夜；含起点不含终点。默认 05:00' },
    { key: 'quietMinutes', label: '安静多久才换', type: 'number', min: 0, max: 1440, step: 1, hint: '该聊天最后一次收发消息距今的分钟数，默认 10' },
    { key: 'urgentOutsideWindow', label: '窗口外也换（只看体积）', type: 'switch', hint: '默认关；开了也只有上下文到线的会话会在白天换' },
    { key: 'biliUrl', label: 'bili 地址', type: 'text', hint: '留空 = 不用体积和请求数维度。默认 http://127.0.0.1:18787' },
    { key: 'dryRun', label: '只演练不真换', type: 'switch', hint: '模块自己的演练开关；开一晚看日志「演练」行' },
  ],

  setup(api) {
    // ---------- 能力自检 ----------
    const hub = api?.core?.hub
    if (!hub || typeof hub.resetChat !== 'function' || typeof hub.sessions !== 'function') {
      throw new Error('这个插件版本没有 hub.resetChat / hub.sessions，会话换新不启动')
    }
    const gateLimited = typeof hub.turnRunning !== 'function'
    const dataDir = api.dataDir()

    // ---------- 配置与状态 ----------
    const settingsNow = () => ({ ...SETTING_DEFAULTS, ...(api.settings() || {}) })
    const pluginConfig = () => {
      try {
        return api.config() || {}
      } catch {
        return {}
      }
    }
    const personaId = () => {
      const p = pluginConfig()?.persona || {}
      return String(p.dataOwner || p.current || 'unknown')
    }

    const boot = readState(dataDir, api.log)
    const state = boot.state
    const bili = createBili(() => settingsNow().biliUrl)
    let inFlight = false
    const lastSkip = new Map()
    let lastConfigError = ''

    function persist() {
      try {
        writeState(dataDir, state)
      } catch (error) {
        api.log.warn(`状态写不进去（这一跳记账没落盘）：${error?.message || error}`)
      }
    }

    function safeSessions() {
      try {
        const m = hub.sessions()
        return m && typeof m === 'object' ? m : {}
      } catch (error) {
        api.log.warn(`读会话表失败：${error?.message || error}`)
        return {}
      }
    }

    function registry() {
      try {
        const d = api.dsh || api.core?.dsh
        if (!d) return null
        if (d.workspaceRegistry) return d.workspaceRegistry
        if (typeof d.get === 'function') return d.get('workspaceRegistry') || null
      } catch {
        // 拿不到就降级 unknown
      }
      return null
    }

    // ---------- 状态对齐（只记事实，不动 lastRotatedAt） ----------
    function align(sessions, chatIds, now = Date.now()) {
      for (const chatId of chatIds) {
        const entry = sessions[chatId]
        if (!entry) continue
        const rec = state.chats[chatId] || (state.chats[chatId] = {})
        const createdAt = Number(entry.createdAt)
        const created = Number.isFinite(createdAt) && createdAt > 0 ? createdAt : 0
        if (!rec.firstSeenAt) rec.firstSeenAt = created || now
        const sid = entry.sessionId ? String(entry.sessionId) : ''
        if (sid && sid !== rec.currentSessionId) {
          rec.currentBy = rec.awaitingNew ? 'self' : rec.currentSessionId ? 'external' : 'first'
          rec.currentSessionId = sid
          rec.currentSince = created || now
          if (rec.awaitingNew) rec.awaitingNew = false
        }
      }
    }

    // ---------- 归档回读（Hub 归档失败只打 debug，模块拿不到异常） ----------
    async function verifyArchives() {
      const reg = registry()
      const hasArchived = (sessionId) => {
        let archived = null
        try {
          archived = reg?.archivedSessionIds
        } catch {
          archived = null
        }
        if (!archived) return false
        if (typeof archived.has === 'function') return archived.has(sessionId)
        if (Array.isArray(archived)) return archived.includes(sessionId)
        return false
      }
      for (const [chatId, rec] of Object.entries(state.chats)) {
        if (!rec?.fromSessionId || rec.archive === 'done' || rec.archive === 'unknown') continue
        if (!reg) {
          rec.archive = 'unknown'
          continue
        }
        if (hasArchived(rec.fromSessionId)) {
          rec.archive = 'done'
          rec.archiveTries = 0
          continue
        }
        const tries = Number(rec.archiveTries) || 0
        if (typeof reg.archiveSession !== 'function' || tries >= 3) {
          rec.archive = 'unknown'
          api.log.warn(jsonLine('归档未确认', { chatId, from: shortId(rec.fromSessionId), tries }))
          continue
        }
        try {
          await reg.archiveSession(rec.fromSessionId)
          rec.archiveTries = tries + 1
          rec.archive = hasArchived(rec.fromSessionId) ? 'done' : 'pending'
        } catch (error) {
          rec.archiveTries = tries + 1
          rec.archive = 'pending'
          api.log.debug(jsonLine('归档重试失败', { chatId, error: String(error?.message || error) }))
        }
      }
    }

    // ---------- 日志：跳过只在原因变了时记 info ----------
    function logSkip(chatId, why, extra = {}) {
      const payload = { chatId, why, ...extra }
      if (lastSkip.get(chatId) !== why) {
        lastSkip.set(chatId, why)
        api.log.info(jsonLine('跳过', payload))
      } else {
        api.log.debug(jsonLine('跳过', payload))
      }
    }

    function resetSkip(chatId) {
      lastSkip.delete(chatId)
    }

    // ---------- 一轮判定 / 执行 ----------
    async function runRound(opts = {}) {
      if (inFlight) return { ok: false, message: '上一轮还没跑完', results: [] }
      inFlight = true
      const started = Date.now()
      try {
        const now = Number.isFinite(Number(opts.now)) && Number(opts.now) > 0 ? Number(opts.now) : Date.now()
        const settings = settingsNow()
        const conf = pluginConfig()
        const debug = conf.debug === true
        const manual = opts.manual === true
        const preview = opts.preview === true
        const by = opts.by || (preview ? 'preview' : manual ? 'manual' : 'timer')

        if (debug && manual && !preview) {
          return { ok: false, message: '调试模式不跑换新', results: [] }
        }

        const parsed = parseTargets(settings.targets)
        if (parsed.error) {
          state.lastTickAt = now
          persist()
          if (!manual && lastConfigError !== parsed.error) {
            lastConfigError = parsed.error
            api.log.warn(jsonLine('配置有误', { error: parsed.error }))
          }
          return { ok: false, message: parsed.error, results: [], configError: parsed.error }
        }
        lastConfigError = ''

        let targets = parsed.targets
        if (opts.chatId) {
          const chatId = String(opts.chatId)
          if (!targets.includes(chatId)) {
            return {
              ok: false,
              message: `${chatId} 不在 targets 里，手动也不能换没点名的聊天`,
              results: [{ chatId, action: 'skip', why: 'bad-target' }],
            }
          }
          targets = [chatId]
        }

        const win = windowOf(now, settings.windowStart, settings.windowEnd)
        const sessions = safeSessions()

        // 体积/请求数维度只在开了的时候才拉 bili；拉不到就当 null
        let biliIndex = new Map()
        if (Number(settings.maxContextTokens) > 0 || Number(settings.maxRequests) > 0) {
          const snap = await bili.load()
          biliIndex = snap.index || new Map()
        }

        align(sessions, targets, now)

        let backupPath = ''
        const results = []

        for (const chatId of targets) {
          const entry = sessions[chatId]
          const rec = state.chats[chatId] || (state.chats[chatId] = {})
          const metrics = entry?.sessionId ? biliIndex.get(String(entry.sessionId)) || null : null
          let running = false
          if (!gateLimited) {
            try {
              running = hub.turnRunning(chatId) === true
            } catch {
              running = false
            }
          }
          const lastActivityAt = Number(state.lastActivityAt?.[chatId]) || null
          const d = decide({
            entry,
            record: rec,
            windowKey: win.key,
            windowStartMs: win.startMs,
            inWindow: win.open,
            manual,
            force: opts.force === true,
            running,
            lastActivityAt,
            now,
            cfg: { debug, dryRun: conf.dryRun === true },
            settings,
            metrics,
            gateLimited,
            targeted: true,
          })

          const item = {
            chatId,
            action: d.action,
            why: d.why || '',
            reason: d.reason || '',
            due: d.due,
            ageDays: round1(d.ageDays),
            ctxTokens: d.ctxTokens,
            requests: d.requests,
          }

          if (d.action === 'rotate') {
            if (preview) {
              item.action = 'dry'
              item.why = 'preview'
              api.log.info(
                jsonLine('演练', {
                  chatId,
                  would: true,
                  reason: d.reason,
                  ageDays: round1(d.ageDays),
                  ctx: d.ctxTokens,
                  mode: 'preview',
                }),
              )
              appendHistory(state, {
                at: now,
                chatId,
                reason: d.reason,
                from: shortId(entry?.sessionId),
                to: null,
                by,
                dryRun: true,
              })
              state.stats.skipped += 1
              results.push(item)
              continue
            }

            // 换新前整表快照；写不出备份就不换（没有回滚底）
            if (!backupPath) {
              try {
                backupPath = writeBackup(dataDir, personaId(), sessions, now)
              } catch (error) {
                rec.lastError = `备份失败：${error?.message || error}`
                state.stats.failed += 1
                api.log.warn(jsonLine('换新失败', { chatId, error: rec.lastError }))
                item.action = 'failed'
                item.why = 'backup-failed'
                item.error = rec.lastError
                results.push(item)
                continue
              }
            }

            try {
              const ok = await hub.resetChat(chatId)
              if (ok === false) {
                item.action = 'skip'
                item.why = 'no-session'
                logSkip(chatId, item.why, item)
                state.stats.skipped += 1
              } else {
                const after = safeSessions()[chatId]
                if (after) throw new Error('换新后会话映射还在')
                const fromEntry = entry ? JSON.parse(JSON.stringify(entry)) : null
                Object.assign(rec, {
                  lastRotatedAt: now,
                  lastWindowKey: win.key,
                  fromSessionId: String(entry?.sessionId || ''),
                  fromEntry,
                  reason: d.reason,
                  ctxTokens: d.ctxTokens,
                  ageDays: round1(d.ageDays),
                  awaitingNew: true,
                  archive: 'pending',
                  archiveTries: 0,
                  lastError: '',
                })
                state.lastRotateAt = now
                state.stats.rotated += 1
                resetSkip(chatId)
                appendHistory(state, {
                  at: now,
                  chatId,
                  reason: d.reason,
                  from: shortId(entry?.sessionId),
                  to: null,
                  by,
                  dryRun: false,
                })
                api.log.info(
                  jsonLine('换新', {
                    chatId,
                    reason: d.reason,
                    ageDays: round1(d.ageDays),
                    ctx: d.ctxTokens,
                    from: shortId(entry?.sessionId),
                    to: null,
                    window: win.key,
                    tookMs: Date.now() - started,
                    backup: backupPath ? backupPath.split('/').pop() : '',
                  }),
                )
                item.action = 'rotate'
              }
            } catch (error) {
              rec.lastError = String(error?.message || error)
              state.stats.failed += 1
              api.log.warn(jsonLine('换新失败', { chatId, error: rec.lastError }))
              item.action = 'failed'
              item.why = 'error'
              item.error = rec.lastError
            }
            results.push(item)
            continue
          }

          if (d.action === 'dry') {
            api.log.info(
              jsonLine('演练', {
                chatId,
                would: true,
                reason: d.reason,
                ageDays: round1(d.ageDays),
                ctx: d.ctxTokens,
                mode: d.why,
              }),
            )
            appendHistory(state, {
              at: now,
              chatId,
              reason: d.reason || d.why,
              from: shortId(entry?.sessionId),
              to: null,
              by,
              dryRun: true,
            })
            state.stats.skipped += 1
          } else {
            state.stats.skipped += 1
            logSkip(chatId, d.why, item)
          }
          results.push(item)
        }

        await verifyArchives()
        state.lastTickAt = now
        persist()
        return { ok: true, window: win, results, backup: backupPath, configError: '' }
      } finally {
        inFlight = false
      }
    }

    async function tick() {
      try {
        return await runRound({ manual: false, by: 'timer' })
      } catch (error) {
        api.log.warn(`定时检查出错：${error?.message || error}`)
        return { ok: false, message: String(error?.message || error), results: [] }
      }
    }

    // ---------- /state 快照 ----------
    async function buildState() {
      const now = Date.now()
      const settings = settingsNow()
      const conf = pluginConfig()
      const parsed = parseTargets(settings.targets)
      const win = windowOf(now, settings.windowStart, settings.windowEnd)
      const sessions = safeSessions()
      align(sessions, parsed.targets, now)

      let snap = { ok: false, url: String(settings.biliUrl || ''), count: 0, error: '没有启用体积维度', index: new Map() }
      if (Number(settings.maxContextTokens) > 0 || Number(settings.maxRequests) > 0) {
        snap = await bili.load()
      }

      const targets = parsed.targets.map((chatId) => {
        const entry = sessions[chatId]
        const rec = state.chats[chatId] || {}
        const metrics = entry?.sessionId ? snap.index.get(String(entry.sessionId)) || null : null
        let running = false
        let gateKnown = true
        if (!gateLimited) {
          try {
            running = hub.turnRunning(chatId) === true
          } catch {
            gateKnown = false
          }
        } else {
          gateKnown = false
        }
        const lastActivityAt = Number(state.lastActivityAt?.[chatId]) || null
        const checks = due(entry, metrics, settings, now, rec.firstSeenAt)
        const judge = decide({
          entry,
          record: rec,
          windowKey: win.key,
          windowStartMs: win.startMs,
          inWindow: win.open,
          manual: false,
          force: false,
          running,
          lastActivityAt,
          now,
          cfg: { debug: conf.debug === true },
          settings: { ...settings, dryRun: false },
          metrics,
          gateLimited,
          targeted: true,
        })
        return {
          chatId,
          title: entry?.title || '',
          sessionId: entry?.sessionId || '',
          shortId: shortId(entry?.sessionId),
          createdAt: Number(entry?.createdAt) || 0,
          ageDays: round1(checks.ageDays),
          ctxTokens: checks.ctxTokens,
          requests: checks.requests,
          due: { age: checks.age, ctx: checks.ctx, req: checks.req, any: checks.any },
          gate: {
            running,
            gateKnown,
            quiet:
              lastActivityAt !== null &&
              now - lastActivityAt >= Math.max(Number(settings.quietMinutes) || 0, gateLimited ? 30 : 0) * 60000,
            minutesSinceActivity: lastActivityAt === null ? null : round1((now - lastActivityAt) / 60000),
          },
          judge: { action: judge.action, why: judge.why || '', reason: judge.reason || '', label: whyText(judge.why) },
          lastRotatedAt: Number(rec.lastRotatedAt) || 0,
          lastResult: rec.lastError ? 'failed' : rec.lastRotatedAt ? 'rotated' : 'never',
          lastError: rec.lastError || '',
          archive: rec.archive || '',
          currentBy: rec.currentBy || '',
          firstSeenAt: Number(rec.firstSeenAt) || 0,
        }
      })

      return {
        ok: true,
        enabled: conf.modules?.[ID]?.enabled !== false,
        dryRun: settings.dryRun === true || conf.dryRun === true,
        pluginDryRun: conf.dryRun === true,
        debug: conf.debug === true,
        gateLimited,
        now: isoLocal(now),
        window: {
          start: win.start,
          end: win.end,
          key: win.key,
          open: win.open,
          startMs: win.startMs,
          nextStart: isoLocal(win.nextStart),
        },
        bili: {
          ok: snap.ok === true,
          url: snap.url || '',
          sessions: Number(snap.count) || 0,
          error: snap.error || '',
        },
        configError: parsed.error || win.error || '',
        settings,
        targets,
        history: state.history.slice(0, 20),
        stats: {
          ...state.stats,
          lastTickAt: state.lastTickAt,
          lastRotateAt: state.lastRotateAt,
        },
      }
    }

    // ---------- 面板路由（不传 access:panel，路由可用性由模块自验，同源 + Host 闸） ----------
    function crossSite(req) {
      const site = String(req?.headers?.['sec-fetch-site'] || '')
      if (site === 'cross-site') return { ok: false, message: '不允许跨站调用' }
      const origin = String(req?.headers?.origin || '')
      if (origin) {
        try {
          if (new URL(origin).host !== String(req?.headers?.host || '')) return { ok: false, message: '不允许跨站调用' }
        } catch {
          return { ok: false, message: '不允许跨站调用' }
        }
      }
      return null
    }

    function hostGate(req) {
      const raw = String(req?.headers?.host || '').toLowerCase()
      if (!raw) return { ok: false, message: '缺少 Host' }
      const host = raw.replace(/:\d+$/, '').replace(/^\[|\]$/g, '')
      if (host === '127.0.0.1' || host === 'localhost' || host === '::1' || /\.localhost$/.test(host)) return null
      let pub = ''
      try {
        pub = String(pluginConfig()?.security?.publicHostname || '').toLowerCase()
      } catch {
        pub = ''
      }
      if (pub && host === pub) return null
      return { ok: false, message: '不认这个 Host' }
    }

    function crossGuard(req) {
      return crossSite(req) || hostGate(req)
    }

    async function bodyOf(req) {
      try {
        if (req?.body && typeof req.body === 'object') return req.body
        const b = await api.core.http.body(req)
        return b && typeof b === 'object' ? b : {}
      } catch {
        return {}
      }
    }

    api.route('/state', async (req) => {
      const guard = crossGuard(req)
      if (guard) return guard
      try {
        return await buildState()
      } catch (error) {
        return { ok: false, message: `读状态失败：${error?.message || error}` }
      }
    })

    api.route('/run', async (req) => {
      const guard = crossGuard(req)
      if (guard) return guard
      if (req.method !== 'POST') return { ok: false, message: 'POST' }
      const body = await bodyOf(req)
      const chatId = body?.chatId ? String(body.chatId) : ''
      const r = await runRound({ chatId, force: body?.force === true, manual: true, by: 'manual' })
      return {
        ok: r.ok,
        message: r.message || '',
        results: r.results || [],
        configError: r.configError || '',
        backup: r.backup || '',
      }
    })

    api.route('/preview', async (req) => {
      const guard = crossGuard(req)
      if (guard) return guard
      if (req.method !== 'POST') return { ok: false, message: 'POST' }
      const body = await bodyOf(req)
      const chatId = body?.chatId ? String(body.chatId) : ''
      const r = await runRound({ chatId, force: body?.force === true, manual: true, preview: true, by: 'preview' })
      return { ok: r.ok, message: r.message || '', dryRun: true, results: r.results || [], configError: r.configError || '' }
    })

    // ---------- 主人命令 ----------
    function resultText(r, preview = false) {
      if (!r.ok && !r.results?.length) return r.message || '没跑成'
      if (!r.results?.length) return 'targets 是空的，没有要换新的聊天'
      const lines = r.results.map((x) => {
        if (x.action === 'rotate') return `${x.chatId}：换新了（${reasonText(x.reason)}）`
        if (x.action === 'failed') return `${x.chatId}：换新失败（${x.error || x.why}）`
        if (x.action === 'dry') return `${x.chatId}：${preview ? '演练' : '没动'}，会换（${reasonText(x.reason)}）`
        return `${x.chatId}：不换（${whyText(x.why)}）`
      })
      return lines.join('\n')
    }

    async function statusText() {
      const settings = settingsNow()
      const parsed = parseTargets(settings.targets)
      if (parsed.error) return `配置有误：${parsed.error}`
      if (!parsed.targets.length) return 'targets 是空的，没有要换新的聊天（去面板设置里填 private:QQ号 / group:群号）'
      const now = Date.now()
      const win = windowOf(now, settings.windowStart, settings.windowEnd)
      const sessions = safeSessions()
      const snap = Number(settings.maxContextTokens) > 0 || Number(settings.maxRequests) > 0 ? await bili.load() : { index: new Map() }
      const lines = []
      for (const chatId of parsed.targets) {
        const entry = sessions[chatId]
        const rec = state.chats[chatId] || {}
        const metrics = entry?.sessionId ? snap.index.get(String(entry.sessionId)) || null : null
        const checks = due(entry, metrics, settings, now, rec.firstSeenAt)
        const judge = decide({
          entry,
          record: rec,
          windowKey: win.key,
          windowStartMs: win.startMs,
          inWindow: win.open,
          manual: false,
          running: false,
          lastActivityAt: Number(state.lastActivityAt?.[chatId]) || null,
          now,
          cfg: { debug: pluginConfig().debug === true },
          settings,
          metrics,
          gateLimited,
        })
        const age = checks.ageDays === null ? '?' : `${round1(checks.ageDays)} 天`
        const ctx = checks.ctxTokens === null ? '?' : String(checks.ctxTokens)
        const last = rec.lastRotatedAt ? isoLocal(rec.lastRotatedAt).slice(0, 16).replace('T', ' ') : '从未'
        lines.push(`${chatId}｜${entry ? shortId(entry.sessionId) : '无会话'}｜已用 ${age}｜ctx ${ctx}｜上次换新 ${last}｜${whyText(judge.why) || '会换'}`)
      }
      return lines.join('\n')
    }

    api.command({
      name: '换新',
      aliases: ['换新会话'],
      desc: '把当前聊天（或指定 chatId）的会话换新；忙、不安静、调试模式不换',
      async run(arg, msg) {
        const target = String(arg || '').trim() || String(msg?.chatId || '')
        if (!target) return '要换哪个聊天？发 /换新 chatId'
        if (isSimulated(msg)) {
          const r = await runRound({ chatId: target, force: true, manual: true, preview: true, by: 'command' })
          return `【模拟】${resultText(r, true)}`
        }
        const r = await runRound({ chatId: target, force: true, manual: true, by: 'command' })
        return resultText(r)
      },
    })

    api.command({
      name: '换新状态',
      desc: '看每个目标的已用天数、上下文、上次换新和当前判定',
      async run() {
        return statusText()
      },
    })

    // ---------- 定时 ----------
    api.every(TICK_MS, tick, '会话换新')
    api.on('activity', (a) => {
      const chatId = String(a?.chatId || '')
      if (!chatId) return
      state.lastActivityAt[chatId] = Date.now()
    })

    // 启动和热加载只对齐 + 落盘，不换新（避免开发时改一次文件就换掉一个到期会话）
    try {
      const sessions = safeSessions()
      const known = new Set([...parseTargets(settingsNow().targets).targets, ...Object.keys(state.chats)])
      align(sessions, [...known], Date.now())
      persist()
    } catch (error) {
      api.log.warn(`启动对齐失败：${error?.message || error}`)
    }

    const bootTargets = parseTargets(settingsNow().targets)
    const bootWin = windowOf(Date.now(), settingsNow().windowStart, settingsNow().windowEnd)
    api.log.info(
      `会话换新就绪 ${VERSION}（targets ${bootTargets.targets.length} 个；窗口 ${bootWin.start}–${bootWin.end}；` +
        `${gateLimited ? '拿不到 turnRunning，安静期按 30 分钟；' : ''}${settingsNow().dryRun === true ? '演练模式；' : ''}` +
        `${boot.corrupt ? '状态文件坏过，已留证；' : ''}启动只对齐、不换新）`,
    )

    return {
      version: VERSION,
      runRound,
      tick,
      preview: () => runRound({ manual: true, preview: true, by: 'preview' }),
      state: () => state,
      gateLimited,
    }
  },
}
