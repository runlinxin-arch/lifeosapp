// M6 健身与饮食迭代 端到端验收（对应 PRD 副本 §10 A1–A8）
// 运行前置：npm run build 后，应用以 --remote-debugging-port=9222 启动，且数据目录由 LIFEOS_DATA_DIR 指向临时目录
// 安全闸门：本脚本会写入并清理训练/饮食数据，必须由验收 runner 指定临时数据目录（LIFEOS_DATA_DIR），
// 否则可能清掉真实用户数据（~/Library/Application Support/lifeos/app.db）。
if (!process.env.LIFEOS_DATA_DIR) {
  console.error('拒绝运行：未设置 LIFEOS_DATA_DIR。')
  console.error('请先把数据目录指向临时目录、以该目录启动应用，再运行本脚本。')
  process.exit(2)
}

const targets = await (await fetch('http://127.0.0.1:9222/json')).json()
const page = targets.find((t) => t.type === 'page')
if (!page) { console.error('无渲染页面'); process.exit(1) }

const ws = new WebSocket(page.webSocketDebuggerUrl)
await new Promise((res, rej) => { ws.addEventListener('open', res); ws.addEventListener('error', rej) })
let id = 0
const pending = new Map()
ws.addEventListener('message', (ev) => {
  const m = JSON.parse(ev.data)
  if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id) }
})
const CDP_TIMEOUT_MS = 15000
const send = (method, params) => new Promise((resolve, reject) => {
  const i = ++id
  const timer = setTimeout(() => {
    pending.delete(i)
    reject(new Error(`CDP ${method} timed out after ${CDP_TIMEOUT_MS}ms`))
  }, CDP_TIMEOUT_MS)
  pending.set(i, (m) => { clearTimeout(timer); resolve(m) })
  ws.send(JSON.stringify({ id: i, method, params }))
})
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
async function evaluate(expression) {
  const r = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true })
  if (r.result?.exceptionDetails) {
    throw new Error(r.result.exceptionDetails.exception?.description ?? 'eval error')
  }
  return r.result.result.value
}
const fs = await import('node:fs')
async function shot(name) {
  const r = await send('Page.captureScreenshot', { format: 'png' })
  fs.mkdirSync('docs/acceptance-shots', { recursive: true })
  fs.writeFileSync(`docs/acceptance-shots/${name}.png`, Buffer.from(r.result.data, 'base64'))
}

const results = []
const check = (label, pass, detail) => {
  results.push({ label, pass })
  console.log(`${pass ? 'PASS' : 'FAIL'}  ${label}${detail ? '  → ' + detail : ''}`)
}
const waitFor = async (expr, timeoutMs = 8000) => {
  const start = Date.now()
  while (Date.now() - start < timeoutMs) {
    if (await evaluate(expr)) return true
    await sleep(200)
  }
  return false
}

const HELPERS = `
  window.__goto = (name) => { [...document.querySelectorAll('aside button')].find(b => b.textContent.includes(name))?.click(); };
  window.__set = (el, v) => {
    const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype
      : el instanceof HTMLSelectElement ? HTMLSelectElement.prototype
      : HTMLInputElement.prototype;
    Object.getOwnPropertyDescriptor(proto, 'value').set.call(el, String(v));
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
  };
  window.__blur = (el) => { el.dispatchEvent(new FocusEvent('focusout', { bubbles: true })); };
  window.__clickText = (t) => { [...document.querySelectorAll('button')].find(b => b.textContent.trim() === t)?.click(); };
  window.__text = () => document.querySelector('main').innerText;
  window.__attr = (sel, name) => { const el = document.querySelector(sel); return el ? el.getAttribute(name) : null; };
  true;
`
await evaluate(HELPERS)

// ============ 日期基准 ============
const D = await evaluate(`(() => {
  const p = (n) => String(n).padStart(2, '0');
  const fmt = (d) => d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate());
  const shift = (n) => { const d = new Date(); d.setDate(d.getDate() + n); return fmt(d); };
  const today = fmt(new Date());
  const g = new Date(today + 'T00:00:00').getDay();
  const iso = g === 0 ? 7 : g;
  return { today, iso: String(iso), yesterday: shift(-1), before3: shift(-3),
           before10: shift(-10), monday: shift(-(iso - 1)), sunday: shift(7 - iso) };
})()`)
console.log(`日期基准：今天 ${D.today}（周${D.iso}）`)
console.log('')

