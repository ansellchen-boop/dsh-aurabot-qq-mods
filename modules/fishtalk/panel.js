// 鱼塘 · 面板（照 fishtalk 原版 lib/label/page.html 的三栏布局重做）
// 结构：顶栏概览 → 左「语料包」→ 主区四 tab（批注 / 文风包 / 黑名单 & 被判成鱼的 / 喂料）
// 数据全走 call('/xxx')，宿主会自动补 /ext/fishtalk 前缀；写操作都是 POST + 同源闸。

const { useState, useEffect, useRef } = React

const CSS = `
.ftx-root{
  /* 配色全用 Aurabot 控制台的 --ab-* 变量，深浅色主题自动跟随 */
  --bg:var(--ab-bg,#fff);--panel:var(--ab-card-2,#f6f8fa);--card:var(--ab-card,#fff);
  --ink:var(--ab-text,#1f2328);--sub:var(--ab-sub,#57606a);--faint:var(--ab-dim,#8b949e);
  --rule:var(--ab-line,#e5e8ec);--hover:var(--ab-hover,rgba(0,0,0,.04));--sel:var(--ab-foam-2,rgba(61,127,214,.18));
  --good:var(--ab-ok,#1a7f37);--funny:var(--ab-warn,#bf8700);--goodfish:var(--ab-sea,#3d7fd6);--fish:var(--ab-deep,#1d3b6f);--bad:var(--ab-dim,#8b949e);--auto:var(--ab-sky,#7fb3ee);
  --good-bg:rgba(26,127,55,.10);--funny-bg:rgba(191,135,0,.12);--goodfish-bg:rgba(61,127,214,.12);
  --fish-bg:rgba(29,59,111,.10);--bad-bg:rgba(139,148,158,.12);--auto-bg:rgba(127,179,238,.16);
  --good-bg:color-mix(in srgb,var(--ab-ok,#1a7f37) 12%,transparent);
  --funny-bg:color-mix(in srgb,var(--ab-warn,#bf8700) 14%,transparent);
  --goodfish-bg:color-mix(in srgb,var(--ab-sea,#3d7fd6) 13%,transparent);
  --fish-bg:color-mix(in srgb,var(--ab-deep,#1d3b6f) 11%,transparent);
  --bad-bg:color-mix(in srgb,var(--ab-dim,#8b949e) 14%,transparent);
  --auto-bg:color-mix(in srgb,var(--ab-sky,#7fb3ee) 18%,transparent);
  --shadow:var(--ab-shadow,0 1px 2px rgba(15,40,80,.05),0 6px 20px rgba(15,40,80,.06));
  background:var(--bg);color:var(--ink);border:1px solid var(--rule);border-radius:16px;overflow:hidden;
  display:flex;flex-direction:column;height:min(820px,calc(100vh - 140px));min-height:520px;
  font:15px/1.55 system-ui,"PingFang SC","Microsoft YaHei",sans-serif;
}
.ftx-root *{box-sizing:border-box}
.ftx-root button,.ftx-root input,.ftx-root textarea,.ftx-root select{font:inherit;color:inherit}
.ftx-root kbd{font:600 11px ui-monospace,Consolas,monospace;min-width:20px;height:20px;padding:0 5px;display:inline-grid;place-items:center;border-radius:6px;border:1px solid currentColor;opacity:.7}

.ftx-top{display:flex;align-items:center;gap:14px;padding:12px 18px;border-bottom:1px solid var(--rule);background:var(--panel);flex-wrap:wrap}
.ftx-logo{width:34px;height:34px;border-radius:10px;background:var(--fish);display:grid;place-items:center;flex:none;color:var(--ab-bg,#fff);font-weight:700}
.ftx-top h1{margin:0;font-size:18px;letter-spacing:.05em}
.ftx-sub{color:var(--sub);font-size:12.5px}
.ftx-ov{margin-left:auto;display:flex;gap:8px;align-items:center;flex-wrap:wrap;font-size:12.5px}
.ftx-pill{padding:3px 10px;border-radius:999px;background:var(--card);border:1px solid var(--rule);white-space:nowrap;font-variant-numeric:tabular-nums}
.ftx-pill b{font-weight:700}

.ftx-shell{flex:1;display:grid;grid-template-columns:250px minmax(0,1fr);min-height:0}
.ftx-aside{border-right:1px solid var(--rule);background:var(--panel);display:flex;flex-direction:column;min-height:0}
.ftx-aside h2{font-size:12px;letter-spacing:.12em;color:var(--sub);margin:14px 16px 8px;font-weight:600}
.ftx-packs{overflow-y:auto;overflow-x:hidden;padding:0 8px 12px;flex:1;min-height:0;
  scrollbar-width:thin;scrollbar-color:var(--rule) transparent}
.ftx-packs::-webkit-scrollbar{width:8px}
.ftx-packs::-webkit-scrollbar-track{background:transparent}
.ftx-packs::-webkit-scrollbar-thumb{background:var(--rule);border-radius:4px}
.ftx-packs::-webkit-scrollbar-thumb:hover{background:var(--sub)}
.ftx-pack{display:block;width:100%;text-align:left;cursor:pointer;border:1px solid transparent;background:none;border-radius:12px;padding:9px 10px 8px;margin-bottom:4px}
.ftx-pack:hover{background:var(--hover)}
.ftx-pack.on{background:var(--card);border-color:var(--rule);box-shadow:var(--shadow)}
.ftx-phead{display:flex;align-items:center;gap:6px;min-width:0}
.ftx-pname{flex:1;min-width:0;font-weight:600;font-size:14px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.ftx-ptools{display:flex;gap:2px;opacity:0;flex:none}
.ftx-pack:hover .ftx-ptools,.ftx-pack.on .ftx-ptools{opacity:1}
.ftx-ico{cursor:pointer;border:0;background:none;width:22px;height:22px;border-radius:6px;color:var(--sub);font-size:12px;line-height:1}
.ftx-ico:hover{background:var(--hover);color:var(--ink)}
.ftx-nums{color:var(--sub);font-size:12px;margin-top:2px;font-variant-numeric:tabular-nums}
.ftx-stack{display:flex;height:6px;border-radius:3px;overflow:hidden;background:var(--rule);margin-top:6px}
.ftx-stack i{display:block;height:100%}
.ftx-sidefoot{padding:10px 12px;border-top:1px solid var(--rule);display:flex;flex-direction:column;gap:5px}
.ftx-legend{padding:8px 14px 12px;border-top:1px solid var(--rule);color:var(--sub);font-size:11.5px;display:flex;flex-wrap:wrap;gap:4px 10px}
.ftx-legend span::before{content:'';display:inline-block;width:8px;height:8px;border-radius:2px;margin-right:4px;background:var(--c)}

.ftx-main{display:flex;flex-direction:column;min-width:0;min-height:0}
.ftx-tabs{display:flex;gap:4px;padding:10px 18px 0;border-bottom:1px solid var(--rule);flex-wrap:wrap}
.ftx-tab{cursor:pointer;border:0;background:none;padding:9px 13px;border-radius:10px 10px 0 0;color:var(--sub);border-bottom:2px solid transparent;font-size:14px}
.ftx-tab.on{color:var(--ink);border-bottom-color:var(--ink);font-weight:600}
.ftx-view{flex:1;overflow:auto;padding:16px 18px 24px}

.ftx-toolbar{display:flex;gap:9px;align-items:center;flex-wrap:wrap;margin-bottom:12px}
.ftx-search{flex:1;min-width:190px;display:flex;align-items:center;gap:8px;background:var(--card);border:1px solid var(--rule);border-radius:12px;padding:6px 11px}
.ftx-search:focus-within{border-color:var(--sub)}
.ftx-search input{border:0;outline:0;background:none;flex:1;min-width:0}
.ftx-seg{display:flex;background:var(--card);border:1px solid var(--rule);border-radius:12px;padding:3px;flex-wrap:wrap}
.ftx-seg button{cursor:pointer;border:0;background:none;padding:4px 10px;border-radius:9px;color:var(--sub);white-space:nowrap;font-size:13px}
.ftx-seg button.on{background:var(--sel);color:var(--ink);font-weight:600}
.ftx-found{color:var(--sub);font-size:12.5px;font-variant-numeric:tabular-nums}

.ftx-grid{display:grid;grid-template-columns:minmax(0,1fr) 300px;gap:16px;align-items:start}
.ftx-card{position:relative;background:var(--card);border:1px solid var(--rule);border-radius:18px;box-shadow:var(--shadow);padding:16px 22px 20px;min-height:210px;display:flex;flex-direction:column}
.ftx-meta{display:flex;gap:7px;align-items:center;color:var(--sub);font-size:12.5px;flex-wrap:wrap}
.ftx-src{padding:1px 8px;border-radius:6px;background:var(--hover);color:var(--ink);font-weight:600}
.ftx-meta .ftx-likes{margin-left:auto}
.ftx-text{flex:1;display:flex;align-items:center;padding:14px 0 4px;font-size:clamp(18px,2.1vw,25px);line-height:1.55;white-space:pre-wrap;word-break:break-word}
.ftx-tag{font-size:12px;padding:2px 9px;border-radius:999px;font-weight:600}
.ftx-tag.good{background:var(--good-bg);color:var(--good)}.ftx-tag.funny{background:var(--funny-bg);color:var(--funny)}
.ftx-tag.goodfish{background:var(--goodfish-bg);color:var(--goodfish)}.ftx-tag.fish{background:var(--fish-bg);color:var(--fish)}
.ftx-tag.bad{background:var(--bad-bg);color:var(--bad)}.ftx-tag.auto{background:var(--auto-bg);color:var(--auto)}
.ftx-stamp{position:absolute;right:20px;bottom:14px;font-weight:800;font-size:18px;letter-spacing:.1em;border:3px solid currentColor;border-radius:10px;padding:1px 10px;transform:rotate(-8deg);opacity:0;transition:opacity .13s;pointer-events:none}
.ftx-stamp.on{opacity:.85}
.ftx-why{margin-top:8px;font-size:12.5px;color:var(--auto)}

.ftx-choices{display:grid;grid-template-columns:repeat(5,1fr);gap:9px;margin-top:12px}
.ftx-choice{cursor:pointer;text-align:left;border-radius:14px;padding:10px 11px 9px;border:2px solid transparent;display:grid;grid-template-columns:1fr auto;gap:1px 6px;align-items:center;background:var(--card);transition:transform .08s}
.ftx-choice b{font-size:16px}.ftx-choice small{grid-column:1/3;font-size:11px;opacity:.8}
.ftx-choice:hover{transform:translateY(-2px)}
.ftx-choice.hit{border-color:currentColor}
.ftx-choice.good{background:var(--good-bg);color:var(--good)}.ftx-choice.funny{background:var(--funny-bg);color:var(--funny)}
.ftx-choice.goodfish{background:var(--goodfish-bg);color:var(--goodfish)}.ftx-choice.fish{background:var(--fish-bg);color:var(--fish)}
.ftx-choice.bad{background:var(--bad-bg);color:var(--bad)}
.ftx-actions{display:flex;gap:9px;margin-top:9px}
.ftx-act{flex:1;cursor:pointer;display:flex;align-items:center;justify-content:center;gap:8px;padding:8px 11px;border-radius:12px;background:var(--card);border:1px solid var(--rule);font-size:13.5px}
.ftx-act:hover{border-color:var(--sub)}
.ftx-act:disabled{opacity:.4;cursor:default}

.ftx-side{background:var(--card);border:1px solid var(--rule);border-radius:16px;overflow:hidden}
.ftx-side h3{margin:0;padding:11px 13px;font-size:13px;border-bottom:1px solid var(--rule);display:flex;justify-content:space-between;color:var(--sub);font-weight:600}
.ftx-list{height:min(500px,calc(100vh - 360px));min-height:240px;overflow-y:auto;overscroll-behavior:contain}
.ftx-list{scrollbar-width:thin;scrollbar-color:var(--rule) transparent}
.ftx-list::-webkit-scrollbar{width:8px}
.ftx-list::-webkit-scrollbar-thumb{background:var(--rule);border-radius:4px}
.ftx-row{display:flex;gap:8px;align-items:flex-start;width:100%;text-align:left;cursor:pointer;border:0;border-bottom:1px solid var(--rule);background:none;padding:8px 13px}
.ftx-row:hover{background:var(--hover)}
.ftx-row.cur{background:var(--sel);box-shadow:inset 3px 0 0 var(--ink)}
.ftx-row .ftx-n{color:var(--faint);font-size:11px;min-width:24px;padding-top:2px;font-variant-numeric:tabular-nums}
.ftx-row .ftx-t{flex:1;font-size:13px;line-height:1.45;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden}
.ftx-empty{padding:26px 14px;text-align:center;color:var(--sub);font-size:13px}

.ftx-tiles{display:grid;grid-template-columns:repeat(auto-fit,minmax(170px,1fr));gap:11px;margin-bottom:16px}
.ftx-tile{background:var(--card);border:1px solid var(--rule);border-radius:14px;padding:13px 15px}
.ftx-tile .k{color:var(--sub);font-size:12px}.ftx-tile .v{font-size:20px;font-weight:700;margin-top:2px}
.ftx-ex{padding:6px 0;border-top:1px solid var(--ab-line)}
.ftx-ex-t{font-size:13.5px;line-height:1.55;white-space:pre-wrap}
.ftx-ex-m{font-size:11.5px;color:var(--ab-dim);margin-top:2px}
.ftx-tile .d{color:var(--sub);font-size:12.5px;margin-top:3px;line-height:1.6}
.ftx-box{background:var(--card);border:1px solid var(--rule);border-radius:14px;padding:13px 16px;margin-bottom:12px}
.ftx-box h4{margin:0 0 7px;font-size:14px}
.ftx-muted{color:var(--sub);font-size:12.5px}
.ftx-root table{width:100%;border-collapse:collapse;font-size:13px}
.ftx-root th,.ftx-root td{text-align:left;padding:6px 9px;border-bottom:1px solid var(--rule);vertical-align:top}
.ftx-root th{color:var(--sub);font-weight:600;font-size:12px}
.ftx-root code{font:12px ui-monospace,Consolas,monospace;background:var(--hover);padding:1px 5px;border-radius:5px;word-break:break-all}
.ftx-fishrow{display:flex;gap:10px;align-items:center;padding:9px 0;border-bottom:1px solid var(--rule)}
.ftx-fishrow .ftx-t{flex:1;font-size:13px}
.ftx-fishrow .ftx-r{color:var(--auto);font-size:12px;margin-top:2px}
.ftx-btn{cursor:pointer;border:1px solid var(--rule);background:var(--card);border-radius:10px;padding:6px 11px;font-size:13.5px}
.ftx-btn:hover{border-color:var(--sub)}
.ftx-btn.primary{background:var(--ink);color:var(--card);border-color:var(--ink)}
.ftx-btn.wide{width:100%;padding:9px 12px}
.ftx-btn:disabled{opacity:.5;cursor:default}
.ftx-root textarea{width:100%;min-height:150px;resize:vertical;background:var(--card);border:1px solid var(--rule);border-radius:12px;padding:11px 13px;outline:none;line-height:1.6}
.ftx-root textarea:focus,.ftx-field:focus{border-color:var(--sub)}
.ftx-field{background:var(--card);border:1px solid var(--rule);border-radius:10px;padding:6px 10px;outline:none}
.ftx-crumb{color:var(--sub);font-size:12.5px;margin-bottom:10px}

.ftx-help{border-top:1px solid var(--rule);background:var(--panel);padding:9px 18px 10px;display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1fr);gap:4px 24px;color:var(--sub);font-size:12.5px;line-height:1.55}
.ftx-help b{color:var(--ink);font-weight:600;font-size:12px}
.ftx-help ul{margin:3px 0 0;padding-left:16px}
.ftx-help li{margin:1px 0}
.ftx-help li b{font-weight:600;color:var(--ink)}

@media (max-width:1200px){
  .ftx-shell{grid-template-columns:220px minmax(0,1fr)}
  .ftx-grid{grid-template-columns:1fr}
  .ftx-list{height:320px}
}
@media (max-width:900px){
  .ftx-shell{grid-template-columns:1fr}
  .ftx-aside{border-right:0;border-bottom:1px solid var(--rule);max-height:230px}
  .ftx-choices{grid-template-columns:repeat(2,1fr)}
  .ftx-help{grid-template-columns:1fr;max-height:170px;overflow:auto}
}
`

