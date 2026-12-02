import type { BodyMetric, KneeSignal, WorkoutFlag, WorkoutLog } from './types'
import { addDays } from './dates'
import { circuitBreaker, type BreakerResult } from './cycleRules'

/**
 * 把「记录」翻译成熔断的输入。
 *
 * 这里只做取值与对齐（谁算近两周、哪条算深蹲），判断本身在 cycleRules.circuitBreaker。
 * 之所以拆开：判断要能脱离界面单测，取值要能脱离判断换数据源。
 */

/** 熔断看的是最近两周 */
export const BREAKER_WINDOW_DAYS = 14

/** 名称命中即视为下肢大重量动作（用于取深蹲/硬拉的代表重量） */
const LIFT_RE = /深蹲|硬拉|squat|deadlift/i

function inWindow(date: string, from: string, to: string): boolean {
  return date >= from && date <= to
}

export function breakerFromRecords(
  logs: WorkoutLog[],
  metrics: BodyMetric[],
  today: string
): BreakerResult {
  const from = addDays(today, -(BREAKER_WINDOW_DAYS - 1))

  const inRange = metrics
    .filter((m) => inWindow(m.date, from, today))
    .sort((a, b) => a.date.localeCompare(b.date))

  const jumpCm = inRange
    .filter((m) => m.jump_cm !== null && Number.isFinite(m.jump_cm))
    .map((m) => m.jump_cm as number)

  const kneeSignals = inRange
    .filter((m) => m.knee_signal !== null)
    .map((m) => m.knee_signal as KneeSignal)

  const flags: WorkoutFlag[] = []
  for (const log of logs) {
    if (!inWindow(log.date, from, today)) continue
    for (const f of log.flags) if (!flags.includes(f)) flags.push(f)
  }

  // 每天取最大一次下肢大重量动作作为代表，按日期升序
  const liftByDate = new Map<string, number>()
  for (const log of logs) {
    if (!inWindow(log.date, from, today)) continue
    for (const item of log.content) {
      if (!LIFT_RE.test(item.name) || item.weight <= 0) continue
      const cur = liftByDate.get(log.date) ?? 0
      if (item.weight > cur) liftByDate.set(log.date, item.weight)
    }
  }
  const liftKg = [...liftByDate.entries()].sort((a, b) => a[0].localeCompare(b[0])).map(([, w]) => w)

  return circuitBreaker({ jumpCm, liftKg, flags, kneeSignals })
}
