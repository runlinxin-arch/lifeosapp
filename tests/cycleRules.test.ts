import { describe, it, expect } from 'vitest'
import {
  KNEE_LOAD, KNEE_LOAD_LIMIT, kneeLoad48h, allowedDayTypes, weekTypes, weekKneeWindows,
  DEFAULT_WEEK_TEMPLATE,
  calorieTarget, dailyDeficit, weeklyDeficit, intakeGap,
  MAINTENANCE_KCAL, PROTEIN_FLOOR_G, FAT_FLOOR_G, KCAL_PER_KG,
  rollingMean, circuitBreaker, BREAKER_DEFICIT_KCAL, BREAKER_DELAY_WEEKS,
  cycleProgress, delayEndDate, isoWeekdayKey, dayTypeForDate, CHECKPOINT_WEEKS,
  loadVerdictLabel
} from '../src/shared/cycleRules'
import { DAY_TYPE_ORDER, DAY_TYPE_LABELS } from '../src/shared/fitnessContent'
import type { DayType } from '../src/shared/types'

const week = (types: (DayType | null)[]) =>
  types.map((type, i) => ({ date: `2026-11-${16 + i}`, type }))

const DEFAULT_WEEK: DayType[] = weekTypes(DEFAULT_WEEK_TEMPLATE) as DayType[]

describe('膝负荷表', () => {
  it('七类都有负荷，且只有休息是 0', () => {
    for (const t of DAY_TYPE_ORDER) expect(KNEE_LOAD[t]).toBeGreaterThanOrEqual(0)
    expect(KNEE_LOAD.rest).toBe(0)
    expect(KNEE_LOAD.full_court).toBe(100)
    expect(KNEE_LOAD.lower_strength).toBe(60)
    expect(KNEE_LOAD.tech).toBe(50)
  })
  it('上限是 130', () => {
    expect(KNEE_LOAD_LIMIT).toBe(130)
  })
})

describe('kneeLoad48h', () => {
  it('默认模板六组窗口逐一等于 PRD §5.2', () => {
    const windows = kneeLoad48h(week(DEFAULT_WEEK))
    expect(windows).toHaveLength(6)
    expect(windows.map((w) => w.total)).toEqual([80, 110, 90, 60, 130, 100])
    expect(windows.every((w) => w.verdict === 'ok')).toBe(true)
  })

  it('窗口合计正好 130 判 ok（规则是 ≤）', () => {
    const windows = kneeLoad48h(week(['pregame', 'full_court']))
    expect(windows[0].total).toBe(130)
    expect(windows[0].verdict).toBe('ok')
  })

  it('周五升成技术训练：五+六 = 150 → over', () => {
    const bad = [...DEFAULT_WEEK]
    bad[4] = 'tech' // 周五
    const windows = kneeLoad48h(week(bad))
    const fiveSix = windows[4]
    expect(fiveSix.total).toBe(150)
    expect(fiveSix.verdict).toBe('over')
    expect(loadVerdictLabel(fiveSix.verdict)).toBe('超配额')
  })

  it('窗口含 unknown → 判 unknown，既不报 over 也不报 ok，且不计入合计', () => {
    const days = week(['full_court', null])
    const [w] = kneeLoad48h(days)
    expect(w.total).toBe(100)
    expect(w.unknownDays).toBe(1)
    expect(w.verdict).toBe('unknown')
    expect(loadVerdictLabel(w.verdict)).toBe('未记录')
  })

  it('unknown 不会被当成 0% 让规则自我通过', () => {
    // 若把 unknown 当 0%，150 的违规排法会「通过」；这里必须仍是 unknown
    const days = week(['full_court', null, 'tech'])
    const windows = kneeLoad48h(days)
    expect(windows.map((w) => w.verdict)).toEqual(['unknown', 'unknown'])
  })

  it('两日都 unknown 时 unknownDays = 2', () => {
    const [w] = kneeLoad48h(week([null, null]))
    expect(w.unknownDays).toBe(2)
    expect(w.total).toBe(0)
    expect(w.verdict).toBe('unknown')
  })

  it('单日或空输入没有窗口', () => {
    expect(kneeLoad48h([])).toEqual([])
    expect(kneeLoad48h(week(['tech']))).toEqual([])
  })
})