const LABELS = [
  ['good', '好', '像真人说的，值得学', '1'],
  ['funny', '好笑', '好，而且有梗', '2'],
  ['goodfish', '好鱼', 'AI 写的，但有意思', '3'],
  ['fish', '是鱼', 'AI 八股，惹人烦', '4'],
  ['bad', '烂', '推广、引战、没内容', '5'],
]
const LABEL_NAME = { good: '好', funny: '好笑', goodfish: '好鱼', fish: '是鱼', bad: '烂' }
const SRC_NAME = { bili: 'B站', qq: 'QQ', wechat: '微信', text: '文本', tieba: '贴吧' }
const KIND_NAME = { comment: '评论', reply: '楼中楼', danmaku: '弹幕', chat: '聊天', line: '一句话' }
const FILTERS = [
  ['unlabeled', '未批'],
  ['all', '全部'],
  ['labeled', '已批'],
  ['autofish', '自动判鱼'],
]
const TABS = [
  ['label', '批注'],
  ['pack', '文风包'],
  ['black', '黑名单 & 被判成鱼的'],
  ['feed', '喂料'],
]

function stackSegs(p) {
  const segs = []
  for (const [key, color] of [
    ['good', 'var(--good)'],
    ['funny', 'var(--funny)'],
    ['goodfish', 'var(--goodfish)'],
    ['fish', 'var(--fish)'],
    ['bad', 'var(--bad)'],
    ['autoFish', 'var(--auto)'],
  ]) {
    if (p[key]) segs.push(h('i', { key, style: { width: (p[key] / Math.max(1, p.total)) * 100 + '%', background: color } }))
  }
  return segs
}

