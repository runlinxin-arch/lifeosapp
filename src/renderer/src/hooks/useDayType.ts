import type { DayType } from '@shared/types'
import { dayTypeForDate } from '@shared/cycleRules'
import { useFitnessStore } from '../stores/fitnessStore'

export interface DayTypeInfo {
  type: DayType | null
  /**
   * log = 当天实际打卡
   * plan = 没打卡，用计划兜底（对外要标「按计划」）
   * none = 都没有，未标注
   */
  source: 'log' | 'plan' | 'none'
}

/**
 * 某一天的日类型。
 *
 * 规则引擎只吃实际记录；没实际且有计划才用计划兜底。
 * 两者都没有时返回 null——**不猜、也不当成休息**。
 */
export function useDayType(date: string): DayTypeInfo {
  const plans = useFitnessStore((s) => s.plans)
  const selectedPlanId = useFitnessStore((s) => s.selectedPlanId)
  const logs = useFitnessStore((s) => s.logs)

  const log = logs.find((l) => l.date === date)
  if (log?.day_type) return { type: log.day_type, source: 'log' }

  const plan = plans.find((p) => p.id === selectedPlanId) ?? plans[0] ?? null
  const planned = plan ? dayTypeForDate(plan.day_types, date) : null
  return planned ? { type: planned, source: 'plan' } : { type: null, source: 'none' }
}
