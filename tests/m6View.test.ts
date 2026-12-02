import { describe, it, expect } from 'vitest'
import type { BodyMetric, WorkoutFlag, WorkoutLog } from '../src/shared/types'
import { BREAKER_WINDOW_DAYS, breakerFromRecords } from '../src/shared/m6View'

const log = (over: Partial<WorkoutLog> & { date: string }): WorkoutLog => ({
  id: 1,
  plan_id: null,
  content: [],
  day_type: null,
  flags: [] as WorkoutFlag[],
  created_at: '2026-11-16 00:00:00',
  updated_at: '2026-11-16 00:00:00',
  ...over
})

const metric = (over: Partial<BodyMetric> & { date: string }): BodyMetric => ({
  id: 1,
  weight: 65,
  body_fat: null,
  waist_cm: null,
  jump_cm: null,
  knee_signal: null,
  created_at: '2026-11-16 00:00:00',
  updated_at: '2026-11-16 00:00:00',
  ...over
})

const TODAY = '2026-12-02'

describe('breakerFromRecords', () => {
  it('没有记录时不触发', () => {
    const r = breakerFromRecords([], [], TODAY)
    expect(r).toEqual({ hit: 0, triggered: false, reasons: [] })
  })

  it('R4：弹跳下降 + 后半程掉速 = 命中 2 项 → 触发', () => {
    const logs = [log({ date: '2026-11-25', day_type: 'full_court', flags: ['late_drop'] })]
    const metrics = [
      metric({ date: '2026-11-20', jump_cm: 48 }),
      metric({ date: '2026-11-27', jump_cm: 46.5 })
    ]
    const r = breakerFromRecords(logs, metrics, TODAY)
    expect(r.hit).toBe(2)
    expect(r.triggered).toBe(true)
    expect(r.reasons[0]).toContain('弹跳下降')
    expect(r.reasons[1]).toBe('全场后半程掉速')
  })

  it('窗口外的旧数据不参与判断', () => {
    const old = '2026-10-01'
    const metrics = [
      metric({ date: old, jump_cm: 55 }),
      metric({ date: '2026-11-27', jump_cm: 48 })
    ]
    // 只看窗口内一条 → 样本不足，不判下降
    expect(breakerFromRecords([], metrics, TODAY).hit).toBe(0)
  })

  it('弹跳只看窗口内的点，窗口边界含第一天', () => {
    const first = '2026-11-19' // TODAY - 13
    expect(BREAKER_WINDOW_DAYS).toBe(14)
    const metrics = [
      metric({ date: first, jump_cm: 48 }),
      metric({ date: TODAY, jump_cm: 47 })
    ]
    expect(breakerFromRecords([], metrics, TODAY).hit).toBe(1)
  })

  it('深蹲/硬拉名称命中才取重量（弹跳、卧推不算）', () => {
    const logs = [
      log({
        date: '2026-11-20',
        content: [
          { name: '卧推', weight: 80, sets: 3, reps: 8 },
          { name: '深蹲', weight: 100, sets: 3, reps: 5 }
        ]
      }),
      log({ date: '2026-11-27', content: [{ name: '深蹲', weight: 94, sets: 3, reps: 5 }] })
    ]
    const r = breakerFromRecords(logs, [], TODAY)
    expect(r.hit).toBe(1)
    expect(r.reasons[0]).toBe('深蹲/硬拉降 6%')
  })

  it('英文名与硬拉也能识别到', () => {
    const logs = [
      log({ date: '2026-11-20', content: [{ name: 'Deadlift', weight: 120, sets: 1, reps: 5 }] }),
      log({ date: '2026-11-27', content: [{ name: '罗马尼亚硬拉', weight: 100, sets: 3, reps: 8 }] })
    ]
    expect(breakerFromRecords(logs, [], TODAY).hit).toBe(1)
  })

  it('同一天多个下肢动作取最大值作代表', () => {
    const logs = [
      log({
        date: '2026-11-20',
        content: [
          { name: '深蹲', weight: 90, sets: 3, reps: 5 },
          { name: '硬拉', weight: 120, sets: 1, reps: 5 }
        ]
      }),
      log({ date: '2026-11-27', content: [{ name: '深蹲', weight: 95, sets: 3, reps: 5 }] })
    ]
    // 代表重量 120 → 95，降幅 >5%，命中
    const r = breakerFromRecords(logs, [], TODAY)
    expect(r.hit).toBe(1)
    expect(r.reasons[0]).toContain('深蹲/硬拉降 21%')
  })

  it('膝信号两次 mild（两周）算一项，单次不算', () => {
    const once = [metric({ date: '2026-11-20', knee_signal: 'mild' })]
    expect(breakerFromRecords([], once, TODAY).hit).toBe(0)

    const twice = [
      metric({ date: '2026-11-20', knee_signal: 'mild' }),
      metric({ date: '2026-11-27', knee_signal: 'mild' })
    ]
    const r = breakerFromRecords([], twice, TODAY)
    expect(r.hit).toBe(1)
    expect(r.reasons[0]).toBe('膝信号：连续两周钝痛')
  })

  it('flags 在窗口内聚合去重', () => {
    const logs = [
      log({ date: '2026-11-20', flags: ['late_drop'] }),
      log({ date: '2026-11-27', flags: ['late_drop', 'strength_drop'] })
    ]
    // late_drop 一项 + strength_drop 一项（无重量数据时用勾选）
    const r = breakerFromRecords(logs, [], TODAY)
    expect(r.hit).toBe(2)
    expect(r.triggered).toBe(true)
  })
})