return function Panel({ toast }) {
  const [tab, setTab] = useState('label')
  const [state, setState] = useState(null)
  const [items, setItems] = useState(null)
  const [filter, setFilter] = useState('unlabeled')
  const [q, setQ] = useState('')
  const [pack, setPack] = useState('')
  const [cur, setCur] = useState(0)
  const [busy, setBusy] = useState('')
  const [undone, setUndone] = useState([])
  const [rules, setRules] = useState(null)
  const [autofish, setAutofish] = useState(null)
  const [guard, setGuard] = useState(null)
  const [packInfo, setPackInfo] = useState(null)
  const [books, setBooks] = useState(null)
  const [bookText, setBookText] = useState('')
  const [bookLoadedKey, setBookLoadedKey] = useState(null)
  const [bookConfirmDel, setBookConfirmDel] = useState(false)
  const [feed, setFeed] = useState('')
  const [feedScene, setFeedScene] = useState('')
  const [feedNewName, setFeedNewName] = useState('')
  const [confirmDel, setConfirmDel] = useState('')
  const timer = useRef(null)
  const reqSeq = useRef(0)

  const loadState = async () => {
    try {
      setState(await call('/state'))
    } catch (e) {
      toast('读统计失败：' + e.message)
    }
  }

  const loadItems = async (opts) => {
    const o = opts || {}
    const mine = ++reqSeq.current
    try {
      const r = await call(
        `/items?filter=${encodeURIComponent(o.filter ?? filter)}&q=${encodeURIComponent(o.q ?? q)}&pack=${encodeURIComponent(o.pack ?? pack)}&limit=300`,
      )
      if (mine !== reqSeq.current) return
      setItems(r)
      if (!o.keep) setCur(0)
    } catch (e) {
      toast('读语料失败：' + e.message)
    }
  }

  useEffect(() => {
    loadState()
  }, [])

  useEffect(() => {
    clearTimeout(timer.current)
    timer.current = setTimeout(() => loadItems(), q ? 350 : 0)
    return () => clearTimeout(timer.current)
  }, [filter, q, pack])

  const list = (items && items.items) || []
  const it = list[cur] || null

  const mark = async (value) => {
    if (!it || busy) return
    setBusy('mark')
    try {
      const r = await call('/label', { id: it.id, label: value })
      setUndone((s) => [...s, { id: it.id, prev: it.label || '' }].slice(-80))
      setItems((s) =>
        s ? { ...s, items: s.items.map((x) => (x.id === it.id ? { ...x, label: value, autoFish: false } : x)) } : s,
      )
      setCur((c) => Math.min(c + 1, Math.max(0, list.length - 1)))
      if (r && r.distilled && r.distilled.ok) toast('攒够 20 条，顺手蒸馏了一次')
      loadState()
    } catch (e) {
      toast('批注失败：' + e.message)
    }
    setBusy('')
  }

  const undo = async () => {
    const last = undone[undone.length - 1]
    if (!last || busy) return
    setBusy('undo')
    try {
      await call('/label', { id: last.id, label: last.prev || '' })
      setUndone((s) => s.slice(0, -1))
      setItems((s) =>
        s ? { ...s, items: s.items.map((x) => (x.id === last.id ? { ...x, label: last.prev || null } : x)) } : s,
      )
      loadState()
      toast('撤销了上一条')
    } catch (e) {
      toast('撤销失败：' + e.message)
    }
    setBusy('')
  }

  const clearMark = async () => {
    if (!it || busy) return
    setBusy('clear')
    try {
      await call('/label', { id: it.id, label: '' })
      setItems((s) => s ? { ...s, items: s.items.map((x) => (x.id === it.id ? { ...x, label: null } : x)) } : s)
      loadState()
    } catch (e) {
      toast('清标记失败：' + e.message)
    }
    setBusy('')
  }

  const distill = async () => {
    setBusy('distill')
    try {
      const r = await call('/distill', {})
      toast(r.message || (r.ok ? '蒸馏完成' : '蒸馏失败'))
      loadState()
      loadItems({ keep: true })
      if (packInfo) loadPack()
    } catch (e) {
      toast('蒸馏失败：' + e.message)
    }
    setBusy('')
  }

  const loadPack = async () => {
    try {
      setPackInfo(await call('/pack' + (pack ? '?pack=' + encodeURIComponent(pack) : '')))
    } catch (e) {
      toast('读文风包失败：' + e.message)
    }
  }

  const loadBook = async () => {
    try {
      const r = await call('/playbooks')
      setBooks(r.books || [])
      setBookText((r.book && r.book.text) || '')
      setBookLoadedKey((r.book && r.book.key) || '全部')
      setBookConfirmDel(false)
    } catch (e) {
      toast('读打法失败：' + e.message)
    }
  }

  const saveBook = async () => {
    if (!bookText.trim()) {
      toast('先写点打法，至少 30 个字')
      return
    }
    setBusy('book')
    try {
      const r = await call('/playbooks', { text: bookText })
      toast(r.message || (r.ok ? '打法已存' : '存失败'))
      if (r.ok) {
        if (r.long) toast('这页超过 1000 字了（引的原文不算）；能压就压一点，pack 会短一些。')
        await loadBook()
      }
    } catch (e) {
      toast('存打法失败：' + e.message)
    }
    setBusy('')
  }

  const delBook = async () => {
    setBusy('bookdel')
    try {
      const r = await call('/playbooks', { op: 'delete' })
      toast(r.message || (r.ok ? '打法已删' : '删失败'))
      if (r.ok) {
        setBookText('')
        setBookConfirmDel(false)
        await loadBook()
      }
    } catch (e) {
      toast('删打法失败：' + e.message)
    }
    setBusy('')
  }

  const loadBlack = async () => {
    try {
      const [r1, r2, r3] = await Promise.all([
        call('/blacklist'),
        call('/items?filter=autofish&limit=200'),
        call('/guard?limit=30'),
      ])
      setRules(r1.rules || [])
      setAutofish(r2.items || [])
      setGuard(r3)
    } catch (e) {
      toast('读黑名单失败：' + e.message)
    }
  }

  useEffect(() => {
    if (tab === 'pack') loadPack()
    if (tab === 'black' && !rules) loadBlack()
  }, [tab, pack])

  useEffect(() => {
    if (tab === 'pack') loadBook()
  }, [tab])

  const sendFeed = async () => {
    if (!feed.trim()) {
      toast('先贴点真人说的话，一行一条')
      return
    }
    setBusy('feed')
    try {
      const r = await call('/feed', { text: feed, scene: feedScene || feedNewName.trim() })
      toast(`读进 ${r.read} 条，新增 ${r.added} 条${r.distilled ? '，已重新蒸馏' : ''}`)
      setFeed('')
      setFeedNewName('')
      loadState()
      loadItems({ keep: true })
    } catch (e) {
      toast('喂料失败：' + e.message)
    }
    setBusy('')
  }

  const doDelete = async (key) => {
    setBusy('del')
    try {
      const r = await call('/pack/delete', { key })
      toast(`删了 ${r.deleted} 条（进 trash.jsonl，能找回）`)
      setConfirmDel('')
      if (pack === key) setPack('')
      loadState()
      loadItems({ keep: true })
    } catch (e) {
      toast('删除失败：' + e.message)
    }
    setBusy('')
  }

  // 快捷键：1-5 批注 / Z 撤销 / 空格 跳过 / ← → 翻
  useEffect(() => {
    const onKey = (e) => {
      const t = e.target || {}
      if (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable) return
      if (e.ctrlKey || e.metaKey || e.altKey) return
      if (tab !== 'label') return
      const hit = LABELS.find((x) => x[3] === e.key)
      if (hit) {
        e.preventDefault()
        mark(hit[0])
      } else if (e.key === 'z' || e.key === 'Z') {
        e.preventDefault()
        undo()
      } else if (e.key === ' ') {
        e.preventDefault()
        setCur((c) => Math.min(c + 1, Math.max(0, list.length - 1)))
      } else if (e.key === 'ArrowRight') {
        setCur((c) => Math.min(c + 1, Math.max(0, list.length - 1)))
      } else if (e.key === 'ArrowLeft') {
        setCur((c) => Math.max(0, c - 1))
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [tab, it, list.length, undone, busy])

  const ov = state && state.overview
  const cap = (state && state.cap) || 10000
  const packs = (state && state.packs) || []

  const pills = ov
    ? [
        ['语料', ov.total],
        ['手动批注', ov.labeled],
        ['好', ov.count.good],
        ['好笑', ov.count.funny],
        ['好鱼', ov.count.goodfish],
        ['鱼', ov.count.fish],
        ['烂', ov.count.bad],
        ['自动批', ov.auto],
        ['其中判鱼', ov.autoFish],
      ]
    : []

  return h(
    'div',
    { className: 'ftx-root' },
    h('style', { dangerouslySetInnerHTML: { __html: CSS } }),

    // ---- 顶栏 ----
    h(
      'div',
      { className: 'ftx-top' },
      h('div', { className: 'ftx-logo' }, '鱼'),
      h(
        'div',
        null,
        h('h1', null, '鱼塘'),
        h('div', { className: 'ftx-sub' }, '鱼塘控制台'),
      ),
      h(
        'div',
        { className: 'ftx-ov' },
        ...pills.map(([k, v], i) => h('span', { key: i, className: 'ftx-pill' }, k + ' ', h('b', null, String(v)))),
      ),
    ),

    h(
      'div',
      { className: 'ftx-shell' },
      // ---- 左：语料包 ----
      h(
        'aside',
        { className: 'ftx-aside' },
        h('h2', null, '语料包'),
        h(
          'div',
          { className: 'ftx-packs' },
          h(
            'button',
            {
              className: 'ftx-pack' + (pack === '' ? ' on' : ''),
              onClick: () => setPack(''),
            },
            h(
              'div',
              { className: 'ftx-phead' },
              h('span', { className: 'ftx-pname' }, '全部'),
              h('span', { className: 'ftx-nums' }, `${ov ? ov.total : '—'} 条`),
            ),
            h(
              'div',
              { className: 'ftx-stack' },
              ...(ov
                ? [
                    ['good', 'var(--good)'],
                    ['funny', 'var(--funny)'],
                    ['goodfish', 'var(--goodfish)'],
                    ['fish', 'var(--fish)'],
                    ['bad', 'var(--bad)'],
                  ]
                    .map(([k, c]) => [k, c, ov.count[k]])
                    .concat([['autoFish', 'var(--auto)', ov.autoFish]])
                    .map(([k, c, n]) =>
                      n ? h('i', { key: k, style: { width: (n / Math.max(1, ov.total)) * 100 + '%', background: c } }) : null,
                    )
                : []),
            ),
            h('div', { className: 'ftx-nums' }, ov ? `手动 ${ov.labeled} · 自动 ${ov.auto}` : ''),
          ),
          ...packs.map((p) =>
            h(
              'div',
              { key: p.key, className: 'ftx-pack' + (pack === p.key ? ' on' : '') },
              confirmDel === p.key
                  ? h(
                      'div',
                      null,
                      h('div', { className: 'ftx-nums', style: { color: 'var(--ab-err,#cf222e)' } }, `删掉「${p.key}」的 ${p.total} 条？`),
                      h(
                        'div',
                        { style: { display: 'flex', gap: 5, marginTop: 5 } },
                        h('button', { className: 'ftx-btn', style: { padding: '3px 9px' }, onClick: () => setConfirmDel('') }, '算了'),
                        h(
                          'button',
                          { className: 'ftx-btn', style: { padding: '3px 9px', background: 'var(--ab-err,#cf222e)', color: 'var(--ab-bg,#fff)', borderColor: 'var(--ab-err,#cf222e)' }, onClick: () => doDelete(p.key) },
                          '真删',
                        ),
                      ),
                    )
                  : h(
                      'div',
                      { className: 'ftx-phead' },
                      h(
                        'button',
                        {
                          className: 'ftx-pname',
                          style: { border: 0, background: 'none', padding: 0, textAlign: 'left', cursor: 'pointer' },
                          onClick: () => setPack(p.key),
                          title: p.key,
                        },
                        p.key,
                      ),
                      h(
                        'div',
                        { className: 'ftx-ptools' },
                        h(
                          'button',
                          {
                            className: 'ftx-ico',
                            title: '删掉这个包',
                            onClick: (e) => {
                              e.stopPropagation()
                              setConfirmDel(p.key)
                            },
                          },
                          '✕',
                        ),
                      ),
                    ),
              h('div', { className: 'ftx-stack' }, ...stackSegs(p)),
              h(
                'div',
                { className: 'ftx-nums' },
                `${p.total} 条 · 好 ${p.good} · 好笑 ${p.funny} · 好鱼 ${p.goodfish} · 鱼 ${p.fish} · 烂 ${p.bad} · 自动判 ${p.autoFish}`,
              ),
            ),
          ),
        ),
        h(
          'div',
          { className: 'ftx-sidefoot' },
          h('button', { className: 'ftx-btn primary wide', onClick: distill, disabled: busy === 'distill' }, busy === 'distill' ? '蒸馏中……（十几秒）' : '立即蒸馏'),
          h('div', { className: 'ftx-muted', style: { fontSize: 11.5 } }, '按现在的批注重新生成文风包。平时每批 20 条自动蒸馏一次，一般不用手动点。'),
        ),
        h(
          'div',
          { className: 'ftx-legend' },
          ...[
            ['好', 'var(--good)'],
            ['好笑', 'var(--funny)'],
            ['好鱼', 'var(--goodfish)'],
            ['鱼(手动)', 'var(--fish)'],
            ['烂', 'var(--bad)'],
            ['自动判鱼', 'var(--auto)'],
          ].map(([n, c], i) => h('span', { key: i, style: { '--c': c } }, n)),
        ),
      ),

      // ---- 右：主区 ----
      h(
        'main',
        { className: 'ftx-main' },
        h(
          'div',
          { className: 'ftx-tabs' },
          ...TABS.map(([k, n]) => h('button', { key: k, className: 'ftx-tab' + (tab === k ? ' on' : ''), onClick: () => setTab(k) }, n)),
        ),

        // 批注
        tab === 'label'
          ? h(
              'section',
              { className: 'ftx-view' },
              h(
                'div',
                { className: 'ftx-toolbar' },
                h(
                  'label',
                  { className: 'ftx-search' },
                  h('span', { style: { color: 'var(--sub)' } }, '⌕'),
                  h('input', {
                    placeholder: '搜关键词，比如「董事长」',
                    value: q,
                    onChange: (e) => setQ(e.target.value),
                  }),
                ),
                h(
                  'div',
                  { className: 'ftx-seg' },
                  ...FILTERS.map(([k, n]) =>
                    h(
                      'button',
                      {
                        key: k,
                        className: filter === k ? 'on' : '',
                        onClick: () => setFilter(k),
                      },
                      n,
                    ),
                  ),
                ),
                h('span', { className: 'ftx-found' }, items ? `命中 ${items.total} 条` + (items.total > list.length ? `（先显示 ${list.length} 条）` : '') : ''),
              ),
              h(
                'div',
                { className: 'ftx-grid' },
                h(
                  'div',
                  null,
                  it
                    ? h(
                        'div',
                        { className: 'ftx-card' },
                        h(
                          'div',
                          { className: 'ftx-meta' },
                          h('span', { className: 'ftx-src' }, SRC_NAME[it.source] || it.source),
                          h('span', null, KIND_NAME[it.kind] || it.kind || ''),
                          h('span', null, it.pack || ''),
                          it.label
                            ? h('span', { className: 'ftx-tag ' + it.label }, LABEL_NAME[it.label])
                            : null,
                          it.autoFish ? h('span', { className: 'ftx-tag auto' }, '自动判鱼') : null,
                          !it.label && !it.autoFish ? h('span', { className: 'ftx-tag auto' }, '自动当真人') : null,
                          it.likes ? h('span', { className: 'ftx-likes' }, `♡ ${it.likes}`) : null,
                        ),
                        h('div', { className: 'ftx-text' }, it.text),
                        it.reasons && it.reasons.length ? h('div', { className: 'ftx-why' }, '判词：' + it.reasons.join(' / ')) : null,
                        it.label ? h('div', { className: 'ftx-stamp on', style: { color: 'var(--' + it.label + ')' } }, LABEL_NAME[it.label]) : null,
                      )
                    : h('div', { className: 'ftx-card' }, h('div', { className: 'ftx-empty' }, items ? '这个筛选下没有语料了。' : '读语料中……')),
                  h(
                    'div',
                    { className: 'ftx-choices' },
                    ...LABELS.map(([k, n, d, key]) =>
                      h(
                        'button',
                        {
                          key: k,
                          className: 'ftx-choice ' + k + (it && it.label === k ? ' hit' : ''),
                          onClick: () => mark(k),
                          disabled: !it || !!busy,
                        },
                        h('b', null, n),
                        h('kbd', null, key),
                        h('small', null, d),
                      ),
                    ),
                  ),
                  h(
                    'div',
                    { className: 'ftx-actions' },
                    h('button', { className: 'ftx-act', onClick: undo, disabled: !undone.length || !!busy }, '↩ 撤销上一条 ', h('kbd', null, 'Z')),
                    h('button', { className: 'ftx-act', onClick: clearMark, disabled: !it || !!busy }, '清掉这条的标记'),
                    h(
                      'button',
                      {
                        className: 'ftx-act',
                        onClick: () => setCur((c) => Math.min(c + 1, Math.max(0, list.length - 1))),
                        disabled: !list.length,
                      },
                      '跳过这条 ',
                      h('kbd', null, '空格'),
                      ' →',
                    ),
                  ),
                ),
                h(
                  'div',
                  { className: 'ftx-side' },
                  h('h3', null, h('span', null, '接下来'), h('span', null, list.length ? `${cur + 1} / ${list.length}` : '')),
                  h(
                    'div',
                    { className: 'ftx-list' },
                    list.length
                      ? list.map((x, i) =>
                          h(
                            'button',
                            {
                              key: x.id,
                              className: 'ftx-row' + (i === cur ? ' cur' : ''),
                              onClick: () => setCur(i),
                            },
                            h('span', { className: 'ftx-n' }, String(i + 1)),
                            h('span', { className: 'ftx-t' }, x.text),
                          ),
                        )
                      : h('div', { className: 'ftx-empty' }, items ? '没有待批的了' : '读取中……'),
                  ),
                ),
              ),
            )
          : null,

        // 文风包
        tab === 'pack'
          ? h(
              'section',
              { className: 'ftx-view' },
              h(
                'div',
                { className: 'ftx-tiles' },
                h('div', { className: 'ftx-tile' }, h('div', { className: 'k' }, '语料条数'), h('div', { className: 'v' }, String(ov ? ov.total : '—')), h('div', { className: 'd' }, `上限 ${cap}，还差 ${ov ? Math.max(0, cap - ov.total) : '—'} 条`)),
                h('div', { className: 'ftx-tile' }, h('div', { className: 'k' }, '手动批注'), h('div', { className: 'v' }, String(ov ? ov.labeled : '—')), h('div', { className: 'd' }, `自动判鱼 ${ov ? ov.autoFish : '—'} 条`)),
                h('div', { className: 'ftx-tile' }, h('div', { className: 'k' }, '文风包'), h('div', { className: 'v' }, packInfo && packInfo.pack ? (packInfo.pack.made || '未知') : '—'), h('div', { className: 'd' }, '蒸馏时间')),
                h('div', { className: 'ftx-tile' }, h('div', { className: 'k' }, '当前看的是'), h('div', { className: 'v' }, packInfo && packInfo.pack ? packInfo.pack.name : '—'), h('div', { className: 'd' }, (() => { const L = packInfo && packInfo.pack && packInfo.pack.length; if (!L) return ''; if (typeof L === 'number') return `${L} 字符`; return `中位 ${L.median} 字（${L.p25}–${L.p75}）` })())),
              ),
              packInfo && packInfo.pack
                ? h(
                    'div',
                    { className: 'ftx-box' },
                    h('h4', null, '这份文风包长什么样'),
                    h(
                      'table',
                      null,
                      h('tbody', null,
                        h('tr', null, h('th', null, '结尾不加标点'), h('td', null, packInfo.pack.noEndPunctRatio != null ? Math.round(packInfo.pack.noEndPunctRatio * 100) + '%' : '—')),
                        h('tr', null, h('th', null, '常见结尾'), h('td', null, (packInfo.pack.endings || []).slice(0, 6).map((x) => (x[0] !== undefined ? `${x[0]}(${x[1]})` : String(x))).join('　') || '—')),
                        h('tr', null, h('th', null, '语气词'), h('td', null, (packInfo.pack.particles || []).slice(0, 6).map((x) => (x[0] !== undefined ? `${x[0]}(${x[1]})` : String(x))).join('　') || '—')),
                        h('tr', null, h('th', null, '开头'), h('td', null, (packInfo.pack.openings || []).slice(0, 6).map((x) => (x[0] !== undefined ? `${x[0]}(${x[1]})` : String(x))).join('　') || '—')),
                      ),
                    ),
                    packInfo.pack.examples && packInfo.pack.examples.length
                      ? h('div', { style: { marginTop: 10 } }, h('div', { className: 'ftx-muted', style: { marginBottom: 5 } }, '范例（照这个味道说话，别抄原句）'),
                        ...packInfo.pack.examples.slice(0, 6).map((e, i) => {
                          const obj = e && typeof e === 'object'
                          const text = obj ? (e.text || '') : String(e)
                          const meta = obj
                            ? [e.source === 'bili' ? 'B站' : e.source, e.where, e.likes ? `赞 ${e.likes}` : ''].filter(Boolean).join(' · ')
                            : ''
                          return h(
                            'div',
                            { key: i, className: 'ftx-ex' },
                            h('div', { className: 'ftx-ex-t' }, text),
                            meta ? h('div', { className: 'ftx-ex-m' }, meta) : null,
                          )
                        }))
                      : null,
                  )
                : h('div', { className: 'ftx-box' }, h('div', { className: 'ftx-muted' }, packInfo ? '还没有文风包，点「立即蒸馏」蒸一次。' : '读取中……')),
              h(
                'div',
                { className: 'ftx-box' },
                h('h4', null, '各场合'),
                h(
                  'table',
                  null,
                  h('thead', null, h('tr', null, h('th', null, '场合'), h('th', null, '条数'), h('th', null, '已批'), h('th', null, '自动判鱼'))),
                  h(
                    'tbody',
                    null,
                    ...packs.map((p) =>
                      h(
                        'tr',
                        { key: p.key },
                        h('td', null, p.key),
                        h('td', null, String(p.total)),
                        h('td', null, String(p.total - p.unlabeled)),
                        h('td', null, String(p.autoFish)),
                      ),
                    ),
                  ),
                ),
              ),
              h(
                'div',
                { className: 'ftx-box' },
                h('h4', null, '打法（自己写的一页，普通蒸馏不冲；深度蒸馏覆盖前会备份）'),
                h(
                  'div',
                  { className: 'ftx-muted', style: { marginBottom: 7 } },
                  '不分场合，只有一页总的。存完每轮注入就带上。至少 30 个字，覆盖前旧版进备份。',
                ),
                books
                  ? (books.find((b) => b.key === '全部') || books.length)
                    ? h(
                        'div',
                        { className: 'ftx-muted', style: { marginBottom: 7 } },
                        '已存：' + books.filter((b) => b.key === '全部').map((b) => `总的打法（${b.made || '未知时间'}，${b.chars} 字）`).join('、'),
                      )
                    : h('div', { className: 'ftx-muted', style: { marginBottom: 7 } }, '还没有打法。下面写一页，点保存。')
                  : h('div', { className: 'ftx-muted', style: { marginBottom: 7 } }, '读取中……'),
                h('textarea', {
                  placeholder: '写一页打法：接话方式、包袱怎么搭、态度、干货怎么塞……',
                  value: bookText,
                  onChange: (e) => setBookText(e.target.value),
                }),
                h(
                  'div',
                  { style: { display: 'flex', gap: 9, marginTop: 9, alignItems: 'center', flexWrap: 'wrap' } },
                  h('button', { className: 'ftx-btn primary', onClick: saveBook, disabled: busy === 'book' }, busy === 'book' ? '存着……' : '保存打法'),
                  bookLoadedKey && (books || []).some((b) => b.key === bookLoadedKey)
                    ? bookConfirmDel
                      ? h(
                          'span',
                          null,
                          h('span', { style: { color: 'var(--ab-err,#cf222e)' } }, `删掉「${bookLoadedKey}」这页打法？`),
                          ' ',
                          h('button', { className: 'ftx-btn', onClick: () => setBookConfirmDel(false) }, '算了'),
                          ' ',
                          h(
                            'button',
                            { className: 'ftx-btn', style: { background: 'var(--ab-err,#cf222e)', color: 'var(--ab-bg,#fff)', borderColor: 'var(--ab-err,#cf222e)' }, onClick: delBook, disabled: busy === 'bookdel' },
                            busy === 'bookdel' ? '删着……' : '真删',
                          ),
                        )
                      : h('button', { className: 'ftx-btn', onClick: () => setBookConfirmDel(true) }, '删这页打法')
                    : null,
                  h('span', { className: 'ftx-muted' }, `已加载的打法：${bookLoadedKey || '无'}`),
                ),
              ),
            )
          : null,

        // 黑名单 & 被判成鱼的
        tab === 'black'
          ? h(
              'section',
              { className: 'ftx-view' },
              h('div', { className: 'ftx-crumb' }, '判错了就点「放回」，它会被标成「好」，下次蒸馏重新算进真人里。'),
              h(
                'div',
                { className: 'ftx-box' },
                h('h4', null, '发前拦截'),
                guard
                  ? h(
                      'div',
                      null,
                      h(
                        'div',
                        { className: 'ftx-muted', style: { marginBottom: 7 } },
                        `现在是「${(guard.modes || []).find((m) => m.value === guard.mode)?.label || guard.mode}」；今天记了 ${guard.today?.rows || 0} 条命中` +
                          (guard.today?.blocked ? `，拦下 ${guard.today.blocked} 条` : '') +
                          '。模式在模块设置里改；只动「删了不破句」的那一小撮，删空时 scrub 退回原文、block 整条拦下。',
                      ),
                      (guard.rows || []).length
                        ? guard.rows.map((x, i) => {
                            const label = (x.hits || []).map((v) => `${v.label}×${v.count}`).join(' ')
                            const probs = (x.problems || []).slice(0, 2).join('；')
                            const when = String(x.at || '').slice(5, 16).replace('T', ' ')
                            return h(
                              'div',
                              { key: i, className: 'ftx-fishrow' },
                              h(
                                'div',
                                { className: 'ftx-t' },
                                `${when} · ${x.mode}${x.blocked ? ' · 拦下' : ''}${label ? ' · ' + label : ''}${probs ? ' · ' + probs : ''}`,
                                h('div', { className: 'ftx-r' }, x.before + (x.after && x.after !== x.before ? ` → ${x.after}` : '')),
                              ),
                            )
                          })
                        : h('div', { className: 'ftx-muted' }, '还没有命中记录。'),
                    )
                  : h('div', { className: 'ftx-muted' }, '读取中……'),
              ),
              h(
                'div',
                { className: 'ftx-box' },
                h('h4', null, '被自动判成鱼的（可以放回）'),
                (autofish || []).length
                  ? autofish.map((x) =>
                      h(
                        'div',
                        { key: x.id, className: 'ftx-fishrow' },
                        h(
                          'div',
                          { className: 'ftx-t' },
                          x.text,
                          x.reasons && x.reasons.length ? h('div', { className: 'ftx-r' }, x.reasons.join(' / ')) : null,
                        ),
                        h(
                          'button',
                          {
                            className: 'ftx-btn',
                            onClick: async () => {
                              setBusy('putback')
                              try {
                                await call('/label', { id: x.id, label: 'good' })
                                toast('放回去了，标成「好」')
                                loadBlack()
                                loadState()
                              } catch (e) {
                                toast('放回失败：' + e.message)
                              }
                              setBusy('')
                            },
                          },
                          '放回',
                        ),
                      ),
                    )
                  : h('div', { className: 'ftx-muted' }, autofish ? '没有自动判成鱼的。' : '读取中……'),
              ),
              h(
                'div',
                { className: 'ftx-box' },
                h('h4', null, '黑名单规则一览'),
                h('div', { className: 'ftx-muted', style: { marginBottom: 7 } }, '内置规则命中一条就拦；软信号要叠两条以上，或者再加上重复，才判成鱼。'),
                h(
                  'table',
                  null,
                  h('thead', null, h('tr', null, h('th', null, '类型'), h('th', null, '正则'), h('th', null, '说明'))),
                  h('tbody', null, ...(rules || []).map((r, i) => h('tr', { key: i }, h('td', null, r.kind), h('td', null, h('code', null, r.pattern)), h('td', null, r.why)))),
                ),
              ),
            )
          : null,

        // 喂料
        tab === 'feed'
          ? h(
              'section',
              { className: 'ftx-view' },
              h(
                'div',
                { className: 'ftx-box' },
                h('h4', null, '粘贴进来学'),
                h('div', { className: 'ftx-muted', style: { marginBottom: 7 } }, '一行一条：聊天记录、帖子、你觉得说得好的话都行。手机号、链接、表情会自动去掉。'),
                h('textarea', { placeholder: '一行一条……', value: feed, onChange: (e) => setFeed(e.target.value) }),
                h(
                  'div',
                  { style: { display: 'flex', gap: 9, marginTop: 9, alignItems: 'center', flexWrap: 'wrap' } },
                  h('span', { className: 'ftx-muted' }, '放进'),
                  h(
                    'select',
                    { className: 'ftx-field', value: feedScene, onChange: (e) => setFeedScene(e.target.value), style: { maxWidth: 320 } },
                    h('option', { value: '' }, '新语料包（下面起名）'),
                    ...packs.map((p) => h('option', { key: p.key, value: p.key }, `${p.key}（${p.total}）`)),
                  ),
                  h('input', {
                    className: 'ftx-field',
                    placeholder: '新包名字，比如「技术群」',
                    value: feedScene ? '' : feedNewName,
                    disabled: !!feedScene,
                    onChange: (e) => setFeedNewName(e.target.value),
                    style: { width: 180, opacity: feedScene ? 0.4 : 1 },
                  }),
                  h('button', { className: 'ftx-btn primary', onClick: sendFeed, disabled: busy === 'feed' }, busy === 'feed' ? '喂着……' : '喂进去'),
                ),
              ),
              h(
                'div',
                { className: 'ftx-box' },
                h('h4', null, '当前语料'),
                h('div', { className: 'ftx-muted' }, ov ? `共 ${ov.total} 条，手动批注 ${ov.labeled} 条，自动判鱼 ${ov.autoFish} 条；上限 ${cap}，还差 ${Math.max(0, cap - ov.total)} 条。` : '读取中……'),
              ),
            )
          : null,
      ),
    ),

    // ---- 底：使用说明 ----
    h(
      'div',
      { className: 'ftx-help' },
      h(
        'div',
        null,
        h('b', null, '怎么用'),
        h(
          'ul',
          null,
          h('li', null, '左边挑语料包，中间按 1–5 打分：1 好 / 2 好笑 / 3 好鱼 / 4 是鱼 / 5 烂'),
          h('li', null, 'Z 撤销，空格跳过，← → 翻上一条下一条'),
          h('li', null, '每攒 20 条自己蒸馏一次；想马上重来，点左下「立即蒸馏」'),
          h('li', null, '新语料去「喂料」一行一条贴；自动判鱼和发前拦截在「黑名单」；开关在「设置」'),
        ),
      ),
      h(
        'div',
        null,
        h('b', null, '她会用的工具（跟她说人话就行）'),
        h(
          'ul',
          null,
          h('li', null, '问「学了多少条」→ fishtalk_status 查数'),
          h('li', null, '「这句像不像鱼」→ check 自查；想听口气 → pack 翻文风包'),
          h('li', null, '「学点新的」→ learn 去 B 站抓；读到好弹幕 → feed 喂进来'),
          h('li', null, '「压一页打法」→ deep，要烧模型，她会先问你；打法也能在「文风包」页直接写、存、删'),
          h('li', null, '命令 /鱼塘 看统计；/清理语料 先列清单，回「确认」才真删'),
          h('li', null, '「测试一句」不过拦截钩子，验拦截得在 QQ 里真回一条'),
        ),
      ),
    ),
  )
}
