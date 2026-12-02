import type { DayType, KneeSignal, WorkoutFlag, WorkoutItem } from './types'

/**
 * 健身模块的 JSON 列处理：解析（容错）、规范化（修正）、序列化。
 * 坏数据一律回退到空值，不让界面炸掉——与 snippets.tags / inspirations.tags 的处理一致。
 */

export const WEEKDAY_LABELS: Record<string, string> = {
  '1': '周一',
  '2': '周二',
  '3': '周三',
  '4': '周四',
  '5': '周五',
  '6': '周六',
  '7': '周日'
}

const VALID_KEYS = new Set(Object.keys(WEEKDAY_LABELS))

/** 解析一周安排；坏 JSON / 非对象 / 非法键值一律丢弃 */
export function parseSchedule(raw: string): Record<string, string> {
  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch {
    return {}
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {}

  const out: Record<string, string> = {}
  for (const [k, v] of Object.entries(parsed as Record<string, unknown>)) {
    if (!VALID_KEYS.has(k)) continue
    if (typeof v !== 'string') continue
    const trimmed = v.trim()
    if (trimmed) out[k] = trimmed
  }
  return out
}

/** 规范化一周安排：只保留 1–7，值去空白，空值即视为不练 */
export function normalizeSchedule(input: Record<string, string> | undefined): Record<string, string> {
  if (!input) return {}
  const out: Record<string, string> = {}
  for (const [k, v] of Object.entries(input)) {
    if (!VALID_KEYS.has(k)) continue
    const trimmed = String(v ?? '').trim()
    if (trimmed) out[k] = trimmed
  }
  return out
}

export function scheduleToJson(schedule: Record<string, string>): string {
  return JSON.stringify(normalizeSchedule(schedule))
}

// ---------- M6 日类型 ----------

/** 七类日类型，顺序即界面下拉顺序（由轻到重不入序，按训练周习惯排） */
export const DAY_TYPE_ORDER: DayType[] = [
  'full_court', 'lower_strength', 'tech', 'upper', 'easy_run', 'pregame', 'rest'
]

export const DAY_TYPE_LABELS: Record<DayType, string> = {
  full_court: '全场',
  lower_strength: '下肢力量',
  tech: '技术训练',
  upper: '上肢力量',
  easy_run: '轻松跑',
  pregame: '赛前唤醒',
  rest: '休息'
}

const DAY_TYPE_SET = new Set<string>(DAY_TYPE_ORDER)

export function isDayType(value: unknown): value is DayType {
  return typeof value === 'string' && DAY_TYPE_SET.has(value)
}

/** 单值日类型：非法/空 → null（= 未记录，不是休息） */
export function parseDayType(value: unknown): DayType | null {
  return isDayType(value) ? value : null
}

/**
 * 解析「星期 → 日类型」。坏 JSON / 非对象 / 空串一律 {}；
 * 未知键（非 1–7）与非法值逐条丢弃，不整体失败。
 * 这里**绝不猜**：把老库的 "胸" 猜成 upper 是错的，未标注就必须是未标注。
 */
export function parseDayTypes(raw: string): Record<string, DayType> {
  return normalizeDayTypes(safeObject(raw))
}

/** 规范化：只保留 1–7 的合法类型键值 */
export function normalizeDayTypes(input: unknown): Record<string, DayType> {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return {}
  const out: Record<string, DayType> = {}
  for (const [k, v] of Object.entries(input as Record<string, unknown>)) {
    if (!VALID_KEYS.has(k)) continue
    if (!isDayType(v)) continue
    out[k] = v
  }
  return out
}

export function dayTypesToJson(dayTypes: Record<string, DayType> | undefined): string {
  return JSON.stringify(normalizeDayTypes(dayTypes ?? {}))
}

function safeObject(raw: string): unknown {
  try {
    return JSON.parse(raw)
  } catch {
    return null
  }
}

/** 打卡表现位；只认白名单，重复项去重 */
export const WORKOUT_FLAGS: WorkoutFlag[] = ['late_drop', 'strength_drop']

export const WORKOUT_FLAG_LABELS: Record<WorkoutFlag, string> = {
  late_drop: '后半程掉速',
  strength_drop: '深蹲/硬拉降幅达标'
}

const FLAG_SET = new Set<string>(WORKOUT_FLAGS)

export function parseFlags(raw: string): WorkoutFlag[] {
  return normalizeFlags(safeObject(raw))
}

export function normalizeFlags(input: unknown): WorkoutFlag[] {
  if (!Array.isArray(input)) return []
  const out: WorkoutFlag[] = []
  for (const entry of input) {
    if (typeof entry !== 'string' || !FLAG_SET.has(entry)) continue
    if (!out.includes(entry as WorkoutFlag)) out.push(entry as WorkoutFlag)
  }
  return out
}

export function flagsToJson(flags: WorkoutFlag[] | undefined): string {
  return JSON.stringify(normalizeFlags(flags ?? []))
}

// ---------- M6 膝信号 ----------

export const KNEE_SIGNAL_LABELS: Record<KneeSignal, string> = {
  none: '无',
  mild: '轻微',
  sharp: '尖锐'
}

const KNEE_SIGNAL_SET = new Set<string>(['none', 'mild', 'sharp'])

/** 膝信号：非法/空 → null（= 没记录，不是「无」） */
export function parseKneeSignal(value: unknown): KneeSignal | null {
  return typeof value === 'string' && KNEE_SIGNAL_SET.has(value) ? (value as KneeSignal) : null
}

/** 解析打卡动作；逐项校验，不合法的那一项丢弃（不整体失败） */
export function parseWorkoutContent(raw: string): WorkoutItem[] {
  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch {
    return []
  }
  if (!Array.isArray(parsed)) return []

  const out: WorkoutItem[] = []
  for (const entry of parsed) {
    if (!entry || typeof entry !== 'object') continue
    const { name, weight, sets, reps } = entry as Record<string, unknown>
    if (typeof name !== 'string' || !name.trim()) continue
    if (typeof weight !== 'number' || !Number.isFinite(weight) || weight < 0) continue
    if (typeof sets !== 'number' || !Number.isInteger(sets) || sets < 1) continue
    if (typeof reps !== 'number' || !Number.isInteger(reps) || reps < 1) continue
    out.push({ name: name.trim(), weight, sets, reps })
  }
  return out
}

/**
 * 规范化打卡动作：与 parse 的区别是**修正而非丢弃**数值——
 * 重量负数归 0、组数与次数取整并夹到最小 1；空名称项仍然丢弃。
 */
export function normalizeWorkoutContent(input: WorkoutItem[] | undefined): WorkoutItem[] {
  if (!input) return []
  const out: WorkoutItem[] = []
  for (const entry of input) {
    const name = String(entry?.name ?? '').trim()
    if (!name) continue

    const rawWeight = Number(entry?.weight)
    const weight = Number.isFinite(rawWeight) && rawWeight > 0 ? rawWeight : 0

    const rawSets = Number(entry?.sets)
    const sets = Number.isFinite(rawSets) ? Math.max(1, Math.round(rawSets)) : 1

    const rawReps = Number(entry?.reps)
    const reps = Number.isFinite(rawReps) ? Math.max(1, Math.round(rawReps)) : 1

    out.push({ name, weight, sets, reps })
  }
  return out
}

export function workoutContentToJson(items: WorkoutItem[]): string {
  return JSON.stringify(normalizeWorkoutContent(items))
}
