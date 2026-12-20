// 会话换新 · 面板
// 结构：顶栏状态 → 目标表（每行「立即换新」）→ 三个按钮 → 最近 20 条 → 说明。
// 数据全走 call('/xxx')，宿主自动补 /ext/session-rotation 前缀；写操作都是 POST。
// 配色用 Aurabot 控制台的 --ab-* 变量，深浅色主题自动跟随。

const { useState, useEffect } = React

const CSS = `
.srx-root{
  --bg:var(--ab-bg,#fff);--panel:var(--ab-card-2,#f6f8fa);--card:var(--ab-card,#fff);
  --ink:var(--ab-text,#1f2328);--sub:var(--ab-sub,#57606a);--faint:var(--ab-dim,#8b949e);
  --rule:var(--ab-line,#e5e8ec);--hover:var(--ab-hover,rgba(0,0,0,.04));
  --good:var(--ab-ok,#1a7f37);--warn:var(--ab-warn,#bf8700);--bad:var(--ab-err,#cf222e);
  --sea:var(--ab-sea,#3d7fd6);--sel:var(--ab-foam-2,rgba(61,127,214,.18));
  --shadow:var(--ab-shadow,0 1px 2px rgba(15,40,80,.05),0 6px 20px rgba(15,40,80,.06));
  background:var(--bg);color:var(--ink);border:1px solid var(--rule);border-radius:16px;
  font:15px/1.55 system-ui,"PingFang SC","Microsoft YaHei",sans-serif;overflow:hidden;
}
.srx-root *{box-sizing:border-box}
.srx-top{display:flex;align-items:center;gap:12px;padding:13px 18px;border-bottom:1px solid var(--rule);background:var(--panel);flex-wrap:wrap}
.srx-top h1{margin:0;font-size:17px;letter-spacing:.04em;white-space:nowrap}
.srx-sub{color:var(--sub);font-size:12.5px;white-space:nowrap}
.srx-pills{margin-left:auto;display:flex;gap:7px;flex-wrap:wrap;font-size:12.5px}
.srx-pill{padding:3px 10px;border-radius:999px;background:var(--card);border:1px solid var(--rule);white-space:nowrap;font-variant-numeric:tabular-nums}
.srx-pill b{font-weight:700}
.srx-pill.ok b{color:var(--good)} .srx-pill.warn b{color:var(--warn)} .srx-pill.bad b{color:var(--bad)}
.srx-body{padding:15px 18px 20px}
.srx-bar{display:flex;gap:8px;align-items:center;flex-wrap:wrap;margin-bottom:12px}
.srx-btn{cursor:pointer;border:1px solid var(--rule);background:var(--card);color:var(--ink);border-radius:10px;padding:6px 12px;font:inherit;font-size:13.5px}
.srx-btn:hover{background:var(--hover)}
.srx-btn.primary{background:var(--sea);border-color:var(--sea);color:#fff}
.srx-btn.primary:hover{filter:brightness(1.05)}
.srx-btn:disabled{opacity:.5;cursor:default}
.srx-btn.mini{padding:3px 9px;font-size:12.5px}
.srx-note{color:var(--sub);font-size:12.5px}
.srx-err{margin:0 0 12px;padding:9px 12px;border-radius:10px;border:1px solid color-mix(in srgb,var(--bad) 35%,transparent);
  background:color-mix(in srgb,var(--bad) 8%,transparent);color:var(--bad);font-size:13px;white-space:pre-wrap}
.srx-wrap{overflow:auto;border:1px solid var(--rule);border-radius:12px;background:var(--card)}
.srx-table{width:100%;border-collapse:collapse;font-size:13px;min-width:760px}
.srx-table th{text-align:left;padding:8px 10px;background:var(--panel);color:var(--sub);font-weight:600;white-space:nowrap;border-bottom:1px solid var(--rule)}
.srx-table td{padding:8px 10px;border-bottom:1px solid var(--rule);white-space:nowrap;font-variant-numeric:tabular-nums}
.srx-table tr:last-child td{border-bottom:0}
.srx-table tr:hover td{background:var(--hover)}
.srx-mono{font:12.5px ui-monospace,Consolas,monospace;color:var(--sub)}
.srx-title{max-width:230px;overflow:hidden;text-overflow:ellipsis;display:inline-block;vertical-align:bottom}
.srx-tag{display:inline-block;padding:1px 7px;border-radius:999px;font-size:12px;border:1px solid var(--rule);color:var(--sub);background:var(--panel)}
.srx-tag.rotate{color:var(--good);border-color:color-mix(in srgb,var(--good) 40%,transparent);background:color-mix(in srgb,var(--good) 9%,transparent)}
.srx-tag.skip{color:var(--faint)}
.srx-tag.dry{color:var(--warn);border-color:color-mix(in srgb,var(--warn) 40%,transparent);background:color-mix(in srgb,var(--warn) 9%,transparent)}
.srx-empty{padding:26px 16px;text-align:center;color:var(--sub);font-size:13.5px;line-height:1.9}
.srx-pick{margin-bottom:14px;border:1px solid var(--rule);border-radius:12px;background:var(--card);overflow:hidden}
.srx-pick-h{display:flex;align-items:baseline;gap:10px;padding:9px 12px;font-size:13px;font-weight:600;background:var(--panel);border-bottom:1px solid var(--rule);flex-wrap:wrap}
.srx-pick-h .srx-note{font-weight:400}
.srx-pick-body{padding:6px 12px 10px}
.srx-pick-group{margin-top:8px}
.srx-pick-group:first-child{margin-top:2px}
.srx-pick-title{font-size:12px;color:var(--sub);letter-spacing:.06em;margin-bottom:4px}
.srx-checks{display:flex;flex-direction:column;gap:2px}
.srx-check{display:flex;align-items:center;gap:8px;padding:4px 6px;border-radius:8px;cursor:pointer;font-size:13px}
.srx-check:hover{background:var(--hover)}
.srx-check.on{background:var(--sel)}
.srx-check input{accent-color:var(--sea);width:15px;height:15px;margin:0;cursor:pointer}
.srx-check .srx-title{max-width:260px}
.srx-check .srx-mono{margin-left:auto;font-size:12px}
.srx-hist{margin-top:14px;border:1px solid var(--rule);border-radius:12px;background:var(--card);overflow:hidden}
.srx-hist h3{margin:0;padding:9px 12px;font-size:12.5px;letter-spacing:.08em;color:var(--sub);background:var(--panel);border-bottom:1px solid var(--rule);font-weight:600}
.srx-hist ul{list-style:none;margin:0;padding:6px 12px 10px;max-height:220px;overflow:auto}
.srx-hist li{display:flex;gap:10px;padding:4px 0;border-bottom:1px dashed var(--rule);font-size:12.5px;color:var(--sub);font-variant-numeric:tabular-nums}
.srx-hist li:last-child{border-bottom:0}
.srx-hist li b{color:var(--ink);font-weight:600}
.srx-hist li em{font-style:normal;color:var(--faint);margin-left:auto;white-space:nowrap}
.srx-help{margin-top:14px;display:grid;grid-template-columns:1fr 1fr;gap:14px;font-size:12.5px;color:var(--sub)}
.srx-help b{color:var(--ink);font-size:13px;display:block;margin-bottom:4px}
.srx-help ul{margin:0;padding-left:18px}
.srx-help li{margin:2px 0}
@media (max-width:900px){.srx-help{grid-template-columns:1fr}}
`

