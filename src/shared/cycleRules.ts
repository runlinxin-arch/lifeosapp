import type { DayType, KneeSignal, WorkoutFlag } from './types'
import { addDays, diffDays } from './dates'
import { DAY_TYPE_ORDER } from './fitnessContent'

/**
 * M6 规则层：日类型派生的负荷 / 热量 / 周期 / 熔断判断。
 *
 * 全部纯函数，无 IO、无 `Date.now()`（日期一律由参数传入），
 * 与 fitnessStats / dietStats 同风格，便于测试。
 *
 * 核心约束：**负荷与热量都由 DayType 派生，不允许手填百分比或 kcal**。
 * 手填字段第二天就会被填成 20%，这就是 M4 记录本失效的原因。
 */

export type { DayType, KneeSignal, WorkoutFlag }

// ---------- 膝负荷 ----------

/** 日类型 → 膝负荷百分比。唯一真源，界面不可编辑 */
export const KNEE_LOAD: Record<DayType, number> = {
  full_court: 100,
  lower_strength: 60,
  tech: 50,
  upper: 30,
  easy_run: 30,
  pregame: 30,
  rest: 0
}

/** 任意连续 48h 合计上限（规则是 ≤，130 合法） */
export const KNEE_LOAD_LIMIT = 130

export interface LoadWindow {
  from: string
  to: string
  /** 已知日的负荷和 */
  total: number
  /** 窗口内 unknown（未记录）天数 */
  unknownDays: number
  verdict: 'ok' | 'over' | 'unknown'
}

/**
 * 滚动 48h 配额校验：任意相邻两日为一个窗口。
 * 入参须含连续自然日（T-1、T、T+1 由调用方决定），返回 n-1 个窗口。
 *
 * **窗口内出现 unknown 就判 unknown**——不当作 0% 通过校验。
 * 漏记一天让规则自我通过，是这类系统最常见的失效模式。
 */
export function kneeLoad48h(days: { date: string; type: DayType | null }[]): LoadWindow[] {
  const out: LoadWindow[] = []
  for (let i = 0; i < days.length - 1; i++) {
    const a = days[i]
    const b = days[i + 1]
    const unknownDays = (a.type === null ? 1 : 0) + (b.type === null ? 1 : 0)
    const total = (a.type === null ? 0 : KNEE_LOAD[a.type]) + (b.type === null ? 0 : KNEE_LOAD[b.type])
    const verdict: LoadWindow['verdict'] =
      unknownDays > 0 ? 'unknown' : total > KNEE_LOAD_LIMIT ? 'over' : 'ok'
    out.push({ from: a.date, to: b.date, total, unknownDays, verdict })
  }
  return out
}

/**
 * 某天在给定邻日下「还允许」的日类型。
 * PlanEditor 靠它拦住违规排法：不是靠人记住 130%。
 *
 * 只校验与该天相邻的两个窗口（48h 规则的边界就是邻日）。
 */
export function allowedDayTypes(
  week: Record<string, DayType>,
  weekday: string
): DayType[] {
  const key = Number(weekday)
  if (!Number.isInteger(key) || key < 1 || key > 7) return []
  const prev = key === 1 ? undefined : week[String(key - 1)]
  const next = key === 7 ? undefined : week[String(key + 1)]

  return DAY_TYPE_ORDER.filter((type) => {
    const self = KNEE_LOAD[type]
    if (prev !== undefined && KNEE_LOAD[prev] + self > KNEE_LOAD_LIMIT) return false
    if (next !== undefined && self + KNEE_LOAD[next] > KNEE_LOAD_LIMIT) return false
    return true
  })
}

/** 默认周模板：一 upper / 二 tech / 三 lower / 四 run / 五 pregame / 六 full / 日 rest */
export const DEFAULT_WEEK_TEMPLATE: Record<string, DayType> = {
  '1': 'upper',
  '2': 'tech',
  '3': 'lower_strength',
  '4': 'easy_run',
  '5': 'pregame',
  '6': 'full_court',
  '7': 'rest'
}

