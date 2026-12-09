// reply 钩子的假宿主烟测：不碰 QQ、不碰真宿主，只验四件事
//   warn 不改文本、scrub 删可删片段、block 命中返回 null、放行的话进 said.jsonl 底本。
// 三档共用 FISHTALK_HOME（ft() 是延迟加载的单例，换目录不生效），所以每档用各自的句子，
// 免得上一档写进底本的句子被下一档判成「跟你以前说过的话太像」。
// 跑法：node --test modules/fishtalk/test/smoke-reply.test.mjs
import { after, test } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const dir = mkdtempSync(join(tmpdir(), 'fishtalk-smoke-'))
process.env.FISHTALK_HOME = dir

const mod = await import('../index.mjs')

after(() => rmSync(dir, { recursive: true, force: true }))

// 假宿主：只实现 index.mjs setup 真正会碰的那几个口，别的一律空函数。
function boot(mode) {
  const handlers = {}
  const noop = () => {}
  const api = {
    settings: () => ({ guardMode: mode, inject: false, learnEnabled: false }),
    log: { info: noop, warn: noop, error: noop },
    on: (ev, fn) => { (handlers[ev] ||= []).push(fn) },
    onDispose: noop,
    tool: noop,
    rule: noop,
    command: noop,
    route: noop,
    config: () => ({}),
    context: noop,
    every: () => noop,
    core: { http: {} },
  }
  mod.default.setup(api)
  const reply = (handlers.reply || []).at(-1)
  if (!reply) throw new Error('reply 钩子没挂上')
  return (text) => reply(text, { chatId: 'smoke' })
}

const CASES = {
  warn: ['天气转凉了（尾鳍抖了抖），晚上记得加衣服', '我是真的没辙了', '说到根上，还是钱不够'],
  scrub: ['明天要早起（呆毛竖起来），今天早点睡', '希望以上能对你有帮助！', '这条我认，是我没看仔细'],
  block: ['外面下雨了（尾巴甩了一下），出门带伞', '总而言之，值得一提的是。', '收到主人，马上办'],
}

function saidLines() {
  const f = join(dir, 'said.jsonl')
  if (!existsSync(f)) return []
  return readFileSync(f, 'utf-8').trim().split('\n').filter(Boolean)
}

test('warn：不改文本、不拦，命中只记账', async () => {
  const reply = boot('warn')
  for (const s of CASES.warn) assert.equal(await reply(s), undefined, s)
})

test('scrub：删掉动作括号，删空的退回原文', async () => {
  const reply = boot('scrub')
  assert.equal(await reply(CASES.scrub[0]), '明天要早起，今天早点睡')
  assert.equal(await reply(CASES.scrub[1]), undefined) // 删空回退原文
  assert.equal(await reply(CASES.scrub[2]), undefined) // 「这条我认」只记账，不删
})

test('block：命中整条不发，放行的话照发并进底本', async () => {
  const reply = boot('block')
  const before = saidLines().length
  assert.equal(await reply(CASES.block[0]), '外面下雨了，出门带伞')
  assert.equal(await reply(CASES.block[1]), null)
  assert.equal(await reply(CASES.block[2]), null)
  // keep 恒为 true：block 档下没被拦的这句要进 said.jsonl（旧写法 keep: mode!=='block' 会漏记）
  const after = saidLines()
  assert.ok(after.length > before, `said.jsonl 没长：${after.length} ≤ ${before}`)
  assert.ok(after.some((l) => l.includes('外面下雨了')), '放行的话没进底本')
})

test('off：不改文本、不写拦截记录，但自查照跑', async () => {
  const reply = boot('off')
  for (const s of ['关档也照跑自查（尾巴晃了晃），只是不记账', '我是真的有点困了', '说到根上，还是想睡']) {
    assert.equal(await reply(s), undefined, s)
  }
})
