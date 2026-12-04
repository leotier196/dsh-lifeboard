/**
 * 自检（不依赖 DSH 运行时）：假 ctx + 假 vault，把三条路由真跑一遍。
 * 用法：node test/smoke.mjs
 */
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import * as plugin from '../index.js'

import { readFile as readFileRaw } from 'node:fs/promises'
const readFileText = (p) => readFileRaw(p, 'utf8')

const results = []
const check = (name, ok, extra = '') => {
  results.push([name, ok, extra])
  console.log(`${ok ? '✅' : '❌'} ${name}${extra ? ' — ' + extra : ''}`)
}

const tmp = await mkdtemp(path.join(os.tmpdir(), 'lifeboard-test-'))
// 设置文件路径由 HOME 决定 —— 测试必须隔离，绝不能写进真实 ~/.dsh
process.env.HOME = tmp
const vault = path.join(tmp, 'vault')
const routes = {}
// fixture 日期必须跟"今天"走：写死会在第二天起让 today 断言全挂（2026-11-10 修）
const now = new Date()
const todayKey = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`
const gapDay = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 2)
const gapKey = `${gapDay.getFullYear()}-${String(gapDay.getMonth() + 1).padStart(2, '0')}-${String(gapDay.getDate()).padStart(2, '0')}`
const blankDay = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1)
const blankKey = `${blankDay.getFullYear()}-${String(blankDay.getMonth() + 1).padStart(2, '0')}-${String(blankDay.getDate()).padStart(2, '0')}`
const oldDay = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 10)
const oldKey = `${oldDay.getFullYear()}-${String(oldDay.getMonth() + 1).padStart(2, '0')}-${String(oldDay.getDate()).padStart(2, '0')}`

async function seed() {
  await mkdir(path.join(vault, '_assistant', 'life', 'log'), { recursive: true })
  await mkdir(path.join(vault, '_assistant', 'notes', '书架'), { recursive: true })
  await mkdir(path.join(vault, '_assistant', 'life', 'private'), { recursive: true })
  await writeFile(path.join(vault, '_assistant', 'life', 'log', `${todayKey}.md`), `# ${todayKey}

## 健康

| 指标 | 数值 |
|:--|:--|
| 体重 | **70.0 kg** |
| 体脂率 | **22.0%** |
| 内脏脂肪 | **9 级** |
| 骨盐率 | **4.0%** |
| 心率 | **70** |

## 睡眠

- 睡了 7.5 小时

## 情绪

- **正常**

## 运动

- **户外步行 2.0 km**

## 饮食

- **早餐（08:00）**：蛋 2 个
  - 估算：蛋 2 个 ≈140 kcal / 蛋白 12g
  - **早餐合计：蛋白 ~26g · 热量 ~330 kcal**
- **今日累计（日终）**：蛋白 **~26g** · 热量 **~330 kcal**
`)
  // 2026-12-02：造「2 天前称了 71、昨天没称」的序列，验证空白日按最近一次体重延续
  await writeFile(path.join(vault, '_assistant', 'life', 'log', `${gapKey}.md`), `# ${gapKey}

## 健康

| 指标 | 数值 |
|:--|:--|
| 体重 | **71.0 kg** |
`)
  await writeFile(path.join(vault, '_assistant', 'life', 'log', `${blankKey}.md`), `# ${blankKey}

## 三餐

- 外食，未记
`)
  // 2026-12-03：窗口外（10 天前）还有一次称重 → 窗口头部空白天应往回填它
  await writeFile(path.join(vault, '_assistant', 'life', 'log', `${oldKey}.md`), `# ${oldKey}

## 健康

| 指标 | 数值 |
|:--|:--|
| 体重 | **72.0 kg** |
`)
  await writeFile(path.join(vault, '_assistant', 'TODO.md'), `# 待办

- [ ] 🧪 测试条目 | 截止：2026-01-05 | #工作
- [x] 已完成条目
`)
  await writeFile(path.join(vault, '_assistant', 'life', 'private', '资产快照.tsv'), `日期\t类别\t名称\t金额万
2026-11-09\t基金\t某基金\t30
2026-11-09\t现金\t余额宝\t10
2026-11-09\t合计\t合计\t40
`)
  await writeFile(path.join(vault, '_assistant', 'life', 'private', '消费流水.tsv'), `日期\t类别\t金额元\t渠道\t备注
