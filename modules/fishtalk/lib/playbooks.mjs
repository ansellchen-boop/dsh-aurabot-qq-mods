// 打法（playbooks.json）的面板读写层：
// 存和读都走 vendor 的 deep（save / readPlaybooks），下限、备份、basedOn、长文提醒
// 全用它那一份口径，不再自己重写（2026-12-09 双轴评审整改：两套同写一个文件的口径已漂移）。
// 本地只留：key 归一（'' = '全部'，vendor 的字面量）、给面板的列表视图、删除。
// 删除和备份 vendor 没有，照它「覆盖前备份到 playbooks.bak.json」的口径自己补。
// vendor 没导出 humanItems，basedOn 由 deep.save 在 vendor 内部按它的真人判定现算。

import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { dataPath, ft } from './lib.mjs'

export const ALL_KEY = '全部'
export const MIN_CHARS = 30
export const LONG_FROM = 1000

/** key 归一：空 / '全部' 都归 ALL_KEY；别的原样保留。 */
export function normalizeKey(key) {
  const k = String(key ?? '').trim()
  return k === '' || k === ALL_KEY ? ALL_KEY : k
}

/** 列出所有打法条目（给面板的只读视图）。 */
export function listPlaybooks() {
  const all = ft().deep.readPlaybooks()
  return Object.keys(all).map((key) => ({
    key,
    made: all[key]?.made || '',
    basedOn: all[key]?.basedOn ?? null,
    chars: [...String(all[key]?.text || '')].length,
  }))
}

/** 取一条打法：按归一后的 key 取，没有就回 null（不再回退原样 key，评审 #5）。 */
export function getPlaybook(key) {
  const all = ft().deep.readPlaybooks()
  const wanted = normalizeKey(key)
  const hit = all[wanted]
  if (!hit) return null
  return { key: wanted, text: hit.text || '', made: hit.made || '', basedOn: hit.basedOn ?? null }
}

/**
 * 存一条打法：直接调 vendor 的 deep.save(text, {scene})，口径全是它那一份。
 * key 归一后：'全部' 传 null（vendor 写 ALL），场合名原样传。
 * 返回 vendor 原样 {ok, key, overwrote, long, msg?}。
 */
export function savePlaybook(key, text) {
  const k = normalizeKey(key)
  return ft().deep.save(String(text || ''), { scene: k === ALL_KEY ? null : k })
}

/** 覆盖/删除前把旧的那条留一份在 playbooks.bak.json（vendor 同口径；vendor 没有删除，这里补）。 */
function backup(books, key) {
  if (!books[key]) return
  writeFileSync(dataPath('playbooks.bak.json'), JSON.stringify({ [key]: books[key] }, null, 2))
}

/** 删一条打法（面板用）。key 不存在时返回 ok:false。删到空表写回 {}（不留悬空文件）。 */
export function deletePlaybook(key) {
  const k = normalizeKey(key)
  const all = ft().deep.readPlaybooks()
  if (!all[k]) return { ok: false, msg: '没有这条打法。' }
  backup(all, k)
  delete all[k]
  if (Object.keys(all).length) writeFileSync(dataPath('playbooks.json'), JSON.stringify(all, null, 2))
  else if (existsSync(dataPath('playbooks.json'))) writeFileSync(dataPath('playbooks.json'), '{}\n')
  return { ok: true, key: k }
}