function fmtTime(ts) {
  if (!ts) return '从未'
  try {
    const d = new Date(ts)
    const p = (n) => String(n).padStart(2, '0')
    return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`
  } catch {
    return '—'
  }
}

function fmtShort(iso) {
  return iso ? String(iso).replace('T', ' ').slice(0, 16) : '—'
}

function actionLabel(x) {
  if (x.action === 'rotate') return '换新了'
  if (x.action === 'failed') return `失败：${x.error || x.why}`
  if (x.action === 'dry') return '演练（会换）'
  return `不换：${x.why}`
}

function kindLabel(kind) {
  if (kind === 'system') return '后台'
  if (kind === 'group') return '群'
  if (kind === 'private') return '私聊'
  return ''
}

function judgeText(t) {
  const j = t.judge || {}
  if (j.action === 'rotate') return '会换'
  const why = j.why || ''
  if (t.kind === 'system' || String(t.chatId || '').startsWith('system:')) {
    const mins = t.gate?.minutesSinceSeen
    if (why === 'not-quiet') {
      if (j.whyDetail === 'seen-recent') return mins === null || mins === undefined ? '刚跑过' : `刚跑过（${mins} 分钟前）`
      if (j.whyDetail === 'idle-recent') return '全局刚忙过'
      if (j.whyDetail === 'no-evidence') return '没有活动证据'
    }
    if (why === 'busy') return '全局忙'
    if (why === 'busy-unknown') return '拿不到忙信号'
  }
  return j.label || why || '—'
}

function summarize(r) {
  if (!r) return '没结果'
  if (r.message && !(r.results || []).length) return r.message
  const list = r.results || []
  if (!list.length) return '没有要检查的目标'
  return list.map((x) => `${x.chatId}：${actionLabel(x)}`).join('；')
}

function parseTargetLines(text) {
  const list = []
  for (const raw of String(text || '').split(/\r?\n/)) {
    const line = raw.trim()
    if (!line || line.startsWith('#')) continue
    if (!list.includes(line)) list.push(line)
  }
  return list
}

function toggleTargetText(prevText, chatId, checked) {
  const kept = []
  let found = false
  for (const raw of String(prevText || '').split(/\r?\n/)) {
    const line = raw.trim()
    if (!line) continue
    if (line.startsWith('#')) { kept.push(line); continue }
    if (line === chatId) {
      found = true
      if (checked) kept.push(line)
      continue
    }
    kept.push(line)
  }
  if (checked && !found) kept.push(chatId)
  return kept.join('\n')
}

return function Panel({ settings, draftSettings, setSettings, save, toast }) {
  const [st, setSt] = useState(null)
  const [busy, setBusy] = useState('')
  const [err, setErr] = useState('')

  async function load() {
    try {
      const r = await call('/state')
      if (!r || r.ok === false) throw new Error(r?.message || '读不到状态')
      setSt(r)
      setErr('')
    } catch (e) {
      setErr(String(e.message || e))
    }
  }

  async function doCall(path, body, label) {
    setBusy(label)
    try {
      const r = await call(path, body || {})
      toast(summarize(r))
      await load()
    } catch (e) {
      toast('失败：' + String(e.message || e))
    } finally {
      setBusy('')
    }
  }

  useEffect(() => {
    load()
    const t = setInterval(load, 30000)
    return () => clearInterval(t)
  }, [])

  const targets = st?.targets || []
  const history = st?.history || []
  const stats = st?.stats || {}
  const win = st?.window || {}
  const bili = st?.bili || {}
  const systemSessions = st?.systemSessions || []
  const masterOn = st?.masterOn !== false
  const chatOptions = st?.chatOptions || []
  const targetText = String(
    (draftSettings && typeof draftSettings.targets === 'string' ? draftSettings.targets : settings?.targets) || '',
  )
  const selectedTargets = parseTargetLines(targetText)
  const selectedSet = new Set(selectedTargets)

  function setTargets(text) {
    if (typeof setSettings === 'function') setSettings({ targets: text })
    else if (typeof save === 'function') save({ targets: text })
  }

  function toggleChat(chatId, checked) {
    setTargets(toggleTargetText(targetText, chatId, checked))
  }

  function renderPicker() {
    if (!chatOptions.length) return null
    const groups = [
      { kind: 'private', label: '私聊' },
      { kind: 'group', label: '群聊' },
      { kind: 'system', label: '后台会话' },
    ]
    return h(
      'div',
      { className: 'srx-pick' },
      h(
        'div',
        { className: 'srx-pick-h' },
        '要换新的聊天',
        h('span', { className: 'srx-note' }, `已选 ${selectedTargets.length} 个 · 勾完点底部的「保存设置」`),
      ),
      h(
        'div',
        { className: 'srx-pick-body' },
        groups.map((g) => {
          const items = chatOptions.filter((c) => c.kind === g.kind)
          if (!items.length) return null
          return h(
            'div',
            { className: 'srx-pick-group', key: g.kind },
            h('div', { className: 'srx-pick-title' }, `${g.label} · ${items.length}`),
            h(
              'div',
              { className: 'srx-checks' },
              items.map((c) =>
                h(
                  'label',
                  { key: c.chatId, className: 'srx-check' + (selectedSet.has(c.chatId) ? ' on' : ''), title: c.chatId },
                  h('input', {
                    type: 'checkbox',
                    checked: selectedSet.has(c.chatId),
                    onChange: (e) => toggleChat(c.chatId, e.target.checked),
                  }),
                  h('span', { className: 'srx-title' }, c.title || c.chatId),
                  h('span', { className: 'srx-mono' }, c.chatId),
                ),
              ),
            ),
          )
        }),
      ),
    )
  }

  async function toggleMaster() {
    const next = !masterOn
    setBusy('toggle')
    try {
      const r = await call('/toggle', { on: next })
      toast(r?.message || (next ? '总开关已打开' : '总开关已关，停手'))
      await load()
    } catch (e) {
      toast('失败：' + String(e.message || e))
    } finally {
      setBusy('')
    }
  }

  return h(
    'div',
    { className: 'srx-root' },
    h('style', { dangerouslySetInnerHTML: { __html: CSS } }),

    h(
      'div',
      { className: 'srx-top' },
      h('h1', null, '会话换新'),
      h('span', { className: 'srx-sub' }, '每天低峰窗口检查点名的聊天或后台会话'),
      h(
        'div',
        { className: 'srx-pills' },
        h('span', { className: 'srx-pill ' + (st?.enabled ? 'ok' : 'bad') }, '模块 ', h('b', null, st?.enabled ? '运行中' : '已停')),
        h(
          'button',
          {
            className: 'srx-btn mini' + (masterOn ? '' : ' primary'),
            disabled: !!busy,
            onClick: toggleMaster,
            title: masterOn ? '关了定时和手动都不换新，模块和面板还在' : '打开后恢复换新',
          },
          busy === 'toggle' ? '开关中……' : masterOn ? '停手' : '打开',
        ),
        h('span', { className: 'srx-pill ' + (st?.dryRun ? 'warn' : 'ok') }, '演练 ', h('b', null, st?.dryRun ? '开' : '关')),
        h(
          'span',
          { className: 'srx-pill ' + (bili.ok ? 'ok' : 'warn') },
          'bili ',
          h('b', null, bili.ok ? `${bili.sessions} 个会话` : '不通'),
        ),
        h('span', { className: 'srx-pill' }, '窗口 ', h('b', null, `${win.start || '03:00'}–${win.end || '05:00'}`)),
        h('span', { className: 'srx-pill' }, win.open ? '窗口内' : '下次 ', h('b', null, win.open ? '是' : fmtShort(win.nextStart))),
      ),
    ),

    h(
      'div',
      { className: 'srx-body' },
      err ? h('div', { className: 'srx-err' }, err) : null,
      st?.configError ? h('div', { className: 'srx-err' }, '配置有误，整份不执行：' + st.configError) : null,
      st?.debug ? h('div', { className: 'srx-err' }, '调试模式：定时任务不跑，/run 也会拒绝。') : null,
      !masterOn ? h('div', { className: 'srx-err' }, '已停手：定时、手动、演练都不换新。点顶栏「打开」恢复。') : null,

      h(
        'div',
        { className: 'srx-bar' },
        h('button', { className: 'srx-btn primary', disabled: !!busy, onClick: () => doCall('/run', {}, 'run') }, busy === 'run' ? '检查中……' : '全部检查一次'),
        h('button', { className: 'srx-btn', disabled: !!busy, onClick: () => doCall('/preview', {}, 'preview') }, busy === 'preview' ? '演练中……' : '演练一轮'),
        h('button', { className: 'srx-btn', disabled: !!busy, onClick: load }, '刷新'),
        h('span', { className: 'srx-note' }, `已换 ${stats.rotated || 0} · 跳过 ${stats.skipped || 0} · 失败 ${stats.failed || 0}`),
      ),

      renderPicker(),

      targets.length
        ? h(
            'div',
            { className: 'srx-wrap' },
            h(
              'table',
              { className: 'srx-table' },
              h(
                'thead',
                null,
                h(
                  'tr',
                  null,
                  h('th', null, '聊天'),
                  h('th', null, '当前会话'),
                  h('th', null, '已用'),
                  h('th', null, '上下文'),
                  h('th', null, '请求'),
                  h('th', null, '上次换新'),
                  h('th', null, '判定'),
                  h('th', null, ''),
                ),
              ),
              h(
                'tbody',
                null,
                targets.map((t) =>
                  h(
                    'tr',
                    { key: t.chatId },
                    h(
                      'td',
                      null,
                      kindLabel(t.kind) ? h('span', { className: 'srx-tag', style: { marginRight: 6 } }, kindLabel(t.kind)) : null,
                      h('span', { className: 'srx-title', title: t.chatId }, t.title || t.chatId),
                      h('div', { className: 'srx-mono' }, t.chatId),
                    ),
                    h('td', { className: 'srx-mono' }, t.shortId || '—'),
                    h('td', null, t.ageDays === null ? '—' : `${t.ageDays} 天`),
                    h('td', null, t.ctxTokens === null ? '—' : String(t.ctxTokens)),
                    h('td', null, t.requests === null ? '—' : String(t.requests)),
                    h('td', null, fmtTime(t.lastRotatedAt)),
                    h(
                      'td',
                      null,
                      h(
                        'span',
                        {
                          className:
                            'srx-tag ' +
                            (t.judge?.action === 'rotate' ? 'rotate' : t.judge?.action === 'dry' ? 'dry' : 'skip'),
                        },
                        t.judge?.action === 'rotate' ? '会换' : judgeText(t),
                      ),
                      t.gate?.running ? h('span', { className: 'srx-tag', style: { marginLeft: 6 } }, '回合中') : null,
                      t.kind === 'system' && t.gate?.hubBusy === true ? h('span', { className: 'srx-tag', style: { marginLeft: 6 } }, '全局忙') : null,
                      t.kind === 'system' && t.gate?.evidence ? h('span', { className: 'srx-tag', style: { marginLeft: 6 } }, `证据 ${t.gate.evidence}`) : null,
                      t.lastError ? h('div', { className: 'srx-mono', style: { color: 'var(--bad)' } }, t.lastError) : null,
                    ),
                    h(
                      'td',
                      null,
                      h(
                        'button',
                        {
                          className: 'srx-btn mini',
                          disabled: !!busy,
                          onClick: () => doCall('/run', { chatId: t.chatId, force: true }, t.chatId),
                        },
                        busy === t.chatId ? '换着……' : '立即换新',
                      ),
                    ),
                  ),
                ),
              ),
            ),
          )
        : h(
            'div',
            { className: 'srx-empty' },
            '还没勾选要换新的聊天，什么都不换。',
            h('br'),
            '在上面「要换新的聊天」里勾选私聊、群聊或后台会话；留空就是一直不换。',
          ),

      systemSessions.length
        ? h(
            'div',
            { className: 'srx-hist' },
            h('h3', null, '现有后台会话'),
            h(
              'div',
              { className: 'srx-wrap', style: { border: 0, borderRadius: 0 } },
              h(
                'table',
                { className: 'srx-table' },
                h(
                  'thead',
                  null,
                  h('tr', null, h('th', null, '后台会话'), h('th', null, '标题'), h('th', null, '当前会话'), h('th', null, '已用'), h('th', null, '上下文'), h('th', null, '点名')),
                ),
                h(
                  'tbody',
                  null,
                  systemSessions.map((s) =>
                    h(
                      'tr',
                      { key: s.chatId, style: s.targeted ? null : { opacity: 0.55 } },
                      h('td', { className: 'srx-mono' }, s.chatId),
                      h('td', null, s.title || '—'),
                      h('td', { className: 'srx-mono' }, s.shortId || '—'),
                      h('td', null, s.ageDays === null ? '—' : `${s.ageDays} 天`),
                      h('td', null, s.ctxTokens === null ? '—' : String(s.ctxTokens)),
                      h('td', null, s.targeted ? '已点名' : '未点名'),
                    ),
                  ),
                ),
              ),
            ),
          )
        : null,

      history.length
        ? h(
            'div',
            { className: 'srx-hist' },
            h('h3', null, '最近 20 条'),
            h(
              'ul',
              null,
              history.map((x, i) =>
                h(
                  'li',
                  { key: `${x.at}-${i}` },
                  h('b', null, fmtTime(x.at)),
                  h('span', null, x.chatId),
                  h('span', null, `${x.reason || ''}${x.dryRun ? '（演练）' : ''}`),
                  h('span', null, `旧 ${x.from || '—'}`),
                  h('em', null, x.by || ''),
                ),
              ),
            ),
          )
        : null,

      h(
        'div',
        { className: 'srx-help' },
        h(
          'div',
          null,
          h('b', null, '它怎么工作'),
          h(
            'ul',
            null,
            h('li', null, '每分钟看一次；只在窗口内、且该聊天安静够久才动手。'),
            h('li', null, '后台会话只在全局空闲、且它自己 5 分钟没发过请求时换（判忙只认 hub.busy，看它在 bili 的最后一次请求）；不认通配，要逐条写全名。'),
            h('li', null, '会话年龄、上下文 token、请求数三条任一到期就换（后两条来自 bili）。'),
            h('li', null, '换新 = 删这一个聊天的会话映射，下一条消息（后台会话是下次任务跑时）自动开新会话；不碰记忆、不发消息。'),
            h('li', null, '窗口开始后建的会话不换；刚换过的不连换。'),
          ),
        ),
        h(
          'div',
          null,
          h('b', null, '怎么回滚'),
          h(
            'ul',
            null,
            h('li', null, '换新前的整表快照在模块数据目录 backups/ 下，留最近 50 份。'),
            h('li', null, '回滚按单个聊天：把该聊天旧 entry 写回 sessions.json，别整份覆盖。'),
            h('li', null, '旧会话留在 DSH 侧栏归档里，翻看不用回滚。'),
            h('li', null, '「要换新的聊天」在面板里勾选，其它设置项在下面的自动表单里；改完点底部的「保存设置」，不用重载模块。'),
          ),
        ),
      ),
    ),
  )
}