describe('allowedDayTypes', () => {
  it('默认模板下周五只允许膝负荷 ≤30 的类型', () => {
    // 周四 30 + 周六 100：自身必须 ≤30
    expect(allowedDayTypes(DEFAULT_WEEK_TEMPLATE, '5')).toEqual(['upper', 'easy_run', 'pregame', 'rest'])
  })

  it('周末无邻日时只受前一日约束', () => {
    // 周日无次日邻日（周期末尾），只有周六约束：自身 ≤30
    expect(allowedDayTypes(DEFAULT_WEEK_TEMPLATE, '7')).toEqual(['upper', 'easy_run', 'pregame', 'rest'])
  })

  it('周一无前一邻日时只受次日约束', () => {
    // 周二 50：自身 ≤80
    expect(allowedDayTypes(DEFAULT_WEEK_TEMPLATE, '1')).toEqual(
      DAY_TYPE_ORDER.filter((t) => KNEE_LOAD[t] + KNEE_LOAD.tech <= KNEE_LOAD_LIMIT)
    )
  })

  it('非法星期返回空数组', () => {
    expect(allowedDayTypes(DEFAULT_WEEK_TEMPLATE, '0')).toEqual([])
    expect(allowedDayTypes(DEFAULT_WEEK_TEMPLATE, '8')).toEqual([])
    expect(allowedDayTypes(DEFAULT_WEEK_TEMPLATE, 'x')).toEqual([])
  })

  it('空周表下七类全都允许', () => {
    expect(allowedDayTypes({}, '3')).toEqual(DAY_TYPE_ORDER)
  })
})

describe('热量档位（逐档验算）', () => {
  const expected: Record<string, { kcal: number; carbs: number }> = {
    full_court: { kcal: 2750, carbs: 440 },
    lower_strength: { kcal: 2750, carbs: 440 },
    pregame: { kcal: 2500, carbs: 378 },
    tech: { kcal: 2400, carbs: 353 },
    upper: { kcal: 2400, carbs: 353 },
    easy_run: { kcal: 2280, carbs: 323 },
    rest: { kcal: 2280, carbs: 323 }
  }

  it('每档 kcal / 蛋白 / 脂肪 / 碳水与 PRD 一致', () => {
    for (const t of DAY_TYPE_ORDER) {
      const target = calorieTarget(t)
      expect(target.kcal).toBe(expected[t].kcal)
      expect(target.protein).toBe(PROTEIN_FLOOR_G)
      expect(target.fat).toBe(FAT_FLOOR_G)
      expect(target.carbs).toBe(expected[t].carbs)
    }
  })

  it('每档宏量合计误差 ≤ 2 kcal', () => {
    for (const t of DAY_TYPE_ORDER) {
      const { kcal, protein, fat, carbs } = calorieTarget(t)
      const sum = protein * 4 + fat * 9 + carbs * 4
      expect(Math.abs(sum - kcal)).toBeLessThanOrEqual(2)
    }
  })

  it('蛋白 130g 与脂肪 52g 是每日下限', () => {
    expect(PROTEIN_FLOOR_G).toBe(130)
    expect(FAT_FLOOR_G).toBe(52)
    expect(PROTEIN_FLOOR_G * 4).toBe(520)
    expect(FAT_FLOOR_G * 9).toBe(468)
  })

  it('每日缺口：全场/下肢 0，赛前 250，技术/上肢 350，跑/休息 470', () => {
    expect(dailyDeficit('full_court')).toBe(0)
    expect(dailyDeficit('lower_strength')).toBe(0)
    expect(dailyDeficit('pregame')).toBe(250)
    expect(dailyDeficit('tech')).toBe(350)
    expect(dailyDeficit('upper')).toBe(350)
    expect(dailyDeficit('easy_run')).toBe(470)
    expect(dailyDeficit('rest')).toBe(470)
  })

  it('每档都有中文名（界面下拉不留空白项）', () => {
    for (const t of DAY_TYPE_ORDER) expect(DAY_TYPE_LABELS[t]).toBeTruthy()
  })
})

describe('weeklyDeficit', () => {
  it('默认模板：周缺口 1890 kcal，日均 2480，速率 0.245 kg/周', () => {
    const d = weeklyDeficit(DEFAULT_WEEK)
    expect(d.kcal).toBe(1890)
    expect(d.avgIntake).toBe(2480)
    expect(Math.round(d.kgPerWeek * 1000) / 1000).toBe(0.245)
  })

  it('默认模板周缺口落在 1750–1950（钉住修正后的值）', () => {
    const d = weeklyDeficit(DEFAULT_WEEK)
    expect(d.kcal).toBeGreaterThanOrEqual(1750)
    expect(d.kcal).toBeLessThanOrEqual(1950)
  })

  it('维持热量与换算常数', () => {
    expect(MAINTENANCE_KCAL).toBe(2750)
    expect(KCAL_PER_KG).toBe(7700)
    expect(weeklyDeficit(DEFAULT_WEEK).kgPerWeek).toBeCloseTo(1890 / 7700, 6)
  })

  it('全休息周：缺口 7×470 = 3290', () => {
    expect(weeklyDeficit(Array(7).fill('rest')).kcal).toBe(3290)
  })

  it('空输入不炸（避免除零）', () => {
    expect(weeklyDeficit([])).toEqual({ kcal: 0, kgPerWeek: 0, avgIntake: 0 })
  })

  it('intakeGap：正数表示还差，负数表示超出', () => {
    expect(intakeGap(calorieTarget('tech'), { calories: 1800 })).toBe(600)
    expect(intakeGap(calorieTarget('tech'), { calories: 2600 })).toBe(-200)
  })
})

