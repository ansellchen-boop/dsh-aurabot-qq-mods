# 会话换新

每天低峰窗口检查**配置里点名**的聊天：会话太老或上下文太大，就把它换成一个新会话。换新只删 `sessions.json` 里那一个聊天的映射，下一条消息来时 Aurabot 自己建新会话；**不碰长期记忆、不发消息**。

触发维度、判定顺序、回滚都写在这页里。

## 它做什么

- 每分钟一跳，只在每天的窗口里（默认 03:00–05:00）判定；手动接口不受窗口限制。
- 三条到期条件 **OR**：会话年龄 ≥ `maxAgeDays`（默认 3 天）、上下文 ≥ `maxContextTokens`（默认 20 万，来自 bili）、请求数 ≥ `maxRequests`（默认关）。0 = 关掉该维度。
- 换新前先看三道闸：回合中不换（`hub.turnRunning`）、该聊天安静不够 `quietMinutes` 不换、调试模式不换。
- 只换 `targets` 逐行点名的 `private:QQ号` / `group:群号`；留空 = 什么都不换；`system:*`、通配、裸数字一律判配置有误，整份不执行。
- 换新前把整表会话快照写到 `backups/`，留最近 50 份；状态记账写 `state.json`（tmp + rename）。
- 主规则「窗口开始之后建的会话不换」只依赖 Hub 的 `entry.createdAt`，不依赖模块自己的记录 —— 重启、手动 `/reset`、别人换过、状态文件丢了都挡得住重复换。

## 设置（面板「模块 → 会话换新 → 设置」）

| key | 默认 | 说明 |
|---|---|---|
| `targets` | 空 | 每行一个 `private:QQ号` / `group:群号`；`#` 开头是注释 |
| `maxAgeDays` | `3` | 0 = 不按年龄 |
| `maxContextTokens` | `200000` | 0 = 不按体积 |
| `maxRequests` | `0` | 0 = 不按请求数 |
| `windowStart` / `windowEnd` | `03:00` / `05:00` | `HH:mm`，可跨午夜；含起点不含终点 |
| `quietMinutes` | `10` | 最后一次收/发消息距今多久才换 |
| `urgentOutsideWindow` | `false` | 窗口外也换，但只看体积到线 |
| `biliUrl` | `http://127.0.0.1:18787` | 留空 = 不用体积/请求数维度 |
| `dryRun` | `false` | 只演练不真换 |

模块总开关用面板「已安装」那一行的开关（`config.modules["session-rotation"].enabled`），不另设。

## 数据放在哪

模块数据目录 = `api.dataDir()`（插件数据目录下的 `modules-data/session-rotation/`）：

| 文件 | 内容 |
|---|---|
| `state.json` | 上次检查/换新时间、统计、每个聊天的记账、最近 200 条 history、最后活动时间 |
| `backups/sessions.<人格id>.<YYYYMMDD-HHMMSS>[-n].json` | 每次真换前的整表快照，留最近 50 份 |
| 插件日志 `logs/aurabot-YYYY-MM-DD.log` | `[session-rotation] 换新 / 跳过 / 演练 / 换新失败` + JSON |

**模块文件夹里不写任何东西** —— 那里任何文件一变就整模块热加载。

## 面板 / 命令 / 接口

- 面板：状态表（每个目标的会话、已用天数、上下文、请求数、上次换新、当前判定）+「全部检查一次」「演练一轮」+ 每行「立即换新」+ 最近 20 条。
- 命令：`/换新 [chatId]`（不带参数 = 当前聊天）、`/换新状态`。模拟链路里只回计划不真换。
- 接口（`/aurabot/api/ext/session-rotation`）：
  - `GET /state` 全量状态（只读）
  - `POST /run { chatId?, force? }` 立即判定；手动路径不看窗口，但忙 / 安静 / 调试 / 演练 / fresh 都跳不过
  - `POST /preview` `/run` 的演练版，永不动映射

写接口都过同源 + Host 闸；调试模式下 `/run` 拒绝。

## 回滚

换新前的那条完整 entry 同时存在 `state.json` 的 `chats[chatId].fromEntry` 里，单聊回滚不用翻备份；整表快照在 `backups/` 里兜底。

**回滚单位是单个聊天的 entry，不是整份覆盖**（整份盖回去会把别的聊天退回旧会话、还可能复活已归档的会话）：

1. 等该聊天空闲（或把模块开关关掉）。
2. 确认旧会话已归档：`state.json` 里该聊天 `archive === "done"`。
3. 读 `sessions.json`，若 `chats[chatId]` 已有新会话，先停下确认；然后把 `fromEntry` 写回，tmp + rename。
4. 下一条消息的日志不应出现「新建了 DSH 会话」，而是「被归档了，已解归档，继续用这间」。

回滚后本窗口靠「本窗口已换过」那条挡住；下一个窗口它仍会判到期 —— 不想再换就从 `targets` 里删掉，或调大 `maxAgeDays`。

## 测试

```bash
node --test modules/session-rotation/test/*.test.mjs
```

- `plan.test.mjs`：纯函数 —— `parseTargets`、`windowOf`（普通/跨午夜/边界/非法）、`shortId`、`due`、`decide` 十一条判定、`backupName`。
- `state.test.mjs`：状态读写 / 原子写 / 坏文件留证 / history 截断 / 备份轮换。
- `rotate.test.mjs`：假 Hub 端到端 —— 只对目标调 `resetChat` 且只一个参数、同窗口不连换、忙/安静/演练/调试/窗口外/urgent/手动 force、重启读回、bili 精确 id 与不可达、别人换过、单个失败不影响其它、模拟命令、路由闸门、备份内容。

全部不碰插件、不碰 QQ、不碰生产路径。

## 边界

- 不传 `memoryResetAt`：定时换新不是「清理记忆」，群聊传了还会按 `private:` 的长度切错键。
- 不开 `chat.seedHistory`：换新是减负，补 20 条原始消息方向相反，而且是全局开关。
- 与 bili 互补：bili 在请求通路上折叠、按 sessionId 记账；换新 = 新 id 新账本硬重置。bili 不读写 `sessions.json`。
- 技能自检：插件版本没有 `hub.resetChat` / `hub.sessions` 就不启动；`turnRunning` 缺了降级（安静期下限抬到 30 分钟）。

## 许可

MIT。
