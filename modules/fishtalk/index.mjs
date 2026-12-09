// 鱼塘：把 fishtalk 接到她身上，一个模块管全套。
// 1.0.0 起把「鱼味」（fishtalk-style）并了进来，四件事都在这里：
//   1. 每轮把文风包节选塞进上下文（api.context，原鱼味）
//   2. fishtalk_status 工具 + 一条规则 + 命令（问条数、清理语料）
//   3. 到日子自己学一轮 B 站、学完蒸馏、1 万条封顶（原鱼味 learn/trim）
//   4. 面板 10 条接口（/ext/fishtalk/*），写操作全部 POST + 同源闸
//   5. 发前拦截：可删的鱼八股片段删掉再发（默认只记账），记在 hits.jsonl

import {
  OK_LABELS,
  blacklistRules,
  dataPath,
  enrich,
  ft,
  loadPackJson,
  overview,
  packs,
  query,
  spawnDistill,
  statusText,
} from './lib/lib.mjs'
import { attachLearn } from './lib/learn.mjs'
import { attachTools } from './lib/tools.mjs'
import { buildPack, packPath, DEFAULT_MAX } from './lib/style.mjs'
import { CAP as TRIM_CAP, applyTrim, corpusLock, report, scanCorpus } from './lib/trim.mjs'
import { MODE_LABELS, MODES, appendHit, normalizeMode, readHits, riskyHits, scrub } from './lib/guard.mjs'
import { deletePlaybook, getPlaybook, listPlaybooks, savePlaybook } from './lib/playbooks.mjs'

// 一处定版本：api.version 与启动日志都读它，别再手打数字。
const VERSION = '1.1.3'

import { readFileSync, statSync, writeFileSync } from 'node:fs'

/** 批注攒到 20 条自动蒸一次（跟 fishtalk 控制台同节奏）。 */
let sinceDistill = 0

