import { useEffect, useMemo } from 'react'
import type { BodyMetric, DayType, WorkoutLog, WorkoutPlan } from '@shared/types'
import { addDays, formatCn } from '@shared/dates'
import {
  BREAKER_DEFICIT_KCAL, cycleProgress, weekKneeWindows, weekTypes, weeklyDeficit
} from '@shared/cycleRules'
import { breakerFromRecords } from '@shared/m6View'
import { useCycleStore } from '../../stores/cycleStore'
import { useToday } from '../../hooks/useToday'
import { useModuleColors } from '../../hooks/useModuleColors'

const fmtKcal = (n: number): string => Math.round(n).toLocaleString()

/**
 * 周期条：第 N/9 周 · 检查点倒计时 · 本周缺口 · 熔断提示。
 *
 * 熔断只提示，不自动改任何数值：改档位必须是一次显式操作并留检查点记录。
 */
export function CycleBar({
  plan, logs, metrics
}: { plan: WorkoutPlan | null; logs: WorkoutLog[]; metrics: BodyMetric[] }): JSX.Element {
  const today = useToday()
  const mc = useModuleColors()
  const { cycles, activeId, checks, loading, error, clearError, load, create } = useCycleStore()

  useEffect(() => { void load(today) }, [load, today])

  const cycle = cycles.find((c) => c.id === activeId) ?? null
  const progress = cycle ? cycleProgress(cycle, today) : null

  const types = useMemo<Record<string, DayType>>(() => plan?.day_types ?? {}, [plan])
  const week = weekTypes(types)
  const unknownDays = week.filter((t) => t === null).length
  const deficit = unknownDays === 0 ? weeklyDeficit(week as DayType[]) : null
  const windows = weekKneeWindows(types)
  const overCount = windows.filter((w) => w.verdict === 'over').length

  const breaker = useMemo(() => breakerFromRecords(logs, metrics, today), [logs, metrics, today])

  const lastCheck = checks[checks.length - 1] ?? null

  const startCycle = async (): Promise<void> => {
    await create({
      name: `周期${String(cycles.length + 1).padStart(2, '0')}`,
      startDate: today,
      endDate: addDays(today, 9 * 7 - 1),
      goalBodyFat: 12
    })
  }

  return (
    <div className="bg-[var(--card)] border border-[var(--border)] rounded-lg p-3 mb-3" data-cycle-bar>
      <div className="flex items-center gap-2 flex-wrap">
        <span className="text-sm font-bold">🎯 周期</span>

        {!cycle && !loading && (
          <>
            <span className="text-[10px] text-[var(--muted)]">还没有周期——目标区不套默认值</span>
            <button
              data-action="create-cycle"
              onClick={() => void startCycle()}
              className="ml-auto text-[10px] px-2 py-1 rounded text-white"
              style={{ background: mc.fitness }}
            >新建 9 周周期</button>
          </>
        )}

        {progress && (
          <>
            <span data-cycle-week={`${progress.weekNo}/${progress.totalWeeks}`} className="text-xs font-bold">
              第 {progress.weekNo}/{progress.totalWeeks} 周
            </span>
            <span className="text-[10px] text-[var(--muted)]">
              {formatCn(cycle!.start_date)} → {formatCn(cycle!.end_date)}
            </span>
            {progress.nextCheckpoint !== null && progress.daysToCheckpoint !== null && (
              <span data-cycle-checkpoint={`W${progress.nextCheckpoint}`} className="text-[10px] px-2 py-0.5 rounded bg-[var(--border)]">
                检查点 W{progress.nextCheckpoint}
                {progress.daysToCheckpoint === 0 ? '·就是今天' : `·还有 ${progress.daysToCheckpoint} 天`}
              </span>
            )}
            {progress.ended && (
              <span className="text-[10px] px-2 py-0.5 rounded" style={{ background: 'rgba(243,156,18,0.18)', color: '#f39c12' }}>
                周期已结束
              </span>
            )}
          </>
        )}

        {/* 计划违规时不显示缺口：合规之前这个数字不该被拿来当行动依据 */}
        {deficit && overCount === 0 && (
          <span data-cycle-deficit={deficit.kcal} className="text-[10px] ml-auto">
            本周缺口 <b>{fmtKcal(deficit.kcal)}</b> kcal
            <span className="text-[var(--muted)]">
              {' '}· 日均 {fmtKcal(deficit.avgIntake)} · {deficit.kgPerWeek.toFixed(2)} kg/周
            </span>
          </span>
        )}
      </div>

      {!deficit && (
        <div data-cycle-deficit="unknown" className="text-[10px] mt-1" style={{ color: '#f39c12' }}>
          有 {unknownDays} 天没标日类型，算不出本周缺口。缺口只在七类都标了之后才有意义。
        </div>
      )}

      {overCount > 0 && (
        <div data-cycle-load="over" className="text-[10px] mt-1" style={{ color: '#e74c3c' }}>
          有 {overCount} 个 48h 窗口超 130%——先把计划改合规，再谈缺口。
        </div>
      )}

      {breaker.triggered && (
        <div data-cycle-breaker="hit" className="mt-2 rounded border border-red-500/40 bg-red-500/10 p-2">
          <div className="text-[10px] font-bold text-red-400">熔断提示：命中 {breaker.hit} 项</div>
          {breaker.reasons.filter((r) => !r.includes('缺口收窄')).map((r, i) => (
            <div key={i} className="text-[10px] text-[var(--muted)]">· {r}</div>
          ))}
          <div className="text-[10px] mt-1" style={{ color: '#f39c12' }}>
            建议：缺口收窄至 {BREAKER_DEFICIT_KCAL} kcal/日、周期顺延 2 周。
            <b>不会自动改</b>——要改请手动编辑周期，并留一条检查点记录。
          </div>
        </div>
      )}

      {lastCheck && (
        <div className="text-[9px] text-[var(--muted)] mt-1">
          最近检查点：W{lastCheck.week_no} · {lastCheck.kind}
          {lastCheck.value !== null ? ` = ${lastCheck.value}` : ''}
          {lastCheck.note ? ` · ${lastCheck.note}` : ''}
        </div>
      )}

      {error && (
        <div className="flex items-center gap-2 text-[10px] text-red-300 mt-1">
          <span className="flex-1">{error}</span>
          <button onClick={clearError} className="text-[var(--muted)]">✕</button>
        </div>
      )}
    </div>
  )
}
