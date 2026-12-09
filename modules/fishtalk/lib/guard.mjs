// 发前拦截（2026-12-06）：把「删掉不吃句意」的鱼八股片段从正文里删掉。
// 结构照上游 fishguard（scrub / warn / block 三档、收残局、hits.jsonl 记账），
// 规则不另起一套：判定仍归 fishtalk 的 blacklist + fishrules，这里只收可删的那一小撮。
// 删空、删到只剩标点就退回原文（emptied），宁可不改也不发空消息。

import { appendFileSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { dataPath } from './lib.mjs'

export const MODES = ['off', 'warn', 'scrub', 'block']
export const MODE_LABELS = {
  off: '关（只跑文风自查）',
  warn: '只记账（默认，先看命中率）',
  scrub: '删掉可删片段',
  block: '命中就整条不发',
}

export function normalizeMode(v) {
  const s = String(v || '').toLowerCase()
  return MODES.includes(s) ? s : 'warn'
}

// 可安全删：整块括号、句首垫话、整句客服收尾。
// 「不是 A，而是 B」「说到根上」这类删了会破句，只记账不动刀。
const SCRUB_RULES = [
  {
    id: 'action',
    label: '动作括号',
    re: /[（(][^）)]{0,14}(尾巴|尾鳍|鳍耳|呆毛|爪子|蹭蹭|蹭了蹭|摇摇|晃了晃|啪嗒|眨眼|歪头|叉腰|鼓起来|抿嘴)[^）)]{0,12}[）)]/g,
  },
  { id: 'summary', label: '总结垫话', re: /(总的来说|总而言之|综上所述|综上所说|值得一提的是|让我们一起)[，,、：:]?/g },
  { id: 'help', label: '客服收尾', re: /希望(这|以上)(些)?(对你|能)(有)?(所)?帮助[。！!]?/g },
  // 只吞「作为一个 AI」「作为一个 AI 助手」这类头衔，不拖后面的「我建议…」——
  // 贪婪到 12 字会把整句吃掉一半，删完剩一句残话照发。
  { id: 'asai', label: '「作为一个 AI」', re: /作为一(个|名)\s*(AI|人工智能)\s*(?:模型|助手|语言模型|程序)?[，,]?/gi },
  // 2026-12-07 老板挑的「短评腔」：句首点评垫一句再进正话。删掉后正话还立得住。
  // ^ 配 m：多行消息第二行开头的垫话也要删；只留「说得在理」这类她的腔，
  // 「说得对」「有道理」是真人高频话，删了丢认同，不收。
  { id: 'praise', label: '点评垫话', re: /^(你|您)?(说得在理|这话在理)[，,、\s]+/gm },
  // 四条的左/右边界都是评审补的：句中「被你这一句话戳中要害」、句尾「别急着走」删了会留残句，
  // 只在句首/标点后、且后面不接汉字时才动刀。
  { id: 'poke', label: '「一句话戳中要害」', re: /(?:^|(?<=[，,。！？!?；;\s]))一句话(就)?(戳中|戳到|说中|点中)(要害|痛点)/gm },
  { id: 'realpain', label: '「这才是真疼的地方」', re: /(?:^|(?<=[，,。！？!?；;\s]))这才是真(疼|关键|要命)的地方[，,]?/gm },
  { id: 'donotrush', label: '「别急」', re: /(?:^|(?<=[，,。！？!?；;\s]))(你|您)?别急(?![\u4e00-\u9fa5])[。！？!?，,]?/gm },
]