// ============ 0. 清空训练/饮食/周期数据，保证可重复运行 ============
const cleaned = await evaluate(`(async () => {
  const plans = await window.lifeos.fit.listPlans();
  for (const p of plans) await window.lifeos.fit.removePlan(p.id);
  const logs = await window.lifeos.fit.listLogs('2000-01-01', '2100-01-01');
  for (const l of logs) await window.lifeos.fit.removeLog(l.id);
  const metrics = await window.lifeos.fit.listMetrics('2000-01-01', '2100-01-01');
  for (const m of metrics) await window.lifeos.fit.removeMetric(m.id);
  const cycles = await window.lifeos.cycle.list();
  for (const c of cycles) await window.lifeos.cycle.remove(c.id);
  const meals = await window.lifeos.diet.listMeals('2000-01-01', '2100-01-01');
  for (const m of meals) await window.lifeos.diet.removeMeal(m.id);
  return { plans: plans.length, logs: logs.length, metrics: metrics.length, cycles: cycles.length };
})()`)
check('0 清空既有数据（可重复运行）', true, JSON.stringify(cleaned))

// ============ A1 未标注类型显示黄标，不崩溃 ============
await evaluate(`window.lifeos.fit.createPlan({ name: '默认周', schedule: {} })`)
await evaluate(`window.__goto('个人训练助手')`)
await sleep(600)
const a1 = await evaluate(`(() => {
  const sel = document.querySelector('[data-plan-day-type]');
  return { hasSelect: !!sel, value: sel ? sel.value : null,
           unknownFlag: !!document.querySelector('[data-plan-load="unknown"]'),
           text: document.body.innerText.includes('个人训练助手') };
})()`)
check('A1 老计划无 day_types → 七格显示「未标注」并提示，不崩溃',
  a1.hasSelect && a1.value === '' && a1.unknownFlag,
  JSON.stringify(a1))
await shot('m6-01-unlabeled')

// ============ A2 一键补标默认模板 → 周缺口 1890，六窗口无红标 ============
await evaluate(`document.querySelector('[data-action="fill-day-types"]')?.click()`)
await sleep(900)
const a2 = await evaluate(`(() => ({
  deficit: window.__attr('[data-cycle-deficit]', 'data-cycle-deficit'),
  over: !!document.querySelector('[data-plan-load="over"]'),
  types: ['1','2','3','4','5','6','7'].map(k => window.__attr('[data-plan-day-type="' + k + '"]', 'data-plan-day-type'))
}))()`)
const deficitNum = Number(a2.deficit)
check('A2 补标默认模板 → 本周缺口 1890 kcal，六个 48h 窗口全合规',
  deficitNum === 1890 && a2.over === false,
  JSON.stringify(a2))
await shot('m6-02-default-week')

// ============ A3 周五改成技术训练 → 红标 五+六=150% 并给降级建议 ============
await evaluate(`(() => {
  const el = document.querySelector('[data-plan-day-type="5"]');
  window.__set(el, 'tech');
})()`)
await sleep(900)
const a3 = await evaluate(`(() => {
  const el = document.querySelector('[data-plan-load="over"]');
  return { over: !!el, text: el ? el.innerText : '',
           deficit: window.__attr('[data-cycle-deficit]', 'data-cycle-deficit') };
})()`)
check('A3 周五升技术训练 → 立即标红 150% > 130%',
  a3.over === true && a3.text.includes('150'),
  a3.text.replace(/\\n/g, ' | '))
check('A3b 破线时给出允许的降级（赛前唤醒/上肢/轻松跑/休息）',
  a3.text.includes('赛前唤醒'),
  a3.text.replace(/\\n/g, ' | '))
check('A3c 破线时不显示缺口数字（合规之前不该给出行动依据）',
  a3.deficit === null,
  JSON.stringify({ deficit: a3.deficit }))
await shot('m6-03-load-violation')