/** 按 1–7 的固定顺序取一周的类型（缺键 = null，未标注） */
export function weekTypes(week: Record<string, DayType>): (DayType | null)[] {
  return ['1', '2', '3', '4', '5', '6', '7'].map((k) => week[k] ?? null)
}

export interface WeekWindow {
  /** 相邻两天的星期键，如 ['5','6'] */
  days: [string, string]
  total: number
  unknownDays: number
  verdict: LoadWindow['verdict']
}

/** 一周七格的六个 48h 窗口（PlanEditor 用它实时标红，无需构造真实日期） */
export function weekKneeWindows(week: Record<string, DayType | undefined>): WeekWindow[] {
  const pairs: [string, string][] = [
    ['1', '2'], ['2', '3'], ['3', '4'], ['4', '5'], ['5', '6'], ['6', '7']
  ]
  return pairs.map(([a, b]) => {
    const ta = week[a] ?? null
    const tb = week[b] ?? null
    const unknownDays = (ta === null ? 1 : 0) + (tb === null ? 1 : 0)
    const total = (ta === null ? 0 : KNEE_LOAD[ta]) + (tb === null ? 0 : KNEE_LOAD[tb])
    const verdict: LoadWindow['verdict'] =
      unknownDays > 0 ? 'unknown' : total > KNEE_LOAD_LIMIT ? 'over' : 'ok'
    return { days: [a, b], total, unknownDays, verdict }
  })
}

// ---------- 热量档位 ----------

/** 蛋白 130 g（520 kcal）与脂肪 52 g（468 kcal）是每日下限，固定不变；碳水为余量 */
export const PROTEIN_FLOOR_G = 130
export const FAT_FLOOR_G = 52

/** 维持热量：全场日与下肢日的摄入即维持量，缺口为 0 */
export const MAINTENANCE_KCAL = 2750
/** 1 kg 脂肪 ≈ 7700 kcal */
export const KCAL_PER_KG = 7700

export interface Target {
  kcal: number
  protein: number
  fat: number
  carbs: number
}

interface TargetSeed {
  kcal: number
  protein: number
  fat: number
}

/** 四档热量：2750 / 2500 / 2400 / 2280 */
const TARGET_SEEDS: Record<DayType, TargetSeed> = {
  full_court: { kcal: 2750, protein: PROTEIN_FLOOR_G, fat: FAT_FLOOR_G },
  lower_strength: { kcal: 2750, protein: PROTEIN_FLOOR_G, fat: FAT_FLOOR_G },
  pregame: { kcal: 2500, protein: PROTEIN_FLOOR_G, fat: FAT_FLOOR_G },
  tech: { kcal: 2400, protein: PROTEIN_FLOOR_G, fat: FAT_FLOOR_G },
  upper: { kcal: 2400, protein: PROTEIN_FLOOR_G, fat: FAT_FLOOR_G },
  easy_run: { kcal: 2280, protein: PROTEIN_FLOOR_G, fat: FAT_FLOOR_G },
  rest: { kcal: 2280, protein: PROTEIN_FLOOR_G, fat: FAT_FLOOR_G }
}

/**
 * 碳水为余量：kcal − 蛋白×4 − 脂肪×9，再除以 4 取整。
 * 2750 档除不尽（1762/4 = 440.5），取 440 → 宏量合计 2748，误差 2 kcal，
 * 落在验收要求的 ≤2 kcal 内。
 */
function buildTarget(seed: TargetSeed): Target {
  const carbs = Math.floor((seed.kcal - seed.protein * 4 - seed.fat * 9) / 4)
  return { kcal: seed.kcal, protein: seed.protein, fat: seed.fat, carbs }
}

/** 日类型 → 四数目标。界面只读，只能通过改周期参数来改 */
export function calorieTarget(type: DayType): Target {
  return buildTarget(TARGET_SEEDS[type])
}

/** 该日相对维持热量的缺口（全场/下肢为 0） */
export function dailyDeficit(type: DayType): number {
  return MAINTENANCE_KCAL - calorieTarget(type).kcal
}

