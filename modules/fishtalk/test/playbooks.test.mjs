// 打法的接口单测：存/读/列/删走 vendor deep.save + 本地薄封装。
// 基于 vendor 口径：30 字下限按 UTF-16 length、存时 basedOn 由 vendor 按真人条数现算、
// 覆盖前备份、超长提醒剥引号后数。跑法：node --test modules/fishtalk/test/playbooks.test.mjs
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const dir = mkdtempSync(join(tmpdir(), 'fishtalk-playbooks-'))
process.env.FISHTALK_HOME = dir

const { ALL_KEY, deletePlaybook, getPlaybook, listPlaybooks, normalizeKey, savePlaybook } = await import('../lib/playbooks.mjs')
const { ft } = await import('../lib/lib.mjs')

const longEnough = '接话先顺着视频往前推一格，再把话题落回我自己身上。别急着下结论，先说我第一眼看到啥。'

test('normalizeKey：空和「全部」都归 ALL_KEY', () => {
  assert.equal(normalizeKey(''), ALL_KEY)
  assert.equal(normalizeKey('全部'), ALL_KEY)
  assert.equal(normalizeKey('  '), ALL_KEY)
  assert.equal(normalizeKey('技术群'), '技术群')
})

test('读写往返：存一条、列得出来、取得到，basedOn 由 vendor 现算（空语料为 0）', () => {
  const r = savePlaybook('', longEnough)
  assert.equal(r.ok, true)
  assert.equal(r.key, ALL_KEY)
  assert.equal(r.overwrote, false)
  assert.equal(r.long, false)
  const got = getPlaybook('')
  assert.equal(got.key, ALL_KEY)
  assert.equal(got.text, longEnough)
  assert.equal(got.basedOn, 0)
  assert.ok(got.made)
  assert.equal(listPlaybooks().length, 1)
  assert.equal(listPlaybooks()[0].chars, [...longEnough].length)
})

test('太短的拒存（vendor 口径：length &lt; 30）', () => {
  const r = savePlaybook('技术群', '就这点吧')
  assert.equal(r.ok, false)
  assert.match(r.msg, /太短/)
})

test('覆盖：overwrote=true，旧版进了 bak 文件', () => {
  const first = savePlaybook('技术群', longEnough + '第一版。')
  assert.equal(first.ok, true)
  const second = savePlaybook('技术群', longEnough + '第二版，改过了。')
  assert.equal(second.ok, true)
  assert.equal(second.overwrote, true)
  const bak = JSON.parse(readFileSync(join(dir, 'playbooks.bak.json'), 'utf8'))
  assert.ok(bak['技术群'].text.includes('第一版'))
})

test('超长提醒：剥了引号还超 1000 字 long=true（样本真带引号）', () => {
  // 引号里 500 字会被剥掉，剩下 600 字正文 → 不提醒；这条单独验剥引号那步
  const quoted = '「' + '啊'.repeat(500) + '」' + '好'.repeat(600)
  const r1 = savePlaybook('长文场合', quoted)
  assert.equal(r1.ok, true)
  assert.equal(r1.long, false)
  const r2 = savePlaybook('长文场合', '啊'.repeat(1100))
  assert.equal(r2.ok, true)
  assert.equal(r2.long, true)
})

test('删除：删掉一条、删不存在的回 ok:false', () => {
  assert.equal(deletePlaybook('技术群').ok, true)
  assert.equal(getPlaybook('技术群'), null)
  assert.equal(deletePlaybook('技术群').ok, false)
})

test('删到只剩一条再删：文件写回 {}（补删空分支）', () => {
  // 当前还剩「全部」和「长文场合」两条；删掉长文场合后剩一条，再删全部 → 空表
  assert.equal(deletePlaybook('长文场合').ok, true)
  assert.equal(deletePlaybook('').ok, true)
  assert.deepEqual(ft().deep.readPlaybooks(), {})
  assert.equal(readFileSync(join(dir, 'playbooks.json'), 'utf8').trim(), '{}')
})

test('文件不存在时读回空表', () => {
  const d2 = mkdtempSync(join(tmpdir(), 'fishtalk-playbooks-empty-'))
  const prev = process.env.FISHTALK_HOME
  process.env.FISHTALK_HOME = d2
  try {
    assert.deepEqual(ft().deep.readPlaybooks(), {})
    assert.equal(getPlaybook(''), null)
    assert.deepEqual(listPlaybooks(), [])
  } finally {
    process.env.FISHTALK_HOME = prev
    rmSync(d2, { recursive: true, force: true })
  }
})