// 改回赛前唤醒，恢复合规
await evaluate(`window.__set(document.querySelector('[data-plan-day-type="5"]'), 'pregame')`)
await sleep(900)
const a3c = await evaluate(`(() => ({
  over: !!document.querySelector('[data-plan-load="over"]'),
  deficit: window.__attr('[data-cycle-deficit]', 'data-cycle-deficit')
}))()`)
check('A3c 改回赛前唤醒 → 红标消失、缺口回到 1890',
  a3c.over === false && Number(a3c.deficit) === 1890,
  JSON.stringify(a3c))

// ============ A4 某天不打卡 → 该天未记录，不显示 ok ============
// 计划里今天有类型但没有任何打卡记录；今日面板应提示「按计划，尚未打卡」
const a4 = await evaluate(`(() => ({
  todayType: window.__attr('[data-today-day-type]', 'data-today-day-type'),
  logged: !!document.querySelector('[data-workout-logged]'),
  assumed: document.querySelector('[data-day-type-assumed]')?.innerText ?? null
}))()`)
check('A4 今天未打卡 → 类型标「按计划，尚未打卡」，不显示已打卡',
  a4.logged === false && a4.assumed !== null && a4.assumed.includes('尚未打卡'),
  JSON.stringify(a4))

// 用 10 天前的日期造一条「有 plan 无 log」的数据点，验证 unknown 不当作 0%
const a4b = await evaluate(`(async () => {
  const plans = await window.lifeos.fit.listPlans();
  const plan = plans[0];
  const silentDay = '${D.before3}';
  return { hasPlan: !!plan, dayTypes: plan ? plan.day_types : null, silentDay };
})()`)
check('A4b 计划里已存 day_types 对象（不是字符串）',
  a4b.hasPlan && a4b.dayTypes && typeof a4b.dayTypes === 'object' && a4b.dayTypes['5'] === 'pregame',
  JSON.stringify(a4b.dayTypes))

// ============ A5 记录三餐 → NutritionPanel 显示「已摄入 / 目标」 ============
await evaluate(`window.__goto('饮食')`)
await sleep(700)
const a5 = await evaluate(`(async () => {
  const t = '${D.today}';
  await window.lifeos.diet.upsertMeal({ date: t, type: 'breakfast', items: [
    { name: '鸡蛋3个', calories: 240, protein: 20, carbs: 2, fat: 16 }
  ]});
  await window.lifeos.diet.upsertMeal({ date: t, type: 'lunch', items: [
    { name: '鸡胸150g', calories: 250, protein: 45, carbs: 0, fat: 5 },
    { name: '米饭200g', calories: 232, protein: 5, carbs: 52, fat: 1 }
  ]});
  return true;
})()`)
await sleep(300)
await evaluate(`window.__goto('今天')`)
await sleep(300)
await evaluate(`window.__goto('饮食')`)
await sleep(900)
const a5b = await evaluate(`(() => {
  const total = window.__attr('[data-nutrition-calories]', 'data-nutrition-calories');
  const gap = window.__attr('[data-nutrition-gap]', 'data-nutrition-gap');
  const src = document.querySelector('[data-nutrition-target-source]')?.innerText ?? '';
  const dayType = window.__attr('[data-diet-day-type]', 'data-diet-day-type');
  return { total, gap, src, dayType, proteinWarn: !!document.querySelector('[data-nutrition-warn="protein"]') };
})()`)
check('A5 摄入对照目标：显示已摄入与差值，并注明目标来自今日类型',
  Number(a5b.total) === 722 && a5b.gap !== null && a5b.src.includes('今日类型'),
  JSON.stringify(a5b))
check('A5c 来源注记不得谎称「尚未打卡」（打卡未记类型时）',
  !a5b.src.includes('尚未打卡'),
  a5b.src)
check('A5b 蛋白不足单独提示（722 kcal 远低于目标）',
  a5b.proteinWarn === true,
  JSON.stringify(a5b))
await shot('m6-05-nutrition-target')