2026-11-09\t外食\t50\t到店\t午餐
`)
  await writeFile(path.join(vault, '_assistant', 'notes', '书架', '测试书.md'), '# 测试书\n\n> 作者：某人 · 分类：测试类 · 级别：原文级 · 加入：2026-01-01\n\n## 核心框架\n- 这是摘句\n')
}

const ctx = {
  effect(fn) { fn() },
  get(name) {
    if (name === 'connection') {
      return { fetch: { register({ path: p, fetch }) { routes[p] = fetch } } }
    }
    return undefined
  },
  logger: { info() {}, warn() {}, error() {} },
}

await seed()
await plugin.apply(ctx, { vaultRoot: vault, einkEnable: false })

const call = async (p, body) => {
  const fn = routes[p]
  if (!fn) throw new Error('route missing: ' + p)
  const req = new Request('http://localhost' + p, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })
  const res = await fn(req)
  return await res.json()
}

check('注册了 board 路由', Boolean(routes['/api/lifeboard/board']))
check('注册了 settings 路由', Boolean(routes['/api/lifeboard/settings']))

// 1) 默认板
let r = await call('/api/lifeboard/board', {})
let v = r.value
check('健康卡可用', v.health?.available === true, JSON.stringify({ w: v.health?.weightKg, p: v.health?.protein }))
check('体重解析 70.0', v.health?.weightKg === 70)
check('空白日体重沿用最近一次（2026-12-02 修）', (() => {
  const ser = v.health?.series ?? []
  const base = ser.find((d) => d.date === gapKey)
  const blank = ser.find((d) => d.date === blankKey)
  return Boolean(base) && base.weightKg === 71 && base.carried === false &&
    Boolean(blank) && blank.weightKg === 71 && blank.carried === true &&
    ser.every((d) => d.date !== todayKey || d.weightKg === 70)
})(), JSON.stringify(v.health?.series))
check('窗口头部空白天用窗口外最近一次回填（2026-12-03 修）', (() => {
  const ser = v.health?.series ?? []
  return ser.length === 7 && ser[0].weightKg === 72 && ser[0].carried === true
})(), JSON.stringify((v.health?.series ?? [])[0]))
check('目标基线取回溯期最早一次、不随窗口漂移（2026-12-04 修）', (() => {
  const g = v.health?.goal
  return Boolean(g) && g.startWeight === 72 && g.currentWeight === 70 &&
    Math.abs(g.progress - 2 / 6.1) < 0.01
})(), JSON.stringify(v.health?.goal))
check('蛋白解析 26g（合计行）', v.health?.protein?.today?.grams === 26 && v.health.protein.today.partial === false)
check('任务卡有 1 条待办', v.tasks?.available === true && v.tasks.openCount === 1)
check('书架卡可用', v.shelf?.available === true && v.shelf.count === 1)
check('默认不含财务（敏感）', v.finance === undefined && v.assets === undefined)
check('五卡默认全开（情绪/运动/睡眠 同卡三板块）', JSON.stringify(v.cards) === JSON.stringify({ health: true, tasks: true, assets: true, mood: true, shelf: true }), JSON.stringify(v.cards))

// 语法自检（2026-12-04）：1.0.21 多一个括号直接把菜单搞没，smoke 此前不查 client.js 语法
{
  const { execSync } = await import('node:child_process')
  let ok = true
  try { execSync(`node --check ${JSON.stringify(new URL('../client.js', import.meta.url).pathname)}`, { stdio: 'pipe' }) } catch { ok = false }
  check('client.js 语法可解析（node --check）', ok)
}

// CSS 卫生检查（2026-12-02）：括号不平衡会让后面的规则整段失效，波及其他卡片
{
  const csrc = await readFileText(new URL('../client.js', import.meta.url))
  const a = csrc.indexOf('const CSS = `') + 'const CSS = `'.length
  const b = csrc.indexOf('\n`', a)
  const css = csrc.slice(a, b)
  const open = (css.match(/\{/g) || []).length
  const close = (css.match(/\}/g) || []).length
  const bad = /\{\.lb-[a-z-]+\{/.test(css) // 形如「.a{.b{」的粘连错误
  check('CSS 括号平衡、无粘连选择器', open === close && !bad, `{ ${open} / } ${close}${bad ? ' / 粘连' : ''}`)
}

// 2) 财务/资产：带 include 才出
r = await call('/api/lifeboard/board', { include: ['finance'] })
v = r.value
check('include=finance 才下发资产', v.finance?.assets?.available === true)
check('资产合计 40 万', v.finance?.assets?.total === 40)
check('资产类别占比正确', v.finance?.assets?.groups?.length === 2 && v.finance.assets.groups[0].pct === 75)
check('合计行不重复计入（回归 2026-11-25）', v.finance?.assets?.total === 40 && !v.finance.assets.groups.some((g) => /合计|总计/.test(g.group)))

// 3) 设置：读默认值
r = await call('/api/lifeboard/settings', { action: 'get' })
check('设置可读', r.ok === true && typeof r.value.logDir === 'string')

// 4) 设置：保存卡片开关 → 立刻生效（不重启）
r = await call('/api/lifeboard/settings', { action: 'save', values: Object.assign({}, r.value, { cards: { health: true, tasks: true, assets: true, mood: true, shelf: false } }) })
check('保存成功', r.ok === true)
r = await call('/api/lifeboard/board', {})
check('关掉书架后 board 立刻不显示', r.value.cards.shelf === false)

// 5) 改路径 → 立刻生效
r = await call('/api/lifeboard/settings', { action: 'get' })
const saved = r.value
r = await call('/api/lifeboard/settings', { action: 'save', values: Object.assign({}, saved, { logDir: '_assistant/life/log_missing' }) })
check('改路径能保存', r.ok === true)
r = await call('/api/lifeboard/board', {})
check('日志目录不存在 → 健康卡降级不报错', r.ok === true && (r.value.health === null || r.value.health.available === false))

// 5b) 基线体重设置：指定 startWeightKg 后目标基线固定用它（2026-12-04）
r = await call('/api/lifeboard/settings', { action: 'get' })
r = await call('/api/lifeboard/settings', { action: 'save', values: Object.assign({}, r.value, { logDir: '_assistant/life/log', startWeightKg: 75 }) })
r = await call('/api/lifeboard/board', {})
check('设置 startWeightKg 后基线固定用它', r.value.health?.goal?.startWeight === 75, JSON.stringify(r.value.health?.goal))
{
  const g = await call('/api/lifeboard/settings', { action: 'get' })
  const clean = Object.assign({}, g.value)
  delete clean.startWeightKg
  await call('/api/lifeboard/settings', { action: 'save', values: clean })
}

// 6) 空 vault 不崩
const emptyVault = path.join(tmp, 'empty')
await mkdir(emptyVault, { recursive: true })
routes['/api/lifeboard/board'] = null
await plugin.apply(ctx, { vaultRoot: emptyVault, einkEnable: false })
r = await call('/api/lifeboard/board', {})
check('空 vault 返回 ok 且不抛错', r.ok === true)


// 6.5) 路径体检：逐项告诉用户找到没（2026-11-10）
r = await call('/api/lifeboard/probe', { values: {
  vaultRoot: vault,
  logDir: '_assistant/life/log',
  todoFile: '_assistant/TODO.md',
  assetsFile: '_assistant/life/private/资产快照.tsv',
  financeFile: '_assistant/life/private/消费流水.tsv',
  shelfDir: '_assistant/notes/书架',
} })
const probeItems = r.value?.items ?? []

check('体检返回各项', probeItems.length >= 4)
check('体检识别日志目录 ok', probeItems.find((i) => i.key === 'logDir')?.status === 'ok')
check('体检识别待办 ok', probeItems.find((i) => i.key === 'todoFile')?.status === 'ok')
check('体检识别资产表 ok', probeItems.find((i) => i.key === 'assetsFile')?.status === 'ok')

// 6.6) 自动扫描：至少认得 TODO.md（2026-11-10 M2.5）
r = await call('/api/lifeboard/scan', {})
const cands = r.value?.candidates ?? []
check('扫描返回候选', Array.isArray(cands))
check('扫描认得 TODO.md', cands.some((c) => c.key === 'todoFile'), JSON.stringify(cands.map((c) => c.key)))

// 6.7) 生成示例目录：不碰现有文件（2026-11-10）
r = await call('/api/lifeboard/scaffold', {})
check('示例目录生成成功', r.ok === true && typeof r.value?.target === 'string', JSON.stringify(r).slice(0, 120))
if (r.ok) {
  const { stat: st2 } = await import('node:fs/promises')
  const targetAbs = path.join(vault, r.value.target)
  check('示例目录里确有 TODO.md', await st2(path.join(targetAbs, '_assistant', 'TODO.md')).then(() => true).catch(() => false))
  check('示例目录里确有日志', await st2(path.join(targetAbs, '_assistant', 'life', 'log')).then((x) => x.isDirectory()).catch(() => false))
}

// 7) 示例数据预览（demoMode）：不读真实 vault，也能看到五卡效果
r = await call('/api/lifeboard/settings', { action: 'save', values: { demoMode: true } })
check('打开示例预览可保存', r.ok === true)
r = await call('/api/lifeboard/board', { include: ['finance'] })
check('示例模式标记为 demo', r.value.demo === true)
check('示例数据有健康卡', r.value.health?.available === true && Number.isFinite(r.value.health.weightKg))
check('示例数据有资产卡', r.value.finance?.assets?.available === true)
r = await call('/api/lifeboard/settings', { action: 'save', values: { demoMode: false, vaultRoot: '' } })
check('关闭示例预览', r.ok === true)


// 7.5) 睡眠打卡（2026-12-02 leo）：默认 23:30 / 08:00，写进当天日志「## 睡眠」，重复打卡覆盖
// 上一段把 vaultRoot 清空过，这里放回来再测睡眠打卡
await call('/api/lifeboard/settings', { action: 'save', values: { vaultRoot: vault } })
let sl = await call('/api/lifeboard/sleep', {})
check('睡眠打卡默认 23:30 → 08:00', sl.ok === true && sl.value.start === '23:30' && sl.value.end === '08:00' && sl.value.hours === 8.5, JSON.stringify(sl.value))
check('睡眠默认记到前一天（昨晚）', sl.value.date === blankKey, JSON.stringify({ got: sl.value.date, want: blankKey }))
const logToday = await readFileText(path.join(vault, '_assistant', 'life', 'log', `${blankKey}.md`))
check('睡眠写进前一天的 ## 睡眠 段', /##\s*睡眠/.test(logToday) && /23:30 睡 → 08:00 起/.test(logToday) && /8\.5 小时/.test(logToday))
let boardSl = (await call('/api/lifeboard/board', {})).value.health?.sleep
const yday = (boardSl?.week ?? []).find((d) => d.date === blankKey)
check('看板回读前一天睡眠', yday?.start === '23:30' && yday?.end === '08:00' && yday?.hours === 8.5, JSON.stringify(yday))
sl = await call('/api/lifeboard/sleep', { start: '00:15', end: '07:00' })
const logToday2 = await readFileText(path.join(vault, '_assistant', 'life', 'log', `${blankKey}.md`))
check('改时间再记 = 覆盖旧记录', sl.ok === true && sl.value.hours === 6.8 && !/23:30 睡/.test(logToday2) && /00:15 睡 → 07:00 起/.test(logToday2), JSON.stringify(sl.value))
sl = await call('/api/lifeboard/sleep', { start: 'bad', end: '25:99' })
check('非法时间回退默认值', sl.ok === true && sl.value.start === '23:30' && sl.value.end === '08:00', JSON.stringify(sl.value))
// 12-02 修：情绪段里混进「12:4x leo 裁定：…」这种流水行，不能当成情绪
await writeFile(path.join(vault, '_assistant', 'life', 'log', `${todayKey}.md`), `# ${todayKey}

## 情绪

（待记）
- 12:4x **leo 裁定：睡眠缺记=没带 Apple Watch 睡觉，忽略不计**——移出晚检预警项

## 睡眠

- **23:30 睡 → 08:00 起**（8.5 小时）
`)
const moodBoard = (await call('/api/lifeboard/board', {})).value.health
check('流水行不算情绪', moodBoard?.mood?.latest === null || !/裁定/.test(String(moodBoard?.mood?.latest)), JSON.stringify(moodBoard?.mood?.latest))
check('情绪段空着 = 没打卡', moodBoard?.moodDays === 0, String(moodBoard?.moodDays))
// 情绪手改（2026-12-02 leo）：先打卡再手改 → 只留一条、内容是手改的
await call('/api/lifeboard/mood', { mood: '一般' })
const moodEdit = await call('/api/lifeboard/mood', { text: '😮‍💨 会议扯皮，有点烦' })
const logAfterEdit = await readFileText(path.join(vault, '_assistant', 'life', 'log', `${todayKey}.md`))
const moodBullets = logAfterEdit.split('\n').filter((l) => /^-/.test(l.trim()) && /看板/.test(l))
check('手改情绪：只留一条记录', moodEdit.ok === true && moodBullets.length === 1, JSON.stringify(moodBullets))
check('手改情绪：内容被替换', /会议扯皮，有点烦/.test(moodBullets[0] ?? '') && !/一般/.test(moodBullets[0] ?? ''))
const boardAfterEdit = (await call('/api/lifeboard/board', {})).value.health
check('手改后看板显示新情绪', String(boardAfterEdit?.mood?.latest ?? '').includes('会议扯皮'), JSON.stringify(boardAfterEdit?.mood?.latest))
// 2026-12-02 修：一键打卡一天点四次不该堆四条，只保留最后一条
await writeFile(path.join(vault, '_assistant', 'life', 'log', `${todayKey}.md`), `# ${todayKey}\n\n## 情绪\n\n（待记）\n`)
for (const m of ['饱满', '正常', '一般', '低迷']) await call('/api/lifeboard/mood', { mood: m })
const logPunch = await readFileText(path.join(vault, '_assistant', 'life', 'log', `${todayKey}.md`))
const punchLines = logPunch.split('\n').filter((l) => /看板打卡/.test(l))
check('连点打卡只留一条', punchLines.length === 1 && /低迷/.test(punchLines[0]), JSON.stringify(punchLines))
// 还原，给下一段 vault2 让路
await call('/api/lifeboard/settings', { action: 'save', values: { vaultRoot: '' } })


// 8) 解析容错：### 标题 / 全角数字 / 睡眠 h；缺文件给明确提示（2026-11-10）
const vault2 = path.join(tmp, 'vault2')
await mkdir(path.join(vault2, '_assistant', 'life', 'log'), { recursive: true })
await writeFile(path.join(vault2, '_assistant', 'TODO.md'), '# 待办\n\n- [ ] 容错测试 | 截止：2026-01-05\n')
await writeFile(path.join(vault2, '_assistant', 'life', 'log', `${todayKey}.md`), `# ${todayKey}

### 健康

| 指标 | 数值 |
|:--|:--|
| 体重 | **７１．５ kg** |
| 体脂率 | **２２．０%** |

### 睡眠

- 睡了 8h
`)
const routes2 = {}
const ctx2 = {
  effect(fn) { fn() },
  get(name) {
    if (name === 'connection') {
      return { fetch: { register({ path: p2, fetch }) { routes2[p2] = fetch } } }
    }
    return undefined
  },
  logger: { info() {}, warn() {}, error() {} },
}
await plugin.apply(ctx2, { vaultRoot: vault2, einkEnable: false })
const call2 = async (p2, body) => {
  const fn = routes2[p2]
  const req = new Request('http://localhost' + p2, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body ?? {}) })
  return await (await fn(req)).json()
}
let v2 = (await call2('/api/lifeboard/board', {})).value
check('三级标题也能解析体重', v2.health?.weightKg === 71.5)
check('全角数字归一', v2.health?.vitals?.bodyFat === 22)
check('睡眠支持 8h 写法', v2.health?.sleepAvgHours === 8)
check('缺目录给出 no-file 提示（书架）', v2.shelf?.available === false && v2.shelf?.hint?.code === 'no-file')
const diag2 = (await call2('/api/lifeboard/board', {})).value.diagnostics ?? []
check('体检指出缺书架目录', diag2.some((d) => d.code === 'shelf-missing'))
check('体检给出可复制的示例格式', diag2.every((d) => typeof d.message === 'string' && typeof d.expect === 'string' && d.expect.length > 0))
check('有复选框的 TODO 不误报 todo-nobox', !diag2.some((d) => d.code === 'todo-nobox'))

await rm(tmp, { recursive: true, force: true })
const failed = results.filter(([, ok]) => !ok)
console.log(`\n${results.length - failed.length}/${results.length} 通过`)
process.exit(failed.length === 0 ? 0 : 1)
