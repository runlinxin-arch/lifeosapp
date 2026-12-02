import { useEffect, useRef, useState } from 'react'
import type { BodyMetric, KneeSignal } from '@shared/types'
import { latestMetric, linePath, toSvgPoints } from '@shared/fitnessStats'
import { KNEE_SIGNAL_LABELS } from '@shared/fitnessContent'
import { rollingMean } from '@shared/cycleRules'
import { useFitnessStore } from '../../stores/fitnessStore'
import { useToday } from '../../hooks/useToday'
import { todayStr } from '@shared/dates'

const H = 120
const FAT_H = 64
const PAD = 8
const WEIGHT_COLOR = '#e74c3c'
const FAT_COLOR = '#f39c12'
const WAIST_COLOR = '#3498db'
const JUMP_COLOR = '#2ecc71'

type TrendKey = 'weight' | 'waist' | 'jump'

const TREND_LABEL: Record<TrendKey, string> = {
  weight: '体重 (kg)',
  waist: '腰围 (cm)',
  jump: '弹跳 (cm)'
}

const TREND_COLOR: Record<TrendKey, string> = {
  weight: WEIGHT_COLOR,
  waist: WAIST_COLOR,
  jump: JUMP_COLOR
}

const valueOf = (m: BodyMetric, key: TrendKey): number | null =>
  key === 'weight' ? m.weight : key === 'waist' ? m.waist_cm : m.jump_cm

/**
 * 身体数据趋势：体重 / 腰围 / 弹跳可切换。
 *
 * 体脂 ±3% 误差下不可判，所以主判据是腰围 + 周均重；体脂只作参考曲线。
 * 周均重显示采样数（n/7）——样本不足就不显示均值，不给假数字。
 */
