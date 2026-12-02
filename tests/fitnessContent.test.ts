import { describe, it, expect } from 'vitest'
import {
  parseSchedule, normalizeSchedule, scheduleToJson,
  parseWorkoutContent, normalizeWorkoutContent, workoutContentToJson,
  parseDayTypes, normalizeDayTypes, dayTypesToJson, parseDayType, isDayType,
  parseFlags, flagsToJson, parseKneeSignal,
  DAY_TYPE_ORDER, DAY_TYPE_LABELS, KNEE_SIGNAL_LABELS,
  WEEKDAY_LABELS
} from '../src/shared/fitnessContent'
import type { DayType } from '../src/shared/types'

describe('parseSchedule', () => {
  it('解析合法 JSON', () => {
    expect(parseSchedule('{"1":"胸","3":"腿"}')).toEqual({ '1': '胸', '3': '腿' })
  })
  it('坏数据回退空对象', () => {
    expect(parseSchedule('not-json')).toEqual({})
    expect(parseSchedule('[1,2]')).toEqual({})
    expect(parseSchedule('')).toEqual({})
    expect(parseSchedule('null')).toEqual({})
  })
  it('丢弃非法键与非法值', () => {
    expect(parseSchedule('{"1":"胸","8":"越界","0":"越界","2":123,"3":"  "}')).toEqual({ '1': '胸' })
  })
})

describe('normalizeSchedule', () => {
  it('只保留 1-7，值去空白', () => {
    expect(normalizeSchedule({ '1': '  胸  ', '8': 'x', '2': '' })).toEqual({ '1': '胸' })
  })
  it('undefined 返回空对象', () => {
    expect(normalizeSchedule(undefined)).toEqual({})
  })
  it('与 parseSchedule 互为往返', () => {
    const s = { '1': '胸', '5': '背' }
    expect(parseSchedule(scheduleToJson(s))).toEqual(s)
  })
})

describe('parseWorkoutContent', () => {
  const good = { name: '卧推', weight: 60, sets: 4, reps: 8 }
  it('解析合法数组', () => {
    expect(parseWorkoutContent(JSON.stringify([good]))).toEqual([good])
  })
  it('坏数据回退空数组', () => {
    expect(parseWorkoutContent('nope')).toEqual([])
    expect(parseWorkoutContent('{"a":1}')).toEqual([])
    expect(parseWorkoutContent('')).toEqual([])
  })
  it('逐项校验，坏的丢弃、好的保留', () => {
    const raw = JSON.stringify([
      good,
      { name: '', weight: 60, sets: 4, reps: 8 },
      { name: '深蹲', weight: 'x', sets: 4, reps: 8 },
      { name: '硬拉', weight: 100, sets: 0, reps: 8 },
      { name: '划船', weight: 50, sets: 3, reps: 2.5 }
    ])
    expect(parseWorkoutContent(raw).map((i) => i.name)).toEqual(['卧推'])
  })
  it('自重动作（weight 0）是合法的', () => {
    const self = { name: '引体向上', weight: 0, sets: 4, reps: 10 }
    expect(parseWorkoutContent(JSON.stringify([self]))).toEqual([self])
  })
})

describe('normalizeWorkoutContent', () => {
  it('名称去空白、数值修正到合法范围', () => {
    expect(normalizeWorkoutContent([{ name: '  卧推 ', weight: -5, sets: 0, reps: 1.7 }]))
      .toEqual([{ name: '卧推', weight: 0, sets: 1, reps: 2 }])
  })
  it('丢弃空名称项', () => {
    expect(normalizeWorkoutContent([{ name: '  ', weight: 1, sets: 1, reps: 1 }])).toEqual([])
  })
  it('undefined 返回空数组', () => {
    expect(normalizeWorkoutContent(undefined)).toEqual([])
  })
  it('与 parseWorkoutContent 互为往返', () => {
    const items = [{ name: '卧推', weight: 60, sets: 4, reps: 8 }]
    expect(parseWorkoutContent(workoutContentToJson(items))).toEqual(items)
  })
})

describe('WEEKDAY_LABELS', () => {
  it('覆盖 1-7 且从周一开始', () => {
    expect(Object.keys(WEEKDAY_LABELS).sort()).toEqual(['1', '2', '3', '4', '5', '6', '7'])
    expect(WEEKDAY_LABELS['1']).toBe('周一')
    expect(WEEKDAY_LABELS['7']).toBe('周日')
  })
})