// 只记账（warn）—— 删掉会留下半句话，等观察期数据再决定动不动。
const RISKY_RULES = [
  { id: 'ren', label: '「这条我认」', re: /这条我认/g },
  { id: 'noted', label: '「我记下了」', re: /我(先)?记下了/g },
  { id: 'favorite', label: '「这是本鱼最喜欢的」', re: /这是本鱼最喜欢的(一句话)?/g },
  { id: 'self-record', label: '「本鱼记下了」', re: /本鱼记下了/g },
  { id: 'owner', label: '「收到主人」', re: /收到主人/g },
  { id: 'notbut', label: '「不是 A，而是 B」', re: /不是[^，。！？\n]{1,14}[，,]\s*(而)?是/g },
  { id: 'root', label: '「说到根上」', re: /说到(了)?根上/g },
  { id: 'itself', label: '「这本身就是」', re: /这本身就是/g },
  // 2026-12-07 老板挑的「短评腔」：点评、金句、对仗、科普解释、助理叮嘱。
  // 这些删了会破句或丢信息，只记账，不动文本。
  { id: 'exact', label: '「这几个字就很精确」', re: /(这|那)([一两三几])?个字就很(精确|准|到位|形象)/g },
  // 评审指出 relief 与 hardcore 同形，并成一条，补上「看着」「蛮/怪」。
  { id: 'evaluate', label: '「听着挺解气的」', re: /(听着|看着)(挺|蛮|怪)?(硬核|高级|离谱|解气|舒服|带劲|有意思)/g },
  { id: 'praise-flip', label: '「听着像夸又像骂」', re: /听着像(夸|骂|损)又像(夸|骂|损)/g },
  { id: 'skill', label: '「那才是真本事」', re: /那才是(真正|真|正经)?本事/g },
  { id: 'guess', label: '「答案估计是」', re: /答案(估计|大概|多半|八成)是(?!吧)/g },
  { id: 'costliest', label: '「最贵的其实是」', re: /最(贵|要命|要紧)的其实(是)?/g },
  { id: 'onlydiff', label: '「区别只在」', re: /区别只在/g },
  { id: 'hardship', label: '「那几天是真熬」', re: /(那|这)(几|些)天是真(熬|难受|冷|苦)/g },
  // 排除「一个在南京 一个在成都」这种罗列，只收「一个想有 一个有了还嫌」的动作对仗。
  { id: 'parallel', label: '「一个…一个…」对仗', re: /一个[^，。！？\n]{1,12}[，,\s]+一个(?!在|是)[^，。！？\n]{1,12}/g },
  { id: 'parallel2', label: '「X好就…X不好就…」对仗', re: /[^，。！？\n]{0,4}好就[^。！？\n]{1,10}[，,\s]+[^，。！？\n]{0,4}不好就/g },
  { id: 'remember', label: '「记得别…」', re: /记得别[^。！？\n]{1,15}/g },
  { id: 'winter', label: '「才是真过冬」', re: /才是真(正经)?过冬/g },
  // 「省不少」是日常话，去掉了；只留「省一大截」这类她的腔。
  { id: 'saving', label: '「省一大截」', re: /省(下)?(一大截|一截)/g },
]

function clip(s, n = 22) {
  const t = String(s || '').replace(/\s+/g, ' ').trim()
  return [...t].length > n ? [...t].slice(0, n).join('') + '…' : t
}

function scan(text, rules, remove) {
  let out = String(text || '')
  const hits = []
  for (const rule of rules) {
    const re = new RegExp(rule.re.source, rule.re.flags.includes('g') ? rule.re.flags : rule.re.flags + 'g')
    const matches = out.match(re)
    if (!matches) continue
    hits.push({ id: rule.id, label: rule.label, sample: clip(matches[0]), count: matches.length })
    if (remove) out = out.replace(re, '')
  }
  return { out, hits }
}

// 收残局：删完留下多余空格、连着的标点、行首/行尾孤零零的逗号，都收拾掉。
export function tidy(s) {
  let t = String(s || '')
  t = t.replace(/[ \t]{2,}/g, ' ')
  t = t.replace(/([，,。！!？?；;、：:])\1+/g, '$1')
  t = t.replace(/([，,、；;：:])[ \t]*([。！!？?])/g, '$2')
  t = t.replace(/^[ \t]*[，,、；;：:]+[ \t]*/gm, '')
  t = t.replace(/[ \t]*[，,、；;：:]+[ \t]*$/gm, '')
  t = t.replace(/^[ \t]+|[ \t]+$/gm, '')
  t = t.replace(/\n{3,}/g, '\n\n')
  return t.trim()
}

/** 把可删片段删掉，返回新文本和命中清单。emptied=删完没剩字，上层应退回原文。 */
export function scrub(text) {
  const { out, hits } = scan(text, SCRUB_RULES, true)
  const changed = out !== String(text || '')
  const text2 = changed ? tidy(out) : String(text || '')
  const emptied = !/[\u4e00-\u9fa5A-Za-z0-9]/.test(text2)
  return { text: text2, hits, changed, emptied }
}

/** 只记账的命中（删了会破句的那几条）。 */
export function riskyHits(text) {
  return scan(text, RISKY_RULES, false).hits
}

// ---------- hits.jsonl ----------

const HIT_CAP = 2000
const HIT_BYTES = 1_500_000

export function appendHit(api, row) {
  const file = dataPath('hits.jsonl')
  try {
    appendFileSync(file, JSON.stringify(row) + '\n')
    // 每行最多几百字节；到 1.5 MB 再裁到 2000 条，不用每次回复都读全量。
    if (statSync(file).size > HIT_BYTES) {
      const lines = readFileSync(file, 'utf8').split('\n').filter(Boolean)
      if (lines.length > HIT_CAP) writeFileSync(file, lines.slice(-HIT_CAP).join('\n') + '\n')
    }
  } catch (error) {
    api?.log?.warn?.(`拦截记账写不进去（不影响发送）：${error?.message || error}`)
  }
}

export function readHits(n = 50) {
  try {
    const lines = readFileSync(dataPath('hits.jsonl'), 'utf8').split('\n').filter(Boolean)
    return lines
      .slice(-n)
      .reverse()
      .map((l) => {
        try {
          return JSON.parse(l)
        } catch {
          return null
        }
      })
      .filter(Boolean)
  } catch {
    return []
  }
}
