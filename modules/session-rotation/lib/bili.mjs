// 会话换新 · bili 上下文账本（只读）
// GET <biliUrl>/__bili/sessions → 按精确 sessionId 建索引。
// 三个口径：只认 id === 精确值；live 不能当「在用」；
// 每次 tick 最多拉一次、缓存 60 秒、超时 4 秒，失败就当 ctx=null，年龄线照常工作。

const TTL_MS = 60_000
const TIMEOUT_MS = 4_000

/** 从 bili 的返回里建 Map<id, {contextTokens, requests, live, lastSeenAt}>；子回合 |sub: 条目自然也在，查不到父 id 就行。 */
export function indexSessions(payload) {
  const map = new Map()
  let list = []
  if (Array.isArray(payload?.sessions)) list = payload.sessions
  else if (Array.isArray(payload)) list = payload
  else if (payload?.sessions && typeof payload.sessions === 'object') list = Object.values(payload.sessions)
  for (const row of list) {
    if (!row || typeof row !== 'object') continue
    const id = typeof row.id === 'string' ? row.id : ''
    if (!id) continue
    const ctx = Number(row.contextTokens)
    const req = Number(row.requests)
    const seen = Date.parse(row.lastSeen)
    map.set(id, {
      contextTokens: Number.isFinite(ctx) ? ctx : null,
      requests: Number.isFinite(req) ? req : null,
      live: row.live === true,
      lastSeenAt: Number.isFinite(seen) ? seen : null,
    })
  }
  return map
}

/**
 * 做一个带 60 秒缓存的 bili 客户端。url 变了就重新拉。
 * @param {() => string} urlFn 每次读当时设置
 */
export function createBili(urlFn, { fetchImpl = globalThis.fetch, ttlMs = TTL_MS, timeoutMs = TIMEOUT_MS, now = Date.now } = {}) {
  let cache = { url: '', at: 0, ok: false, error: '', count: 0, index: new Map() }

  async function load(force = false) {
    const url = String(urlFn?.() ?? '').trim()
    if (!url) return { ...cache, url: '', ok: false, error: '没配 biliUrl', count: 0, index: new Map() }
    const at = now()
    if (!force && cache.url === url && at - cache.at < ttlMs) return cache
    if (typeof fetchImpl !== 'function') {
      cache = { url, at, ok: false, error: '当前 Node 没有 fetch', count: 0, index: new Map() }
      return cache
    }
    const endpoint = `${url.replace(/\/+$/, '')}/__bili/sessions`
    const controller = typeof AbortController === 'function' ? new AbortController() : null
    const timer = controller ? setTimeout(() => controller.abort(), timeoutMs) : null
    try {
      const res = await fetchImpl(endpoint, controller ? { signal: controller.signal } : undefined)
      if (!res || !res.ok) throw new Error(`HTTP ${res?.status ?? '?'}`)
      const payload = await res.json()
      const index = indexSessions(payload)
      cache = { url, at, ok: true, error: '', count: index.size, index }
    } catch (error) {
      const msg = error?.name === 'AbortError' ? `超时 ${timeoutMs}ms` : error?.message || String(error)
      cache = { url, at, ok: false, error: msg, count: 0, index: new Map() }
    } finally {
      if (timer) clearTimeout(timer)
    }
    return cache
  }

  return { load, peek: () => cache }
}