describe('parseDayTypes（M6）', () => {
  it('解析合法的星期 → 日类型', () => {
    expect(parseDayTypes('{"1":"upper","2":"tech","6":"full_court"}'))
      .toEqual({ '1': 'upper', '2': 'tech', '6': 'full_court' })
  })
  it('坏 JSON / 空串 / 数组 / null 一律回退空对象', () => {
    expect(parseDayTypes('not-json')).toEqual({})
    expect(parseDayTypes('')).toEqual({})
    expect(parseDayTypes('[1,2]')).toEqual({})
    expect(parseDayTypes('null')).toEqual({})
  })
  it('含未知键与非法类型值时逐条丢弃，不整体失败', () => {
    expect(parseDayTypes('{"1":"upper","8":"tech","0":"rest","2":"bench","3":"  ","6":"full_court"}'))
      .toEqual({ '1': 'upper', '6': 'full_court' })
  })
  it('七类全通过，且往返稳定', () => {
    const all: Record<string, DayType> = {
      '1': 'upper', '2': 'tech', '3': 'lower_strength', '4': 'easy_run',
      '5': 'pregame', '6': 'full_court', '7': 'rest'
    }
    expect(parseDayTypes(dayTypesToJson(all))).toEqual(all)
  })
  it('undefined 序列化为 {}', () => {
    expect(dayTypesToJson(undefined)).toBe('{}')
  })
})

describe('parseDayType（单值）', () => {
  it('合法值原样返回，非法值返回 null', () => {
    expect(parseDayType('full_court')).toBe('full_court')
    expect(parseDayType('rest')).toBe('rest')
    expect(parseDayType('')).toBeNull()
    expect(parseDayType(null)).toBeNull()
    expect(parseDayType(undefined)).toBeNull()
    expect(parseDayType('胸')).toBeNull()
  })
  it('isDayType 与 parseDayType 口径一致', () => {
    for (const t of DAY_TYPE_ORDER) expect(isDayType(t)).toBe(true)
    expect(isDayType('bench')).toBe(false)
    expect(isDayType(3)).toBe(false)
  })
})

describe('parseFlags（打卡表现位）', () => {
  it('只认白名单，重复项去重', () => {
    expect(parseFlags('["late_drop","late_drop","strength_drop"]'))
      .toEqual(['late_drop', 'strength_drop'])
  })
  it('非法值被丢弃，坏 JSON 回退空数组', () => {
    expect(parseFlags('["late_drop","bench_ok"]')).toEqual(['late_drop'])
    expect(parseFlags('not-json')).toEqual([])
    expect(parseFlags('{"a":1}')).toEqual([])
    expect(parseFlags('')).toEqual([])
  })
  it('往返稳定，undefined 序列化为 []', () => {
    expect(parseFlags(flagsToJson(['late_drop']))).toEqual(['late_drop'])
    expect(flagsToJson(undefined)).toBe('[]')
  })
})

describe('parseKneeSignal', () => {
  it('三档合法，其余为 null（没记录不是「无」）', () => {
    expect(parseKneeSignal('none')).toBe('none')
    expect(parseKneeSignal('mild')).toBe('mild')
    expect(parseKneeSignal('sharp')).toBe('sharp')
    expect(parseKneeSignal('')).toBeNull()
    expect(parseKneeSignal(null)).toBeNull()
    expect(parseKneeSignal('好')).toBeNull()
  })
})

describe('日类型元数据', () => {
  it('七类都有中文标签，顺序表与标签表一一对应', () => {
    expect(DAY_TYPE_ORDER).toHaveLength(7)
    for (const t of DAY_TYPE_ORDER) expect(DAY_TYPE_LABELS[t]).toBeTruthy()
    expect(DAY_TYPE_LABELS.full_court).toBe('全场')
    expect(DAY_TYPE_LABELS.rest).toBe('休息')
  })
  it('膝信号三档都有标签', () => {
    expect(Object.keys(KNEE_SIGNAL_LABELS).sort()).toEqual(['mild', 'none', 'sharp'])
  })
  it('normalizeDayTypes 对非对象输入返回空对象', () => {
    expect(normalizeDayTypes(null)).toEqual({})
    expect(normalizeDayTypes([])).toEqual({})
    expect(normalizeDayTypes('x')).toEqual({})
    expect(normalizeDayTypes({ '1': 'upper', '9': 'rest' })).toEqual({ '1': 'upper' })
  })
})