/** 发前自查的当日计数（只活在进程里，重启清零——观察期够用）。 */
function dayKey(d = new Date()) {
  const p = (n) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`
}

/** said.jsonl 只留最近这么多句：check 每次回复都全量读它做相似度，长跑会越来越慢。 */
const SAID_CAP = 3000

function rotateSaid(api) {
  try {
    const file = dataPath('said.jsonl')
    const lines = readFileSync(file, 'utf8').split('\n').filter(Boolean)
    if (lines.length <= SAID_CAP) return
    writeFileSync(file, lines.slice(-SAID_CAP).join('\n') + '\n')
    api.log.info(`said.jsonl 轮转：${lines.length} → ${SAID_CAP} 条`)
  } catch {
    // 还没有 said.jsonl（一条都还没记过）就什么都不用做
  }
}

function logCheckStats(api, s) {
  if (!s.checked) return
  const rate = ((s.flagged / s.checked) * 100).toFixed(1)
  const top = [...s.soft.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 3)
    .map(([k, v]) => `${k}×${v}`)
    .join(' ')
  api.log.info(`发前自查汇总 ${s.day}：${s.checked} 条里 ${s.flagged} 条命中（${rate}%），记下 ${s.kept || 0} 条${top ? `｜常见提示：${top}` : ''}`)
}

export default {
  id: 'fishtalk',
  name: '鱼塘',
  version: VERSION,
  api: 1,
  description:
    '鱼塘：语料库、文风包、批注面板、自己学新料，全在这一个模块里——每轮按文风包说话，问条数有 fishtalk_status。',
  category: 'social',
  navGroup: 'system',
  tags: ['说话', '语料', '文风', 'fishtalk'],
  author: 'ansellchen-boop',
  license: 'MIT',
  minPluginVersion: '1.3.0',
  requires: [],
  capabilities: ['filesystem', 'network', 'process', 'plugin-config', 'plugin-internals'],
  panel: 'panel.js',
  defaults: {
    inject: true,
    maxChars: DEFAULT_MAX,
    inPrivate: true,
    inGroup: true,
    learnEnabled: true,
    learnEveryDays: 3,
    guardMode: 'warn',
  },
  settings: [
    { key: 'inject', label: '每轮按文风包说话', type: 'switch', hint: '关掉就不再往上下文里塞文风包节选' },
    {
      key: 'maxChars',
      label: '每轮最多塞多少字',
      type: 'number',
      min: 300,
      max: 4000,
      step: 100,
      hint: '默认 1500；太长会压她的记忆和别人说的话',
    },
    { key: 'inPrivate', label: '私聊也塞', type: 'switch', hint: '关掉只在群里塞' },
    { key: 'inGroup', label: '群里也塞', type: 'switch', hint: '关掉只在私聊塞' },
    {
      key: 'learnEnabled',
      label: '自己学新语料',
      type: 'switch',
      hint: '到期就自己抓一轮 B 站、学完自动蒸馏；关掉只用手动学',
    },
    {
      key: 'learnEveryDays',
      label: '几天学一次',
      type: 'number',
      min: 1,
      max: 30,
      step: 1,
      hint: '默认 3 天；每次轮一个分区，凌晨 2-6 点跑',
    },
    {
      key: 'guardMode',
      label: '发前拦截',
      type: 'select',
      options: MODES.map((v) => ({ value: v, label: MODE_LABELS[v] })),
      hint: '四档与 guard.mjs 的 MODE_LABELS 同一份文案。只动「删了不破句」的那一小撮（动作括号、总结垫话、客服收尾）；删空时 scrub 退回原文、block 整条拦下。命中记在面板「黑名单」页',
    },
  ],

  setup(api) {
    const cfg = () => api.settings() || {}

    // ---------- 每轮注入（原鱼味） ----------
    const injecting = () => cfg().inject !== false
    const maxChars = () => {
      const n = Number(cfg().maxChars)
      return Number.isFinite(n) && n >= 300 ? Math.floor(n) : DEFAULT_MAX
    }

    let cache = { key: '', text: '' }

    // 两档注入：会话第一条（或隔了 2 小时以上）给全量，之后每轮只给规则。
    // 打点放在 reply 事件里（真正要发的时候）——同一轮 context 可能构建多次，
    // 在这里更新会把同轮的第二次也判成「日常」，第一轮就只剩 400 字。
    const lastAiAt = new Map()
    const OPEN_GAP_MS = 2 * 60 * 60 * 1000
    const OPEN_MAX = 1200
    const DAILY_MAX = 600

    function budgetFor(chatId) {
      const last = lastAiAt.get(String(chatId || '')) || 0
      return Date.now() - last > OPEN_GAP_MS ? OPEN_MAX : DAILY_MAX
    }

    function currentPack(cap) {
      const budget = Math.min(cap, maxChars())
      const file = packPath()
      let st
      try {
        st = statSync(file)
      } catch {
        return ''
      }
      // 语料变了范例也要重挑，mtime 进缓存键；打法改了也要进，不然缓存会把新打法挡在外面
      let corpusM = 0
      try {
        corpusM = statSync(dataPath('corpus.jsonl')).mtimeMs
      } catch {
        // 没有语料就只用 pack.md
      }
      let book = null
      let bookM = 0
      try {
        book = getPlaybook('')
        bookM = statSync(dataPath('playbooks.json')).mtimeMs
      } catch {
        // 没有打法就只用文风包
      }
      const key = `${file}|${st.mtimeMs}|${st.size}|${budget}|${corpusM}|${bookM}`
      if (cache.key === key) return cache.text
      let raw = ''
      try {
        raw = readFileSync(file, 'utf8')
      } catch {
        return ''
      }
      let pool = []
      try {
        pool = enrich()
      } catch {
        // fishtalk 库读不到就退回 pack.md 的范例
      }
      const base = buildPack(raw, budget, pool)
      // 打法（playbooks.json 里「全部」那页）：老板手写的说话规矩，每轮注入拼在文风包后头。
      // 不分场合（2026-12-02 定：只认「群聊对话」一个场合），所以只取总的那页，不看 chat 类型。
      // 预算不够时把打法截断在句号处，别硬切半截话。
      let text = base
      if (book && book.text) {
        const bookText = String(book.text).trim()
        const room = budget - base.length - bookText.length - 40
        if (room >= 0) {
          text = `${base}\n\n## 老板定的规矩（打法）\n${bookText}`
        } else {
          const cut = Math.max(0, budget - base.length - 40)
          const clipped = bookText.slice(0, cut)
          const dot = Math.max(clipped.lastIndexOf('。'), clipped.lastIndexOf('！'), clipped.lastIndexOf('？'))
          const keep = dot > 0 ? clipped.slice(0, dot + 1) : clipped
          if (keep) text = `${base}\n\n## 老板定的规矩（打法）\n${keep}`
        }
      }
      cache = { key, text }
      return text
    }

    api.context(({ chat } = {}) => {
      try {
        if (!injecting()) return ''
        if (!chat || chat.kind === 'system') return ''
        if (chat.kind === 'group' ? cfg().inGroup === false : cfg().inPrivate === false) return ''
        return currentPack(budgetFor(chat.chatId))
      } catch {
        return ''
      }
    })

    // ---------- 发前自查：打分 + 记账，不改写、不拦 ----------
    // 规则在 lib.mjs 的 tuneRules() 里修正过：把「本鱼/鱼鱼」判成 AI 腔的两条删了，
    // 「综上所述/首先」补进 summary。这一版只记不改 —— 误杀一句的代价（该说话时闭嘴）
    // 比漏一句 AI 腔大得多。先攒一周真实数据，再决定拦什么。
    // 2026-12-02 起 keep 打开：通过的自查话记进 said.jsonl，以后「别老说一样的」才有底本。
    // 挂在 reply 上而不是 send 上 —— send 拿到的是 OneBot 段、note 是正文摘要，
    // 分不出「她说的」和「命令回复」，记进去会污染底本。
    rotateSaid(api)
    const checkStats = { day: dayKey(), checked: 0, flagged: 0, kept: 0, soft: new Map() }
    api.on('reply', (text, { chatId } = {}) => {
      if (chatId) lastAiAt.set(String(chatId), Date.now())
      const today = dayKey()
      if (today !== checkStats.day) {
        logCheckStats(api, checkStats)
        checkStats.day = today
        checkStats.checked = 0
        checkStats.flagged = 0
        checkStats.kept = 0
        checkStats.soft.clear()
      }
      try {
        const said = String(text || '')
        const mode = normalizeMode(cfg().guardMode)
        let out = said
        let hits = []
        let emptied = false
        if (mode !== 'off') {
          const s = scrub(said)
          hits = s.hits.concat(riskyHits(said))
          if (s.changed) {
            if (s.emptied) {
              // 整句都是八股：scrub 退回原文（宁可留一句八股，也不发空消息），block 判空拦下。
              emptied = true
              if (mode === 'block') out = ''
            } else if (mode === 'scrub' || mode === 'block') {
              // block 也先删可删片段再判 —— 动作括号这种删得掉的，不该整条枪毙。
              out = s.text
            }
          }
        }
        // 8 字以内（「好呀」「嗯嗯」「哈哈」）重复是自然的，不跟自己历史比；
        // 长的才真查重，否则句句判「跟你以前说过的话太像」。通过时 check 内部会 addSaid。
        // keep 恒为 true：block 档下没被拦的话照样发得出去，就该进底本；被拦的 problems 非空，check 自己不会记。
        const ignoreHistory = [...out].length < 8
        const r = ft().check.run(out, { keep: true, ignoreHistory })
        checkStats.checked += 1
        if (r.problems.length) {
          checkStats.flagged += 1
          api.log.info(`发前自查：${r.problems.slice(0, 2).join('；')}｜原文：${out.slice(0, 40)}`)
        } else {
          checkStats.kept += 1
        }
        for (const n of r.notes || []) {
          const key = String(n).slice(0, 18)
          checkStats.soft.set(key, (checkStats.soft.get(key) || 0) + 1)
        }
        if (mode !== 'off' && (hits.length || r.problems.length)) {
          const blocked = mode === 'block' && r.problems.length > 0
          appendHit(api, {
            at: new Date().toISOString(),
            day: today,
            chatId: String(chatId || ''),
            mode,
            hits,
            problems: r.problems.slice(0, 5),
            emptied,
            blocked,
            before: said.slice(0, 200),
            after: out.slice(0, 200),
          })
          if (hits.length) {
            const cut = out !== said ? '｜已删' : ''
            api.log.info(
              `发前拦截[${mode}]：${hits.map((x) => `${x.label}×${x.count}`).join(' ')}${cut}${emptied ? (mode === 'block' ? '｜删空，整条拦下' : '｜删空回退') : ''}`,
            )
          }
          if (blocked) {
            api.log.info(`发前拦截[block]：整条不发｜原文：${said.slice(0, 40)}`)
            return null
          }
        }
        // 改写了就返回新文本（Aurabot 的 reply 钩子：字符串=改写，null=不发）。
        if ((mode === 'scrub' || mode === 'block') && out !== said) return out
      } catch (error) {
        api.log.warn(`发前自查出错（不影响发送）：${error?.message || error}`)
      }
      return undefined
    })
    api.onDispose(() => logCheckStats(api, checkStats))
    const mode0 = normalizeMode(cfg().guardMode)
    api.log.info(`发前自查与拦截已挂上：模式 ${mode0}（${MODE_LABELS[mode0]}）；命中写 hits.jsonl 与日志，跨天写汇总`)

    // ---------- 自己学新料（原鱼味 learn.mjs） ----------
    const learner = attachLearn(api, cfg)

    // ---------- 工具 / 规则 / 命令 ----------
    // 原版 fishtalk 插件的五个工具（2026-12-02 搬进来，库也不用它的了）
    attachTools(api)

    api.tool(({ chat }) => {
      if (chat?.kind === 'system') return []
      return api.defineTool({
        name: 'fishtalk_status',
        description:
          '鱼塘 / 语料 / 学了多少：报 fishtalk 语料库的条数、手动批注数、发过的话、文风包时间。别人问「鱼塘里有多少了」「你学了多少条」时用这个查，别凭印象猜数字，也别把「鱼塘」当成养鱼的梗。',
        properties: {},
        execute: async () => ({ ok: true, message: statusText() }),
      })
    })

    api.rule(
      () =>
        '「鱼塘」「语料」「学了多少」指 fishtalk 语料库（她学说话用的真人发言库）。问条数就用 fishtalk_status 工具查，别猜数字，也别理解成「养了多少条鱼」。',
    )

    api.command({
      name: '鱼塘',
      aliases: ['鱼塘里有多少了', '学了多少', '语料状态'],
      desc: '语料多少条、离上限多远、文风包什么时候蒸的',
      run() {
        return statusText()
      },
    })

    api.command({
      name: '清理语料',
      aliases: ['语料体检'],
      desc: '看看语料里有多少该清的；只在整句是「确认」时才真清',
      async run(arg) {
        const res = scanCorpus()
        if (res.error) return res.error
        // 只认整句确认：「不确认」「别确认」都不算
        if (!/^(确认|yes|clear|好的|好)$/i.test(String(arg || '').trim())) {
          return `${report(res)}\n要真清就发「清理语料 确认」`
        }
        if (corpusLock.learning) return '正在学新料，等这轮学完再清（大概几分钟）'
        if (corpusLock.trimming) return '上一次清理还没收尾，等会儿再发'
        corpusLock.trimming = true
        try {
          const out = applyTrim(res.rows, res.total)
          if (out.error) return `${report(res)}\n没清：${out.error}`
          const d = await spawnDistill()
          return [
            report(res),
            `清完了，备份 ${out.bak}`,
            `重蒸：${d.ok ? '好了' : `失败：${d.message || ''}`}`,
          ].join('\n')
        } finally {
          corpusLock.trimming = false
        }
      },
    })

    // ---------- 面板接口（面板 call('/state') 会自动带 /ext/fishtalk 前缀） ----------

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

    // 再验一道 Host：宿主对 /ext/ 前缀路由只做 CSRF，不查 Host，
    // 所以 DNS rebinding 的页面（Host=evil.example、fetch 算同源）能读光语料。
    // 只认回环、*.localhost 和 config.security.publicHostname。
    function hostGate(req) {
      const raw = String(req?.headers?.host || '').toLowerCase()
      if (!raw) return { ok: false, message: '缺少 Host' }
      const host = raw.replace(/:\d+$/, '').replace(/^\[|\]$/g, '')
      if (host === '127.0.0.1' || host === 'localhost' || host === '::1' || /\.localhost$/.test(host)) return null
      let pub = ''
      try {
        const conf = typeof api.config === 'function' ? api.config() : null
        pub = String(conf?.security?.publicHostname || '').toLowerCase()
      } catch {
        pub = ''
      }
      if (pub && host === pub) return null
      return { ok: false, message: '不认这个 Host' }
    }

    function crossGuard(req) {
      return crossSite(req) || hostGate(req)
    }

    // 学语料 / 清语料期间别写 corpus.jsonl：fishtalk 上游的 store.rewrite 是
    // 全量读改写、没有 tmp+rename，两边同时写会静默丢行。
    function corpusBusy() {
      if (corpusLock.learning) return { ok: false, message: '正在自己学语料，等它跑完再试' }
      if (corpusLock.trimming) return { ok: false, message: '正在清理语料，等它跑完再试' }
      return null
    }

    api.route('/state', (req) => {
      const guard = crossGuard(req)
      if (guard) return guard
      const items = enrich()
      return { ok: true, overview: overview(items), packs: packs(items), cap: TRIM_CAP }
    })

    api.route('/items', (req) => {
      const guard = crossGuard(req)
      if (guard) return guard
      const q = api.core.http.query(req)
      const list = query(enrich(), q)
      const limit = Math.min(500, Math.max(1, Number(q?.limit) || 300))
      return { ok: true, total: list.length, items: list.slice(0, limit) }
    })

    api.route('/blacklist', (req) => {
      const guard = crossGuard(req)
      if (guard) return guard
      return { ok: true, rules: blacklistRules() }
    })

    api.route('/guard', (req) => {
      const guard = crossGuard(req)
      if (guard) return guard
      const q = api.core.http.query(req)
      const n = Math.min(200, Math.max(1, Number(q?.limit) || 60))
      // 当天统计要按全量算：先按 n 截再数，会把窗口外的命中漏掉（写 35 条只报 30 条）。
      const all = readHits(0)
      const rows = all.slice(0, n)
      const today = dayKey()
      const todays = all.filter((x) => x.day === today)
      return {
        ok: true,
        mode: normalizeMode(cfg().guardMode),
        modes: Object.entries(MODE_LABELS).map(([value, label]) => ({ value, label })),
        today: { rows: todays.length, blocked: todays.filter((x) => x.blocked).length },
        rows,
      }
    })

    // 打法（playbooks.json「全部」那页）：面板「文风包」页的编辑区。读是只读，写/删走 POST + 同源闸。
    // 不分场合（2026-12-02 定：只认「群聊对话」一个场合），路由只认总的那页，不读场合页。
    // 存直接调 vendor 的 deep.save（basedOn、下限、备份都在它那一份），路由不自算、不收客户端自报。
    api.route('/playbooks', async (req) => {
      const guard = crossGuard(req)
      if (guard) return guard
      if (req.method !== 'POST') {
        return { ok: true, books: listPlaybooks(), book: getPlaybook('') }
      }
      const b = await api.core.http.body(req)
      const op = String(b?.op || 'save')
      if (op === 'delete') {
        const r = deletePlaybook('')
        return { ok: r.ok, key: r.key, message: r.msg || (r.ok ? '打法已删（旧版在 playbooks.bak.json）' : '删失败') }
      }
      const r = savePlaybook('', String(b?.text || ''))
      return {
        ok: r.ok,
        key: r.key,
        overwrote: !!r.overwrote,
        long: !!r.long,
        message: r.msg || (r.ok ? (r.overwrote ? '已覆盖（旧版备份在 playbooks.bak.json）' : '打法已存') : '没存成'),
      }
    })

    api.route('/pack', (req) => {
      const guard = crossGuard(req)
      if (guard) return guard
      const q = api.core.http.query(req)
      const pack = loadPackJson()
      if (!pack) return { ok: true, pack: null }
      const key = String(q?.pack || '')
      const sect = key && pack.scenes && pack.scenes[key] ? pack.scenes[key] : pack
      return {
        ok: true,
        pack: {
          made: pack.made,
          name: key || '全部',
          counts: pack.counts,
          length: sect.length,
          noEndPunctRatio: sect.noEndPunctRatio,
          endings: sect.endings,
          particles: sect.particles,
          openings: sect.openings,
          phrases: sect.phrases || [],
          examples: sect.examples,
          small: Boolean(key && !(pack.scenes && pack.scenes[key])),
        },
      }
    })

    api.route('/label', async (req) => {
      const guard = crossGuard(req)
      if (guard) return guard
      if (req.method !== 'POST') return { ok: false, message: 'POST' }
      const body = await api.core.http.body(req)
      const id = String(body?.id || '')
      const label = body?.label ? String(body.label) : ''
      if (!id || (label && !OK_LABELS.has(label))) return { ok: false, message: 'bad label' }
      ft().store.setLabel(id, label || null)
      // 撤销（label 传空）要把自动蒸馏的计数退回去，不然改来改去就白蒸一轮
      if (!label) sinceDistill = Math.max(0, sinceDistill - 1)
      let distilled = null
      if (label && (sinceDistill += 1) >= 20) {
        sinceDistill = 0
        if (!corpusBusy()) distilled = await spawnDistill()
      }
      return { ok: true, distilled }
    })

    api.route('/distill', async (req) => {
      const guard = crossGuard(req)
      if (guard) return guard
      if (req.method !== 'POST') return { ok: false, message: 'POST' }
      const lock = corpusBusy()
      if (lock) return lock
      const r = await spawnDistill()
      return {
        ok: r.ok,
        ms: r.ms,
        message: r.ok ? `蒸馏完成，用时 ${Math.round(r.ms / 1000)} 秒` : r.message || '蒸馏失败',
      }
    })

    // 语料包删除：删掉这个包里的所有语料（连同批注），放进 trash.jsonl，误删还能找回
    api.route('/pack/delete', async (req) => {
      const guard = crossGuard(req)
      if (guard) return guard
      if (req.method !== 'POST') return { ok: false, message: 'POST' }
      const lock = corpusBusy()
      if (lock) return lock
      const body = await api.core.http.body(req)
      const key = String(body?.key || '')
      if (!key) return { ok: false, message: 'no key' }
      const { store, distill } = ft()
      const gone = new Set()
      const r = store.rewrite((it) => (distill.sceneOf(it) === key ? (gone.add(it.id), null) : it))
      const marks = store.labels()
      for (const id of gone) if (marks[id]) store.setLabel(id, null)
      const d = await spawnDistill()
      return { ok: true, deleted: r.trashed, distilled: d.ok, ms: d.ms }
    })

    // 喂料：把一段文本（一行一条）当真人发言收进语料库，然后蒸馏
    api.route('/feed', async (req) => {
      const guard = crossGuard(req)
      if (guard) return guard
      if (req.method !== 'POST') return { ok: false, message: 'POST' }
      const lock = corpusBusy()
      if (lock) return lock
      const body = await api.core.http.body(req)
      const text = String(body?.text || '')
      const scene = String(body?.scene || '').trim()
      const { store, importers } = ft()
      let items = importers.parse(text, { fromText: true, source: 'text', where: scene || '面板' })
      if (scene) items = items.map((x) => ({ ...x, scene }))
      const added = store.add(items)
      const distilled = added ? await spawnDistill() : null
      return { ok: true, read: items.length, added, distilled: Boolean(distilled?.ok), ms: distilled?.ms }
    })

    // 启动时就摸一下 fishtalk 的 lib：路径失效要马上报出来，别等面板打不开才发现
    try {
      ft()
    } catch (err) {
      api.log.warn(`鱼塘：fishtalk 的库没找到（${err?.message || err}），面板和注入都会是空的`)
    }

    const nextAt = new Date(learner.nextDueAt()).toLocaleString('zh-CN', { hour12: false })
    api.log.info(
      `鱼塘就绪 ${VERSION}（${statusText().split('\n')[0]}；${
        injecting()
          ? `按文风包说话，开场 ${OPEN_MAX} 字、之后每轮 ${DAILY_MAX} 字`
          : '文风注入关着'
      }；自己学 ${cfg().learnEnabled === false ? '关着' : `每 ${cfg().learnEveryDays || 3} 天一次，下次 ${nextAt}`}）`,
    )
  },
}