describe('rollingMean', () => {
  const rows = [
    { date: '2026-11-10', weight: 65.2 },
    { date: '2026-11-13', weight: 65.0 },
    { date: '2026-11-15', weight: 64.8 }
  ]

  it('7 日窗口内 3 个样本可算均值', () => {
    const r = rollingMean(rows, '2026-11-16', 7)
    expect(r.samples).toBe(3)
    expect(r.mean).toBe(65)
  })

  it('样本 < 3 时 mean = null（不显示假均值）', () => {
    const r = rollingMean(rows.slice(0, 2), '2026-11-16', 7)
    expect(r.samples).toBe(2)
    expect(r.mean).toBeNull()
  })

  it('窗口外的旧数据不计入', () => {
    const old = [...rows, { date: '2026-10-01', weight: 70 }]
    expect(rollingMean(old, '2026-11-16', 7).samples).toBe(3)
  })

  it('窗口左端含端点：end-6 那天算在内', () => {
    const start = [{ date: '2026-11-10', weight: 65 }, { date: '2026-11-11', weight: 66 }, { date: '2026-11-16', weight: 64 }]
    const r = rollingMean(start, '2026-11-16', 7)
    expect(r.samples).toBe(3)
    expect(r.mean).toBe(65)
  })

  it('非法天数输入返回 null', () => {
    expect(rollingMean(rows, '2026-11-16', 0)).toEqual({ mean: null, samples: 0 })
  })
})

describe('circuitBreaker', () => {
  it('无信号不触发', () => {
    const r = circuitBreaker({ jumpCm: [48, 49], liftKg: [100, 102], flags: [], kneeSignals: [] })
    expect(r.hit).toBe(0)
    expect(r.triggered).toBe(false)
    expect(r.reasons).toEqual([])
  })

  it('弹跳下降 + 后半程掉速 = 命中 2 项 → 触发，并给出收窄建议', () => {
    const r = circuitBreaker({
      jumpCm: [48, 46.5], liftKg: [100, 100], flags: ['late_drop'], kneeSignals: []
    })
    expect(r.hit).toBe(2)
    expect(r.triggered).toBe(true)
    expect(r.reasons[0]).toContain('弹跳下降')
    expect(r.reasons[1]).toBe('全场后半程掉速')
    expect(r.reasons[r.reasons.length - 1]).toContain(`缺口收窄至 ${BREAKER_DEFICIT_KCAL} kcal`)
    expect(r.reasons[r.reasons.length - 1]).toContain(`顺延 ${BREAKER_DELAY_WEEKS} 周`)
  })

  it('只命中一项不触发', () => {
    const r = circuitBreaker({ jumpCm: [48, 46], liftKg: [100, 101], flags: [], kneeSignals: [] })
    expect(r.hit).toBe(1)
    expect(r.triggered).toBe(false)
    expect(r.reasons).toHaveLength(1)
  })

  it('深蹲降 5% 与 flag 是同一件事，只算一项', () => {
    const r = circuitBreaker({
      jumpCm: [], liftKg: [100, 95], flags: ['strength_drop'], kneeSignals: []
    })
    expect(r.hit).toBe(1)
    expect(r.reasons).toEqual(['深蹲/硬拉降 5%'])
  })

  it('深蹲降 5% + 弹跳下降 → 触发', () => {
    const r = circuitBreaker({ jumpCm: [48, 47], liftKg: [100, 94], flags: [], kneeSignals: [] })
    expect(r.hit).toBe(2)
    expect(r.triggered).toBe(true)
  })

  it('弹跳持平或上升不算下降', () => {
    expect(circuitBreaker({ jumpCm: [46, 48], liftKg: [], flags: [], kneeSignals: [] }).hit).toBe(0)
    expect(circuitBreaker({ jumpCm: [47, 47], liftKg: [], flags: [], kneeSignals: [] }).hit).toBe(0)
  })

  it('样本不足不判下降', () => {
    expect(circuitBreaker({ jumpCm: [48], liftKg: [100], flags: [], kneeSignals: [] }).hit).toBe(0)
  })

  it('膝信号：单次 mild 不算，连续两次 mild 才算一项', () => {
    expect(circuitBreaker({ jumpCm: [], liftKg: [], flags: [], kneeSignals: ['mild'] }).hit).toBe(0)
    expect(circuitBreaker({ jumpCm: [], liftKg: [], flags: [], kneeSignals: ['mild', 'mild'] }).hit).toBe(1)
  })

  it('膝尖锐疼痛算一项，且优先于 mild 表述', () => {
    const r = circuitBreaker({ jumpCm: [], liftKg: [], flags: [], kneeSignals: ['mild', 'sharp'] })
    expect(r.hit).toBe(1)
    expect(r.reasons[0]).toBe('膝信号：尖锐疼痛')
  })

  it('膝信号 + 掉速 → 触发', () => {
    const r = circuitBreaker({
      jumpCm: [], liftKg: [], flags: ['late_drop'], kneeSignals: ['sharp']
    })
    expect(r.hit).toBe(2)
    expect(r.triggered).toBe(true)
  })

  it('熔断只给建议，不改任何数值（返回值里没有可写入的档位）', () => {
    const r = circuitBreaker({ jumpCm: [48, 46], liftKg: [], flags: ['late_drop'], kneeSignals: [] })
    expect(Object.keys(r).sort()).toEqual(['hit', 'reasons', 'triggered'])
    expect(r.reasons.some((x) => x.includes('需手动确认'))).toBe(true)
  })
})

