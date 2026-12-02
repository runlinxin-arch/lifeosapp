import { describe, it, expect, beforeEach } from 'vitest'
import { openDb } from '../src/main/db'
import {
  listCycles, getCycle, createCycle, updateCycle, deleteCycle, activeCycle,
  listChecks, upsertCheck, deleteCheck
} from '../src/main/db/cycle'

let db: ReturnType<typeof openDb>
beforeEach(() => { db = openDb(':memory:') })

const base = { name: '周期01', startDate: '2026-11-16', endDate: '2027-01-18' }

describe('周期', () => {
  it('创建后可读回，状态默认 active', () => {
    const c = createCycle(db, { ...base, startWeight: 65, goalBodyFat: 12 })
    expect(c).toMatchObject({
      name: '周期01', start_date: '2026-11-16', end_date: '2027-01-18',
      start_weight: 65, goal_body_fat: 12, status: 'active'
    })
    expect(getCycle(db, c.id)!.id).toBe(c.id)
  })

  it('起始体重与目标体脂可不填', () => {
    const c = createCycle(db, base)
    expect(c.start_weight).toBeNull()
    expect(c.goal_body_fat).toBeNull()
  })

  it('名称为空、日期非法、结束早于开始都被拒绝', () => {
    expect(() => createCycle(db, { ...base, name: '  ' })).toThrow('周期名称')
    expect(() => createCycle(db, { ...base, startDate: '2026-02-31' })).toThrow('日期')
    expect(() => createCycle(db, { ...base, startDate: '2027-02-01', endDate: '2026-11-16' })).toThrow('不能早于')
  })

  it('按开始日期倒序列出', () => {
    createCycle(db, base)
    createCycle(db, { name: '周期02', startDate: '2027-01-19', endDate: '2027-03-22' })
    expect(listCycles(db).map((c) => c.name)).toEqual(['周期02', '周期01'])
  })

  it('activeCycle 只认覆盖今天的 active 周期', () => {
    createCycle(db, base)
    expect(activeCycle(db, '2026-12-02')!.name).toBe('周期01')
    expect(activeCycle(db, '2026-11-16')!.name).toBe('周期01')
    expect(activeCycle(db, '2027-01-18')!.name).toBe('周期01')
    expect(activeCycle(db, '2027-01-19')).toBeNull()
    expect(activeCycle(db, '2026-11-15')).toBeNull()
  })

  it('paused / done 的周期不算生效', () => {
    const c = createCycle(db, base)
    updateCycle(db, c.id, { status: 'paused' })
    expect(activeCycle(db, '2026-12-02')).toBeNull()
    updateCycle(db, c.id, { status: 'done' })
    expect(activeCycle(db, '2026-12-02')).toBeNull()
  })

  it('区间重叠时取最晚开始的生效周期', () => {
    createCycle(db, base)
    createCycle(db, { name: '周期02', startDate: '2026-12-01', endDate: '2027-02-01' })
    expect(activeCycle(db, '2026-12-02')!.name).toBe('周期02')
  })

  it('没有周期时返回 null（界面据此提示新建，不套默认值）', () => {
    expect(activeCycle(db, '2026-12-02')).toBeNull()
  })

  it('更新字段与状态，非法状态被拒绝', () => {
    const c = createCycle(db, base)
    const updated = updateCycle(db, c.id, { goalBodyFat: 11.5, status: 'paused' })
    expect(updated.goal_body_fat).toBe(11.5)
    expect(updated.status).toBe('paused')
    expect(() => updateCycle(db, c.id, { status: 'archived' as never })).toThrow('周期状态')
  })

  it('更新成非法区间被拒绝', () => {
    const c = createCycle(db, base)
    expect(() => updateCycle(db, c.id, { endDate: '2026-11-01' })).toThrow('不能早于')
  })

  it('更新不存在的周期报错', () => {
    expect(() => updateCycle(db, 999, { name: 'x' })).toThrow('not found')
  })
})

describe('检查点', () => {
  it('同一 (cycle, week, kind) 二次写入是覆盖', () => {
    const c = createCycle(db, base)
    upsertCheck(db, c.id, { weekNo: 1, kind: 'waist', value: 80 })
    const second = upsertCheck(db, c.id, { weekNo: 1, kind: 'waist', value: 79.2 })
    expect(second.value).toBe(79.2)
    expect(listChecks(db, c.id)).toHaveLength(1)
  })

  it('同周不同项目各占一条', () => {
    const c = createCycle(db, base)
    upsertCheck(db, c.id, { weekNo: 1, kind: 'waist', value: 80 })
    upsertCheck(db, c.id, { weekNo: 1, kind: 'weight', value: 65 })
    upsertCheck(db, c.id, { weekNo: 2, kind: 'waist', value: 79.5 })
    expect(listChecks(db, c.id).map((x) => `${x.week_no}:${x.kind}`))
      .toEqual(['1:waist', '1:weight', '2:waist'])
  })

  it('覆盖时 note 与 checked_at 一起更新', () => {
    const c = createCycle(db, base)
    upsertCheck(db, c.id, { weekNo: 1, kind: 'note', note: '状态一般' })
    const second = upsertCheck(db, c.id, { weekNo: 1, kind: 'note', note: '状态好转', checkedAt: '2026-11-22' })
    expect(second.note).toBe('状态好转')
    expect(second.checked_at).toBe('2026-11-22')
  })

  it('周次非法、项目非法、周期不存在都被拒绝', () => {
    const c = createCycle(db, base)
    expect(() => upsertCheck(db, c.id, { weekNo: 0, kind: 'waist' })).toThrow('周次')
    expect(() => upsertCheck(db, c.id, { weekNo: 1.5, kind: 'waist' })).toThrow('周次')
    expect(() => upsertCheck(db, c.id, { weekNo: 1, kind: 'bench' as never })).toThrow('检查点项目')
    expect(() => upsertCheck(db, 999, { weekNo: 1, kind: 'waist' })).toThrow('not found')
  })

  it('删除周期级联删掉其检查点', () => {
    const c = createCycle(db, base)
    upsertCheck(db, c.id, { weekNo: 1, kind: 'waist', value: 80 })
    deleteCycle(db, c.id)
    expect(db.prepare('SELECT COUNT(*) c FROM fitness_cycle_checks').get()).toEqual({ c: 0 })
  })

  it('删一条检查点不影响其他', () => {
    const c = createCycle(db, base)
    const a = upsertCheck(db, c.id, { weekNo: 1, kind: 'waist', value: 80 })
    upsertCheck(db, c.id, { weekNo: 2, kind: 'waist', value: 79 })
    deleteCheck(db, a.id)
    expect(listChecks(db, c.id).map((x) => x.week_no)).toEqual([2])
  })
})
