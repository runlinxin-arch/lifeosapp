import { useRef, useState } from 'react'
import type { DayType, WorkoutPlan } from '@shared/types'
import { DAY_TYPE_LABELS, DAY_TYPE_ORDER, WEEKDAY_LABELS } from '@shared/fitnessContent'
import {
  DEFAULT_WEEK_TEMPLATE, KNEE_LOAD, KNEE_LOAD_LIMIT, allowedDayTypes, weekKneeWindows
} from '@shared/cycleRules'
import { useFitnessStore } from '../../stores/fitnessStore'

const inputCls = 'w-full bg-[var(--bg)] border border-[var(--border)] rounded px-2 py-1 text-xs outline-none focus:border-[var(--accent)]'
const selectCls = 'w-full bg-[var(--bg)] border rounded px-1 py-1 text-[10px] outline-none'

/**
 * 一周七格编排：每格 = 日类型下拉 + 内容说明。
 *
 * 日类型是负荷与热量的唯一真源，所以这一格不只是"填个字"：
 * 相邻两日合计 >130% 时当场标红，并列出这一天还允许的类型。
 * 界面拦住人，比让人记住 130% 可靠。
 */
export function PlanEditor({ plan }: { plan: WorkoutPlan }): JSX.Element {
  const updatePlan = useFitnessStore((s) => s.updatePlan)
  const removePlan = useFitnessStore((s) => s.removePlan)
  const [draft, setDraft] = useState<Record<string, string>>(plan.schedule)
  const [types, setTypes] = useState<Record<string, DayType>>(plan.day_types)
  const [nameDraft, setNameDraft] = useState(plan.name)

  // onBlur 若直接读 draft/nameDraft 会拿到上一次 render 的旧值（失焦时 React 未必已重渲染），
  // 导致"输入后立刻失焦"丢失最后一击。用 ref 存最新值，失焦保存永远不脏。
  const draftRef = useRef(draft)
  const nameRef = useRef(nameDraft)
  const typesRef = useRef(types)

  // 切换计划或外部数据更新时同步草稿
  const [lastPlanId, setLastPlanId] = useState(plan.id)
  if (lastPlanId !== plan.id) {
    setLastPlanId(plan.id)
    setDraft(plan.schedule)
    setTypes(plan.day_types)
    setNameDraft(plan.name)
    draftRef.current = plan.schedule
    typesRef.current = plan.day_types
    nameRef.current = plan.name
  }

  const saveSchedule = async (next: Record<string, string>): Promise<void> => {
    setDraft(next)
    draftRef.current = next
    await updatePlan(plan.id, { schedule: next })
  }

  const saveTypes = async (next: Record<string, DayType>): Promise<void> => {
    setTypes(next)
    typesRef.current = next
    await updatePlan(plan.id, { dayTypes: next })
  }

  const setDay = (key: string, value: string): void => {
    const next = { ...draftRef.current }
    if (value.trim()) next[key] = value
    else delete next[key]
    draftRef.current = next
    setDraft(next)
  }

  const setType = (key: string, value: string): void => {
    const next = { ...typesRef.current }
    if (value === '') delete next[key]
    else next[key] = value as DayType
    void saveTypes(next)
  }

  /** 一键补标：只给未标注的格子套默认模板，已有的一个都不动 */
  const fillMissing = (): void => {
    const next = { ...typesRef.current }
    for (const key of Object.keys(WEEKDAY_LABELS)) {
      if (!next[key]) next[key] = DEFAULT_WEEK_TEMPLATE[key]
    }
    void saveTypes(next)
  }

  const windows = weekKneeWindows(types)
  const overWindows = windows.filter((w) => w.verdict === 'over')
  const unknownCount = Object.keys(WEEKDAY_LABELS).filter((k) => !types[k]).length

  const overKeys = new Set<string>()
  for (const w of overWindows) { overKeys.add(w.days[0]); overKeys.add(w.days[1]) }

  return (
    <div className="bg-[var(--card)] border border-[var(--border)] rounded-lg p-3 mb-3">
      <div className="flex items-center gap-2 mb-2">
        <input
          value={nameDraft}
          onChange={(e) => { nameRef.current = e.target.value; setNameDraft(e.target.value) }}
          onBlur={() => { if (nameRef.current.trim() && nameRef.current !== plan.name) void updatePlan(plan.id, { name: nameRef.current }) }}
          onKeyDown={(e) => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur() }}
          className="flex-1 bg-transparent text-sm font-bold outline-none"
        />
        <button
          onClick={() => void removePlan(plan.id)}
          className="text-[10px] px-2 py-1 rounded bg-red-500/20 text-red-300"
        >删除计划</button>
      </div>

      <div className="flex items-center gap-2 mb-2">
        <div className="text-[10px] text-[var(--muted)]">
          先标类型（决定膝负荷与今天的热量档位），再写当天练什么
        </div>
        {unknownCount > 0 && (
          <button
            data-action="fill-day-types"
            onClick={fillMissing}
            className="ml-auto text-[10px] px-2 py-0.5 rounded"
            style={{ background: 'rgba(243,156,18,0.18)', color: '#f39c12' }}
          >补标 {unknownCount} 天</button>
        )}
      </div>

      <div className="grid grid-cols-7 gap-1.5">
        {Object.keys(WEEKDAY_LABELS).map((key) => {
          const type = types[key]
          const over = overKeys.has(key)
          return (
            <div key={key}>
              <div className="text-[10px] text-[var(--muted)] text-center mb-0.5">{WEEKDAY_LABELS[key]}</div>
              <select
                data-plan-day-type={key}
                value={type ?? ''}
                onChange={(e) => setType(key, e.target.value)}
                className={selectCls}
                style={over
                  ? { borderColor: '#e74c3c', color: '#e74c3c' }
                  : type
                    ? { borderColor: 'var(--border)' }
                    : { borderColor: '#f39c12', color: '#f39c12' }}
              >
                <option value="">未标注</option>
                {DAY_TYPE_ORDER.map((t) => (
                  <option key={t} value={t}>{DAY_TYPE_LABELS[t]}</option>
                ))}
              </select>
              <div className="text-[9px] text-center text-[var(--muted)] mt-0.5">
                {type ? `膝 ${KNEE_LOAD[type]}%` : '—'}
              </div>
              <input
                data-plan-day={key}
                value={draft[key] ?? ''}
                onChange={(e) => setDay(key, e.target.value)}
                onBlur={() => void saveSchedule(draftRef.current)}
                onKeyDown={(e) => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur() }}
                placeholder="—"
                className={`${inputCls} text-center mt-0.5`}
              />
            </div>
          )
        })}
      </div>

      {overWindows.length > 0 && (
        <div data-plan-load="over" className="mt-2 rounded border border-red-500/40 bg-red-500/10 p-2">
          {overWindows.map((w) => (
            <div key={w.days.join('-')} className="text-[10px] text-red-400">
              {WEEKDAY_LABELS[w.days[0]]}+{WEEKDAY_LABELS[w.days[1]]} = {w.total}% &gt; {KNEE_LOAD_LIMIT}%
              <span className="text-[var(--muted)] ml-1">
                （只能改成：{allowedDayTypes(types, w.days[0]).map((t) => DAY_TYPE_LABELS[t]).join(' / ') || '无'}）
              </span>
            </div>
          ))}
        </div>
      )}

      {unknownCount > 0 && overWindows.length === 0 && (
        <div data-plan-load="unknown" className="mt-2 text-[10px]" style={{ color: '#f39c12' }}>
          有 {unknownCount} 天没标类型。未标注不等于休息——48 小时窗口会判「未记录」，不判合规。
        </div>
      )}
    </div>
  )
}