export interface WeeklyDeficit {
  /** 一周合计缺口（kcal） */
  kcal: number
  /** 按 7700 kcal/kg 折算的周掉重（kg） */
  kgPerWeek: number
  /** 日均摄入 */
  avgIntake: number
}

/** 一周缺口与速率。默认模板必须落在 1750–1950 kcal（见测试） */
export function weeklyDeficit(types: DayType[]): WeeklyDeficit {
  if (types.length === 0) return { kcal: 0, kgPerWeek: 0, avgIntake: 0 }
  const intake = types.reduce((sum, t) => sum + calorieTarget(t).kcal, 0)
  const kcal = MAINTENANCE_KCAL * types.length - intake
  return {
    kcal,
    kgPerWeek: kcal / KCAL_PER_KG,
    avgIntake: intake / types.length
  }
}

/** 摄入差额：正数 = 还差多少，负数 = 超出。目标来自日类型，不读 settings */
export function intakeGap(target: Target, intake: { calories: number }): number {
  return target.kcal - intake.calories
}

// ---------- 滚动均值 ----------

/**
 * 窗口 [end-days+1, end] 的均值。
 * 样本不足 3 条时 `mean = null`——数据不够就不显示假均值。
 */
export function rollingMean(
  rows: { date: string; weight: number }[],
  end: string,
  days: number
): { mean: number | null; samples: number } {
  if (days <= 0) return { mean: null, samples: 0 }
  const start = addDays(end, -(days - 1))
  const inWindow = rows.filter(
    (r) => r.date >= start && r.date <= end && Number.isFinite(r.weight)
  )
  if (inWindow.length < 3) return { mean: null, samples: inWindow.length }
  const sum = inWindow.reduce((s, r) => s + r.weight, 0)
  return { mean: Math.round((sum / inWindow.length) * 100) / 100, samples: inWindow.length }
}

// ---------- 熔断 ----------

/** 熔断后缺口收窄到的值（kcal/日） */
export const BREAKER_DEFICIT_KCAL = 150
/** 熔断后周期顺延的周数 */
export const BREAKER_DELAY_WEEKS = 2

export interface BreakerInput {
  /** 近两周弹跳（cm），按日期升序 */
  jumpCm: number[]
  /** 近两周深蹲/硬拉代表重量（kg），按日期升序 */
  liftKg: number[]
  /** 近两周打卡表现位 */
  flags: WorkoutFlag[]
  /** 近两周的膝信号（只传有记录的） */
  kneeSignals: KneeSignal[]
}

export interface BreakerResult {
  /** 命中项数 */
  hit: number
  triggered: boolean
  reasons: string[]
}

/** 力量下降阈值：降幅达到 5% 即命中 */
export const LIFT_DROP_RATIO = 0.05

/**
 * 熔断判断：命中 ≥2 项即触发。
 * 只输出结论与建议，**不自动改**任何数值——改档位必须是一次显式操作。
 */
export function circuitBreaker(input: BreakerInput): BreakerResult {
  const reasons: string[] = []

  // 1) 弹跳下降
  const jump = input.jumpCm.filter((v) => Number.isFinite(v))
  if (jump.length >= 2 && jump[jump.length - 1] < jump[0]) {
    reasons.push(`弹跳下降 ${round1(jump[0])} → ${round1(jump[jump.length - 1])} cm`)
  }

  // 2) 全场后半程掉速
  if (input.flags.includes('late_drop')) reasons.push('全场后半程掉速')

  // 3) 力量下降：勾选与数值是同一件事，只算一项，优先给数值表述
  const lift = input.liftKg.filter((v) => Number.isFinite(v) && v > 0)
  const liftDrop =
    lift.length >= 2 && lift[lift.length - 1] <= lift[0] * (1 - LIFT_DROP_RATIO)
      ? Math.round((1 - lift[lift.length - 1] / lift[0]) * 100)
      : null
  if (liftDrop !== null) reasons.push(`深蹲/硬拉降 ${liftDrop}%`)
  else if (input.flags.includes('strength_drop')) reasons.push('深蹲/硬拉降幅 ≥5%')

  // 4) 膝信号：出现 sharp，或 mild 出现两次（= 连续两周）才算一项
  const sharp = input.kneeSignals.filter((s) => s === 'sharp').length
  const mild = input.kneeSignals.filter((s) => s === 'mild').length
  if (sharp > 0) reasons.push('膝信号：尖锐疼痛')
  else if (mild >= 2) reasons.push('膝信号：连续两周钝痛')

  const hit = reasons.length
  const triggered = hit >= 2

  if (triggered) {
    reasons.push(
      `命中 ${hit} 项 → 缺口收窄至 ${BREAKER_DEFICIT_KCAL} kcal/日，周期顺延 ${BREAKER_DELAY_WEEKS} 周（需手动确认）`
    )
  }

  return { hit, triggered, reasons }
}