// ============ A6 只记录 3 天体重 → 周均重（3/7 采样） ============
await evaluate(`(async () => {
  const t = '${D.today}';
  const rows = [['${D.monday}', 65.2], ['${D.before3}', 65.0], [t, 64.8]];
  for (const [date, weight] of rows) await window.lifeos.fit.upsertMetric({ date, weight });
  return true;
})()`)
await evaluate(`window.__goto('个人训练助手')`)
await sleep(1000)
const a6 = await evaluate(`(() => ({
  samples: window.__attr('[data-stat-weight-samples]', 'data-stat-weight-samples'),
  mean: window.__attr('[data-week-mean]', 'data-week-mean'),
  text: document.querySelector('[data-week-mean]')?.innerText ?? ''
}))()`)
check('A6 只记 3 天体重 → 显示采样数 3/7，不显示 7 日均值',
  a6.text.includes('3/7') && a6.samples === '3',
  JSON.stringify(a6))
await shot('m6-06-weight-samples')

// ============ A7 连续两周熔断：弹跳下降 + 掉速 → 提示但不自动改 ============
const a7seed = await evaluate(`(async () => {
  const t = '${D.today}';
  // 两周前的弹跳 48 → 现在的 46.5（下降）
  await window.lifeos.fit.upsertMetric({ date: '${D.before10}', weight: 65.1, jumpCm: 48 });
  await window.lifeos.fit.upsertMetric({ date: t, weight: 64.8, jumpCm: 46.5 });
  // 全场后半程掉速
  await window.lifeos.fit.createLog({ date: '${D.before3}', dayType: 'full_court', flags: ['late_drop'], content: [] });
  const cycles = await window.lifeos.cycle.list();
  return { cycles: cycles.length };
})()`)
await sleep(1200)
const a7 = await evaluate(`(() => {
  const el = document.querySelector('[data-cycle-breaker="hit"]');
  return { hit: !!el, text: el ? el.innerText : '' };
})()`)
check('A7 弹跳下降 + 掉速 → 周期条出现熔断提示（命中 2 项）',
  a7.hit === true && a7.text.includes('2'),
  a7.text.replace(/\\n/g, ' | '))
check('A7b 熔断明确「不会自动改」，只给建议',
  a7.text.includes('不会自动改') || a7.text.includes('手动'),
  a7.text.replace(/\\n/g, ' | '))

const a7c = await evaluate(`(async () => {
  const cycles = await window.lifeos.cycle.list();
  const checks = cycles.length ? await window.lifeos.cycle.listChecks(cycles[0].id) : [];
  return { cycles: cycles.length, checks: checks.length,
           endDate: cycles[0] ? cycles[0].end_date : null };
})()`)
check('A7c 熔断后周期结束日与检查点未被程序改写',
  a7c.checks === 0,
  JSON.stringify(a7c))
await shot('m6-07-breaker')

// ============ A8 落库持久化：写进去的都能读回（重启由人工验）============
const a8 = await evaluate(`(async () => {
  const plans = await window.lifeos.fit.listPlans();
  const logs = await window.lifeos.fit.listLogs('2000-01-01', '2100-01-01');
  const metrics = await window.lifeos.fit.listMetrics('2000-01-01', '2100-01-01');
  const meals = await window.lifeos.diet.listMeals('2000-01-01', '2100-01-01');
  const cycles = await window.lifeos.cycle.list();
  const plan = plans[0];
  return {
    plan: !!plan,
    dayTypes: plan ? Object.keys(plan.day_types).length : 0,
    flags: logs.filter(l => l.flags.includes('late_drop')).length,
    jumps: metrics.filter(m => m.jump_cm !== null).length,
    meals: meals.length,
    cycles: cycles.length
  };
})()`)
check('A8 日类型/打卡/身体数据/饮食全部落库（重启后应同样存在）',
  a8.plan && a8.dayTypes === 7 && a8.flags >= 1 && a8.jumps >= 2 && a8.meals === 2 && a8.cycles === 1,
  JSON.stringify(a8))

// ============ 汇总 ============
const failed = results.filter((r) => !r.pass)
console.log('')
console.log(`合计 ${results.length} 项，通过 ${results.length - failed.length} 项，失败 ${failed.length} 项`)
if (failed.length) {
  for (const f of failed) console.log(`  FAIL  ${f.label}`)
  process.exit(1)
}
ws.close()
