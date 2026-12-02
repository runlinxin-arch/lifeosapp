import { useMemo } from 'react'
import type { BodyMetric, Meal, WorkoutLog, WorkoutPlan } from '@shared/types'
import { totalVolume, workoutCount, workoutStreak } from '@shared/fitnessStats'
import { weekDays } from '@shared/layout'
import { dayNutrition } from '@shared/dietStats'
import { PROTEIN_FLOOR_G, rollingMean, weekTypes } from '@shared/cycleRules'
import { formatCn } from '@shared/dates'
import { useToday } from '../../hooks/useToday'
import { useModuleColors } from '../../hooks/useModuleColors'

const DAY_LABEL = ['一', '二', '三', '四', '五', '六', '日']

interface WeeklyStatsProps {
  logs: WorkoutLog[]
  plan: WorkoutPlan | null
  meals: Meal[]
  metrics: BodyMetric[]
}

/**
 * 本周统计：训练次数 / 总容量 / 连续打卡 + 完成率 / 蛋白达标天数 / 周均重采样数。
 *
 * 后三项是 M6 的验收指标：它们回答的是「计划被执行了吗、蛋白够了吗、数据够不够判」，
 * 而不是「练得爽不爽」。
 */
export function WeeklyStats({ logs, plan, meals, metrics }: WeeklyStatsProps): JSX.Element {
  const today = useToday()
  const mc = useModuleColors()
  const days = weekDays(today)

  const stats = useMemo(() => {
    const weekLogs = logs.filter((l) => l.date >= days[0] && l.date <= days[6])
    const trainedDates = new Set(weekLogs.map((l) => l.date))

    // 计划天数：本周有类型且不是休息的天数
    const planned = plan
      ? weekTypes(plan.day_types).filter((t) => t !== null && t !== 'rest').length
      : 0
    const donePlannedDays = plan
      ? ['1', '2', '3', '4', '5', '6', '7'].filter((k) => {
          const t = plan.day_types[k]
          if (!t || t === 'rest') return false
          const date = days[Number(k) - 1]
          return date ? trainedDates.has(date) : false
        }).length
      : 0

    const proteinDays = days.filter((d) => dayNutrition(meals, d).protein >= PROTEIN_FLOOR_G).length

    const weekWeight = rollingMean(
      metrics.map((m) => ({ date: m.date, weight: m.weight })),
      today,
      7
    )

    return {
      count: workoutCount(logs, days[0], days[6]),
      volume: totalVolume(logs, days[0], days[6]),
      streak: workoutStreak(logs, today),
      planned,
      donePlannedDays,
      proteinDays,
      weightSamples: weekWeight.samples,
      weekMean: weekWeight.mean
    }
  }, [logs, plan, meals, metrics, days, today])

  const trainedDays = useMemo(() => new Set(logs.map((l) => l.date)), [logs])
  const completion = stats.planned > 0 ? `${stats.donePlannedDays}/${stats.planned}` : '—'

  return (
    <div className="bg-[var(--card)] border border-[var(--border)] rounded-lg p-3">
      <div className="text-sm font-bold mb-2">📊 本周统计</div>

      <div className="grid grid-cols-3 gap-2 mb-3">
        <div>
          <div className="text-[10px] text-[var(--muted)]">训练次数</div>
          <div className="text-lg font-bold" style={{ color: mc.fitness }} data-stat-count={stats.count}>
            {stats.count}
          </div>
        </div>
        <div>
          <div className="text-[10px] text-[var(--muted)]">总容量</div>
          <div className="text-lg font-bold" data-stat-volume={stats.volume}>
            {stats.volume.toLocaleString()}
            <span className="text-[10px] text-[var(--muted)] ml-0.5">kg</span>
          </div>
        </div>
        <div>
          <div className="text-[10px] text-[var(--muted)]">连续打卡</div>
          <div className="text-lg font-bold" data-stat-streak={stats.streak}>
            {stats.streak > 0 ? `🔥 ${stats.streak}` : '—'}
          </div>
        </div>
      </div>

      <div className="grid grid-cols-3 gap-2 mb-3 pt-2 border-t border-[var(--border)]">
        <div>
          <div className="text-[10px] text-[var(--muted)]">完成率</div>
          <div className="text-xs font-bold" data-stat-completion={completion}>
            {completion}
            {stats.planned > 0 && <span className="text-[9px] text-[var(--muted)] ml-0.5">天</span>}
          </div>
        </div>
        <div>
          <div className="text-[10px] text-[var(--muted)]">蛋白达标</div>
          <div
            className="text-xs font-bold"
            data-stat-protein-days={stats.proteinDays}
            style={{ color: stats.proteinDays >= 4 ? 'var(--text)' : '#f39c12' }}
          >
            {stats.proteinDays}/7
          </div>
        </div>
        <div>
          <div className="text-[10px] text-[var(--muted)]">周均重采样</div>
          <div className="text-xs font-bold" data-stat-weight-samples={stats.weightSamples}>
            {stats.weightSamples}/7
            {stats.weekMean !== null && (
              <span className="text-[9px] text-[var(--muted)] ml-0.5">{stats.weekMean}kg</span>
            )}
          </div>
        </div>
      </div>

      <div className="flex gap-1">
        {days.map((d, i) => {
          const trained = trainedDays.has(d)
          const isToday = d === today
          return (
            <div key={d} className="flex-1 text-center">
              <div className="text-[9px] text-[var(--muted)] mb-0.5">周{DAY_LABEL[i]}</div>
              <div
                className="h-6 rounded flex items-center justify-center text-[9px]"
                style={{
                  background: trained ? '#e74c3c' : 'var(--border)',
                  color: trained ? '#fff' : 'var(--muted)',
                  outline: isToday ? '1px solid var(--accent)' : 'none'
                }}
                title={`${formatCn(d)}${trained ? ' · 已训练' : ''}`}
              >{trained ? '✓' : ''}</div>
            </div>
          )
        })}
      </div>
    </div>
  )
}