function round1(n: number): number {
  return Math.round(n * 10) / 10
}

// ---------- 周期 ----------

/** 一个周期默认 9 周 */
export const CYCLE_WEEKS = 9
/** 检查点周次：按周期位置派生，不单独存表 */
export const CHECKPOINT_WEEKS = [1, 2, 4, 6, 9]

export interface CycleProgress {
  /** 第几周，1 起 */
  weekNo: number
  totalWeeks: number
  /** 周期内第几天，1 起 */
  dayInCycle: number
  /** 下一个检查点周次；都过完则 null */
  nextCheckpoint: number | null
  /** 距下一个检查点还有几天；都过完则 null */
  daysToCheckpoint: number | null
  /** 已过周期结束日 */
  ended: boolean
}

/** 周期进度：日期全部由参数传入，不在函数里读 now */
export function cycleProgress(
  cycle: { start_date: string; end_date: string },
  today: string
): CycleProgress {
  // 2026-11-16 → 2027-01-18 是 64 天（9 周 + 1 天），按四舍五入仍是 9 周
  const totalWeeks = Math.max(1, Math.round((diffDays(cycle.end_date, cycle.start_date) + 1) / 7))
  const elapsed = diffDays(today, cycle.start_date) // 起点当天 = 0
  const dayInCycle = elapsed + 1
  const weekNo = Math.min(totalWeeks, Math.max(1, Math.floor(elapsed / 7) + 1))

  const next = CHECKPOINT_WEEKS.find((w) => w >= weekNo && w <= totalWeeks) ?? null
  let daysToCheckpoint: number | null = null
  if (next !== null) {
    const checkpointEnd = addDays(cycle.start_date, next * 7 - 1)
    daysToCheckpoint = Math.max(0, diffDays(checkpointEnd, today))
  }

  return {
    weekNo,
    totalWeeks,
    dayInCycle,
    nextCheckpoint: next,
    daysToCheckpoint,
    ended: today > cycle.end_date
  }
}

/** 顺延 n 周后的新结束日（熔断后用它算「新的结束日」，不自动写库） */
export function delayEndDate(endDate: string, weeks = BREAKER_DELAY_WEEKS): string {
  return addDays(endDate, weeks * 7)
}

// ---------- 星期 ----------

/** 'YYYY-MM-DD' → ISO 星期 '1'（周一）–'7'（周日），与 workout_plans.day_types 键同口径 */
export function isoWeekdayKey(dateStr: string): string {
  const d = new Date(`${dateStr}T00:00:00`)
  const wd = d.getDay() // 0 = 周日
  return String(wd === 0 ? 7 : wd)
}

/** 某天计划里标注的日类型；没标注返回 null（未标注 ≠ 休息） */
export function dayTypeForDate(dayTypes: Record<string, DayType>, dateStr: string): DayType | null {
  return dayTypes[isoWeekdayKey(dateStr)] ?? null
}

// ---------- 展示用 ----------

/** 未标注类型统一用这个标签，界面显示黄标而不是灰掉 */
export const UNKNOWN_LABEL = '未记录'

export function loadVerdictLabel(verdict: LoadWindow['verdict']): string {
  if (verdict === 'over') return '超配额'
  if (verdict === 'unknown') return '未记录'
  return '合规'
}