describe('cycleProgress', () => {
  const cycle = { start_date: '2026-11-16', end_date: '2027-01-18' }

  it('9 周周期，起点当天是第 1 周第 1 天', () => {
    const p = cycleProgress(cycle, '2026-11-16')
    expect(p.totalWeeks).toBe(9)
    expect(p.weekNo).toBe(1)
    expect(p.dayInCycle).toBe(1)
    expect(p.ended).toBe(false)
  })

  it('第 3 周区间落在 W3', () => {
    expect(cycleProgress(cycle, '2026-12-02').weekNo).toBe(3)
    expect(cycleProgress(cycle, '2026-12-02').dayInCycle).toBe(17)
  })

  it('结束日仍算第 9 周，之后才 ended', () => {
    expect(cycleProgress(cycle, '2027-01-18').weekNo).toBe(9)
    expect(cycleProgress(cycle, '2027-01-18').ended).toBe(false)
    expect(cycleProgress(cycle, '2027-01-19').ended).toBe(true)
  })

  it('检查点周次是 W1/W2/W4/W6/W9，派生不存表', () => {
    expect(CHECKPOINT_WEEKS).toEqual([1, 2, 4, 6, 9])
    const w1 = cycleProgress(cycle, '2026-11-18')
    expect(w1.nextCheckpoint).toBe(1)
    const w3 = cycleProgress(cycle, '2026-12-02')
    expect(w3.nextCheckpoint).toBe(4)
    expect(w3.daysToCheckpoint).toBeGreaterThan(0)
  })

  it('顺延 2 周改的是结束日，不写库', () => {
    expect(delayEndDate('2027-01-18')).toBe('2027-02-01')
    expect(delayEndDate('2027-01-18', 1)).toBe('2027-01-25')
  })
})

describe('weekKneeWindows', () => {
  it('默认模板六个窗口与 kneeLoad48h 一致，全部 ok', () => {
    const windows = weekKneeWindows(DEFAULT_WEEK_TEMPLATE)
    expect(windows).toHaveLength(6)
    expect(windows.map((w) => w.total)).toEqual([80, 110, 90, 60, 130, 100])
    expect(windows.every((w) => w.verdict === 'ok')).toBe(true)
    expect(windows[4].days).toEqual(['5', '6'])
  })

  it('任一天未标注 → 与之相邻的两个窗口 unknown，不报 ok', () => {
    const week = { ...DEFAULT_WEEK_TEMPLATE }
    delete (week as Record<string, unknown>)['5']
    const windows = weekKneeWindows(week)
    expect(windows[3].verdict).toBe('unknown')
    expect(windows[4].verdict).toBe('unknown')
    expect(windows[0].verdict).toBe('ok')
  })

  it('五+六超配额时只有那一个窗口 over', () => {
    const windows = weekKneeWindows({ ...DEFAULT_WEEK_TEMPLATE, '5': 'tech' })
    expect(windows.filter((w) => w.verdict === 'over').map((w) => w.days)).toEqual([['5', '6']])
  })
})

describe('dayTypeForDate', () => {
  it('按 ISO 星期取类型，没标注返回 null', () => {
    expect(dayTypeForDate(DEFAULT_WEEK_TEMPLATE, '2026-11-16')).toBe('upper')
    expect(dayTypeForDate(DEFAULT_WEEK_TEMPLATE, '2026-11-21')).toBe('full_court')
    expect(dayTypeForDate({}, '2026-11-16')).toBeNull()
  })
})

describe('isoWeekdayKey', () => {
  it('周一是 1，周日是 7', () => {
    expect(isoWeekdayKey('2026-11-16')).toBe('1')
    expect(isoWeekdayKey('2026-11-22')).toBe('7')
    expect(isoWeekdayKey('2026-11-21')).toBe('6')
  })
})
