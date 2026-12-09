// 发前拦截的纯函数单测：删片段、收残局、删空回退、只记账的那几条、记账文件。
// 跑法：node --test modules/fishtalk/test/
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { MODES, appendHit, normalizeMode, readHits, riskyHits, scrub, tidy } from '../lib/guard.mjs'

test('normalizeMode：认得三个模式，其余都归 warn', () => {
  assert.deepEqual(MODES, ['off', 'warn', 'scrub', 'block'])
  assert.equal(normalizeMode('scrub'), 'scrub')
  assert.equal(normalizeMode('BLOCK'), 'block')
  assert.equal(normalizeMode(''), 'warn')
  assert.equal(normalizeMode('随便'), 'warn')
  assert.equal(normalizeMode(undefined), 'warn')
})

test('scrub：动作括号整块删掉，句子还通', () => {
  const r = scrub('今天学了新东西（尾巴摇成螺旋桨），明天继续')
  assert.equal(r.changed, true)
  assert.equal(r.emptied, false)
  assert.equal(r.text, '今天学了新东西，明天继续')
  assert.equal(r.hits[0].id, 'action')
})

test('scrub：句首总结垫话删掉', () => {
  assert.equal(scrub('总的来说，今天还不错').text, '今天还不错')
  assert.equal(scrub('总而言之这件事情先放一放').text, '这件事情先放一放')
})

test('scrub：客服收尾整句删掉，删空判 emptied', () => {
  const r = scrub('希望这些对你有帮助！')
  assert.equal(r.emptied, true)
  assert.equal(r.text, '')
  assert.equal(r.hits[0].id, 'help')
})

test('scrub：「作为一个 AI」只吞头衔，不拖后面的建议', () => {
  assert.equal(scrub('作为一个AI模型我建议你先看看文档再动手').text, '我建议你先看看文档再动手')
  assert.equal(scrub('作为一个 AI 助手，我先看日志').text, '我先看日志')
})

test('scrub：干净的句子不动', () => {
  const s = '今天好累，先睡了'
  const r = scrub(s)
  assert.equal(r.changed, false)
  assert.equal(r.text, s)
  assert.deepEqual(r.hits, [])
})

test('scrub：只剩标点也算删空', () => {
  const r = scrub('（尾巴摇摇）。')
  assert.equal(r.changed, true)
  assert.equal(r.emptied, true)
})

test('riskyHits：命中只记账，不动文本', () => {
  const s = '这句我记下了'
  const hits = riskyHits(s)
  assert.equal(hits.some((x) => x.id === 'noted'), true)
  assert.equal(scrub(s).changed, false)
})

test('riskyHits：不是 A 而是 B 命中，但不删', () => {
  const s = '不是不想去，而是去不了'
  assert.equal(riskyHits(s).some((x) => x.id === 'notbut'), true)
  assert.equal(scrub(s).text, s)
})

test('riskyHits：上游硬原句「本鱼记下了」也进只记账表，不删', () => {
  const s = '本鱼记下了，回头再说'
  assert.equal(riskyHits(s).some((x) => x.id === 'self-record'), true)
  assert.equal(scrub(s).text, s)
})

test('scrub：短评腔的点评垫话删掉，后面正话留着', () => {
  assert.equal(scrub('说得在理 不冷谁点炉子，能省那点柴炭才是真过冬').text, '不冷谁点炉子，能省那点柴炭才是真过冬')
  assert.equal(scrub('一句话戳中要害 电加热天生比烧火贵').text, '电加热天生比烧火贵')
  assert.equal(scrub('这才是真疼的地方 冻不死 但电费会咬人').text, '冻不死 但电费会咬人')
})

test('scrub：「别急」删掉；整条只剩它时判 emptied', () => {
  assert.equal(scrub('好了就发 别急').text, '好了就发')
  assert.equal(scrub('你别急').emptied, true)
})

test('riskyHits：短评腔进阶规则都进只记账，不动文本', () => {
  const cases = [
    ['「冻不死」这三个字就很精确', 'exact'],
    ['听着挺解气的', 'evaluate'],
    ['这话听着像夸又像骂', 'praise-flip'],
    ['那才是真本事', 'skill'],
    ['答案估计是 冷 但忍', 'guess'],
    ['冬天最贵的其实是那点热量', 'costliest'],
    ['区别只在南方连忍的资格都得自己买', 'onlydiff'],
    ['那几天是真熬', 'hardship'],
    ['一个想有 一个有了还嫌', 'parallel'],
    ['心情好就多说两句 心情不好就少说两句', 'parallel2'],
    ['记得别盖东西在上面', 'remember'],
    ['能省那点柴炭才是真过冬', 'winter'],
    ['战壕取暖器听着硬核', 'evaluate'],
    ['比整屋暖风机省一大截', 'saving'],
  ]
  for (const [s, id] of cases) {
    assert.equal(riskyHits(s).some((x) => x.id === id), true, `应命中 ${id}：${s}`)
    assert.equal(scrub(s).changed, false, `不应改文本：${s}`)
  }
})

test('scrub：可删规则不吃掉半句话（别急着 / 被你一句话 / 真重要）', () => {
  assert.equal(scrub('先别急着下结论').text, '先别急着下结论')
  assert.equal(scrub('别急着走，先把饭吃了').text, '别急着走，先把饭吃了')
  assert.equal(scrub('被你这一句话戳中要害').changed, false)
  assert.equal(scrub('这才是真重要的地方，别漏了').text, '这才是真重要的地方，别漏了')
})

test('scrub：多行消息第二行开头的点评垫话也删', () => {
  assert.equal(scrub('今天好冷\n说得在理 不加了').text, '今天好冷\n不加了')
})

test('riskyHits：收紧后不再误伤日常话', () => {
  assert.equal(riskyHits('能省不少钱呢').some((x) => x.id === 'saving'), false)
  assert.equal(riskyHits('答案大概是吧').some((x) => x.id === 'guess'), false)
  assert.equal(riskyHits('一个在南京 一个在成都').some((x) => x.id === 'parallel'), false)
})

test('tidy：行首逗号、连续标点、多余空格都收掉', () => {
  assert.equal(tidy('，但我不去'), '但我不去')
  assert.equal(tidy('好，，，我懂了'), '好，我懂了')
  assert.equal(tidy('前面  空格'), '前面 空格')
  assert.equal(tidy('一行，\n二行'), '一行\n二行')
})

test('hits.jsonl：写进去能读回来，最新的在前', () => {
  const dir = mkdtempSync(join(tmpdir(), 'fishtalk-guard-'))
  const old = process.env.FISHTALK_HOME
  process.env.FISHTALK_HOME = dir
  try {
    appendHit(null, { day: '2026-12-06', mode: 'warn', hits: [{ id: 'action' }], problems: [], blocked: false })
    appendHit(null, { day: '2026-12-06', mode: 'block', hits: [], problems: ['x'], blocked: true })
    const rows = readHits(10)
    assert.equal(rows.length, 2)
    assert.equal(rows[0].blocked, true)
    assert.equal(rows[1].mode, 'warn')
  } finally {
    if (old === undefined) delete process.env.FISHTALK_HOME
    else process.env.FISHTALK_HOME = old
    rmSync(dir, { recursive: true, force: true })
  }
})