export function BodyTrend(): JSX.Element {
  const metrics = useFitnessStore((s) => s.metrics)
  const saveMetric = useFitnessStore((s) => s.saveMetric)
  const today = useToday()

  const [trend, setTrend] = useState<TrendKey>('weight')
  const [open, setOpen] = useState(false)
  const [date, setDate] = useState(todayStr())
  const [weight, setWeight] = useState('')
  const [bodyFat, setBodyFat] = useState('')
  const [waist, setWaist] = useState('')
  const [jump, setJump] = useState('')
  const [knee, setKnee] = useState('')
  // 图表按容器实际宽度绘制，避免固定 viewBox 被等比缩放后两侧留白
  const boxRef = useRef<HTMLDivElement>(null)
  const [chartW, setChartW] = useState(320)
  useEffect(() => {
    const el = boxRef.current
    if (!el) return
    const apply = (): void => setChartW(Math.max(160, Math.round(el.clientWidth)))
    apply()
    const ro = new ResizeObserver(apply)
    ro.observe(el)
    return () => ro.disconnect()
  }, [])

  const latest = latestMetric(metrics)
  const prev = metrics.length >= 2 ? metrics[metrics.length - 2] : null
  const delta = latest && prev ? +(latest.weight - prev.weight).toFixed(1) : null

  const weekWeight = rollingMean(
    metrics.map((m) => ({ date: m.date, weight: m.weight })),
    today,
    7
  )

  const rows = metrics
    .map((m) => ({ date: m.date, value: valueOf(m, trend) }))
    .filter((r): r is { date: string; value: number } => r.value !== null)
  const pts = toSvgPoints(rows, chartW, H, PAD)

  const fatRows = metrics.filter((m) => m.body_fat !== null)
  const fatPts = toSvgPoints(fatRows.map((m) => ({ date: m.date, value: m.body_fat as number })), chartW, FAT_H, PAD)

  const openDialog = (): void => {
    setDate(todayStr())
    setWeight(latest ? String(latest.weight) : '')
    setBodyFat(latest?.body_fat != null ? String(latest.body_fat) : '')
    setWaist(latest?.waist_cm != null ? String(latest.waist_cm) : '')
    setJump(latest?.jump_cm != null ? String(latest.jump_cm) : '')
    setKnee(latest?.knee_signal ?? '')
    setOpen(true)
  }

  const numOrNull = (s: string): number | null => (s.trim() === '' ? null : Number(s))

  const submit = async (): Promise<void> => {
    const w = Number(weight)
    if (!Number.isFinite(w) || w <= 0) return
    const ok = await saveMetric({
      date,
      weight: w,
      bodyFat: numOrNull(bodyFat),
      waistCm: numOrNull(waist),
      jumpCm: numOrNull(jump),
      kneeSignal: knee === '' ? null : (knee as KneeSignal)
    })
    if (ok) setOpen(false)
  }

  return (
    <div className="bg-[var(--card)] border border-[var(--border)] rounded-lg p-3">
      <div className="flex items-center gap-2 mb-2">
        <span className="text-sm font-bold">📉 身体数据</span>
        <button
          data-action="record-metric"
          onClick={openDialog}
          className="ml-auto text-[10px] px-2 py-1 rounded text-white"
          style={{ background: WEIGHT_COLOR }}
        >记录</button>
      </div>

      {latest && (
        <div className="flex items-center gap-3 text-xs mb-1 flex-wrap">
          <span>最新 <b>{latest.weight}</b> kg</span>
          {latest.body_fat != null && <span className="text-[var(--muted)]">体脂 {latest.body_fat}%</span>}
          {latest.waist_cm != null && <span className="text-[var(--muted)]">腰围 {latest.waist_cm}cm</span>}
          {latest.jump_cm != null && <span className="text-[var(--muted)]">弹跳 {latest.jump_cm}cm</span>}
          {delta !== null && (
            <span className={delta > 0 ? 'text-red-300' : delta < 0 ? 'text-green-300' : 'text-[var(--muted)]'}>
              {delta > 0 ? '↑' : delta < 0 ? '↓' : '—'} {Math.abs(delta)} kg
            </span>
          )}
        </div>
      )}

      <div className="text-[9px] text-[var(--muted)] mb-2" data-week-mean={weekWeight.mean ?? 'null'}>
        周均重（{weekWeight.samples}/7 采样）
        {weekWeight.mean !== null ? `：${weekWeight.mean} kg` : '——样本不足 3 天，不给均值'}
      </div>

      <div className="flex items-center gap-1 mb-2">
        {(['weight', 'waist', 'jump'] as TrendKey[]).map((k) => (
          <button
            key={k}
            data-action={`trend-${k}`}
            onClick={() => setTrend(k)}
            className="text-[9px] px-2 py-0.5 rounded"
            style={{
              background: trend === k ? TREND_COLOR[k] : 'var(--border)',
              color: trend === k ? '#fff' : 'var(--muted)'
            }}
          >{TREND_LABEL[k]}</button>
        ))}
      </div>

      <div ref={boxRef} data-chart-box="true">
      {rows.length < 2 ? (
        <div className="text-[10px] text-[var(--muted)] py-6 text-center">
          {TREND_LABEL[trend]} 至少记录两天才能画出趋势（当前 {rows.length} 天）
        </div>
      ) : (
        <>
          <svg width={chartW} height={H} viewBox={`0 0 ${chartW} ${H}`} className="block" data-chart={`body-${trend}`}>
            <path d={linePath(pts)} fill="none" stroke={TREND_COLOR[trend]} strokeWidth={1.5} />
            {pts.map((p, i) => (
              <circle key={i} cx={p.x} cy={p.y} r={2} fill={TREND_COLOR[trend]} />
            ))}
          </svg>

          {fatPts.length >= 2 && (
            <>
              <div className="flex items-center gap-2 mt-2 mb-1 text-[9px] text-[var(--muted)]">
                <span className="flex items-center gap-1">
                  <span className="inline-block w-3 h-0.5" style={{ background: FAT_COLOR }} /> 体脂 (%) · 参考值
                </span>
              </div>
              <svg width={chartW} height={FAT_H} viewBox={`0 0 ${chartW} ${FAT_H}`} className="block" data-chart="body-fat">
                <path d={linePath(fatPts)} fill="none" stroke={FAT_COLOR} strokeWidth={1.2} strokeDasharray="4 3" />
                {fatPts.map((p, i) => (
                  <circle key={`f${i}`} cx={p.x} cy={p.y} r={1.5} fill={FAT_COLOR} />
                ))}
              </svg>
            </>
          )}
        </>
      )}
      </div>

      <div className="mt-1 flex items-center justify-end text-[9px] text-[var(--muted)]">
        <span>{metrics.length} 天记录</span>
      </div>

      {open && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50" onClick={() => setOpen(false)}>
          <div className="w-[360px] bg-[var(--card)] border border-[var(--border)] rounded-xl p-4" onClick={(e) => e.stopPropagation()}>
            <div className="flex items-center mb-3">
              <span className="text-sm font-bold">记录身体数据</span>
              <button onClick={() => setOpen(false)} className="ml-auto text-[var(--muted)]">✕</button>
            </div>
            <div className="flex items-center gap-2 mb-2 text-xs">
              <span className="w-14 text-[var(--muted)]">日期</span>
              <input
                type="date" value={date} onChange={(e) => setDate(e.target.value)}
                className="flex-1 bg-[var(--bg)] border border-[var(--border)] rounded px-2 py-1 outline-none"
              />
            </div>
            <div className="flex items-center gap-2 mb-2 text-xs">
              <span className="w-14 text-[var(--muted)]">体重 kg</span>
              <input
                data-metric-weight
                type="number" step={0.1} value={weight} onChange={(e) => setWeight(e.target.value)}
                className="flex-1 bg-[var(--bg)] border border-[var(--border)] rounded px-2 py-1 outline-none"
              />
            </div>
            <div className="flex items-center gap-2 mb-2 text-xs">
              <span className="w-14 text-[var(--muted)]">体脂 %</span>
              <input
                data-metric-fat
                type="number" step={0.1} value={bodyFat} onChange={(e) => setBodyFat(e.target.value)}
                placeholder="可留空（±3% 不可判，只作参考）"
                className="flex-1 bg-[var(--bg)] border border-[var(--border)] rounded px-2 py-1 outline-none"
              />
            </div>
            <div className="flex items-center gap-2 mb-2 text-xs">
              <span className="w-14 text-[var(--muted)]">腰围 cm</span>
              <input
                data-metric-waist
                type="number" step={0.1} value={waist} onChange={(e) => setWaist(e.target.value)}
                placeholder="晨起，肚脐水平"
                className="flex-1 bg-[var(--bg)] border border-[var(--border)] rounded px-2 py-1 outline-none"
              />
            </div>
            <div className="flex items-center gap-2 mb-2 text-xs">
              <span className="w-14 text-[var(--muted)]">弹跳 cm</span>
              <input
                data-metric-jump
                type="number" step={0.1} value={jump} onChange={(e) => setJump(e.target.value)}
                placeholder="可留空"
                className="flex-1 bg-[var(--bg)] border border-[var(--border)] rounded px-2 py-1 outline-none"
              />
            </div>
            <div className="flex items-center gap-2 mb-3 text-xs">
              <span className="w-14 text-[var(--muted)]">膝信号</span>
              <select
                data-metric-knee
                value={knee}
                onChange={(e) => setKnee(e.target.value)}
                className="flex-1 bg-[var(--bg)] border border-[var(--border)] rounded px-2 py-1 outline-none"
              >
                <option value="">未记录</option>
                {(['none', 'mild', 'sharp'] as KneeSignal[]).map((k) => (
                  <option key={k} value={k}>{KNEE_SIGNAL_LABELS[k]}</option>
                ))}
              </select>
            </div>
            <div className="text-[9px] text-[var(--muted)] mb-2">同一天再次保存会覆盖当天记录的**全部**字段</div>
            <div className="flex justify-end gap-2">
              <button onClick={() => setOpen(false)} className="text-xs px-3 py-1.5 rounded bg-[var(--border)]">取消</button>
              <button
                data-action="submit-metric"
                onClick={() => void submit()}
                className="text-xs px-4 py-1.5 rounded text-white"
                style={{ background: WEIGHT_COLOR }}
              >保存</button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
