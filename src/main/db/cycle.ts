import type { DatabaseSync } from 'node:sqlite'
import type {
  CycleCheckInput, CycleCheckKind, CycleStatus, FitnessCycle, FitnessCycleCheck,
  FitnessCycleInput, FitnessCyclePatch
} from '@shared/types'
import { assertDateRange, assertDateStr, assertNonEmpty } from './validate'

export type {
  CycleCheckInput, CycleCheckKind, FitnessCycleInput, FitnessCyclePatch
} from '@shared/types'

/**
 * 9 周周期与检查点。
 *
 * 周期只描述「一段时间的规则参数」，不持有目标热量——目标由日类型派生。
 * 熔断命中后**不自动改**周期：所有改档位都走 updateCycle，并可留检查点记录。
 */

const STATUSES: CycleStatus[] = ['active', 'paused', 'done']
const KINDS: CycleCheckKind[] = ['waist', 'weight', 'jump', 'squat', 'body_fat', 'note']

function assertStatus(status: string): CycleStatus {
  if (!STATUSES.includes(status as CycleStatus)) throw new Error(`周期状态非法：${status}`)
  return status as CycleStatus
}

function assertKind(kind: string): CycleCheckKind {
  if (!KINDS.includes(kind as CycleCheckKind)) throw new Error(`检查点项目非法：${kind}`)
  return kind as CycleCheckKind
}

function assertOptionalNumber(v: number | null | undefined, label: string, max = 100000): void {
  if (v === null || v === undefined) return
  if (!Number.isFinite(v) || v < 0 || v > max) throw new Error(`${label}必须是 0–${max} 之间的数字`)
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const asCycle = (r: any): FitnessCycle => r as FitnessCycle
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const asCheck = (r: any): FitnessCycleCheck => r as FitnessCycleCheck

// ---------- 周期 ----------

export function listCycles(db: DatabaseSync): FitnessCycle[] {
  return db.prepare('SELECT * FROM fitness_cycles ORDER BY start_date DESC, id DESC').all().map(asCycle)
}

export function getCycle(db: DatabaseSync, id: number): FitnessCycle | null {
  const row = db.prepare('SELECT * FROM fitness_cycles WHERE id = ?').get(id)
  return row ? asCycle(row) : null
}

/**
 * 当前生效的周期：状态 active 且今天落在区间内，优先取最晚开始的。
 * 没有则返回 null——界面必须提示新建，不许套默认值。
 */
export function activeCycle(db: DatabaseSync, today: string): FitnessCycle | null {
  assertDateStr(today, '查询日期')
  const row = db.prepare(`
    SELECT * FROM fitness_cycles
    WHERE status = 'active' AND start_date <= ? AND end_date >= ?
    ORDER BY start_date DESC, id DESC LIMIT 1
  `).get(today, today)
  return row ? asCycle(row) : null
}

export function createCycle(db: DatabaseSync, input: FitnessCycleInput): FitnessCycle {
  const name = assertNonEmpty(input.name, '周期名称')
  assertDateRange(input.startDate, input.endDate)
  assertOptionalNumber(input.startWeight, '起始体重', 500)
  assertOptionalNumber(input.goalBodyFat, '目标体脂', 100)

  const info = db.prepare(`
    INSERT INTO fitness_cycles (name, start_date, end_date, start_weight, goal_body_fat, status)
    VALUES (?, ?, ?, ?, ?, ?)
  `).run(
    name, input.startDate, input.endDate,
    input.startWeight ?? null, input.goalBodyFat ?? null,
    assertStatus(input.status ?? 'active')
  )
  return getCycle(db, Number(info.lastInsertRowid))!
}

export function updateCycle(db: DatabaseSync, id: number, patch: FitnessCyclePatch): FitnessCycle {
  const cur = getCycle(db, id)
  if (!cur) throw new Error(`fitness_cycle ${id} not found`)

  const name = patch.name !== undefined ? assertNonEmpty(patch.name, '周期名称') : cur.name
  const startDate = patch.startDate !== undefined ? patch.startDate : cur.start_date
  const endDate = patch.endDate !== undefined ? patch.endDate : cur.end_date
  assertDateRange(startDate, endDate)
  const startWeight = patch.startWeight !== undefined ? patch.startWeight : cur.start_weight
  const goalBodyFat = patch.goalBodyFat !== undefined ? patch.goalBodyFat : cur.goal_body_fat
  assertOptionalNumber(startWeight, '起始体重', 500)
  assertOptionalNumber(goalBodyFat, '目标体脂', 100)
  const status = patch.status !== undefined ? assertStatus(patch.status) : cur.status

  db.prepare(`
    UPDATE fitness_cycles
    SET name=?, start_date=?, end_date=?, start_weight=?, goal_body_fat=?, status=?,
        updated_at=datetime('now','localtime')
    WHERE id=?
  `).run(name, startDate, endDate, startWeight, goalBodyFat, status, id)
  return getCycle(db, id)!
}

/** 删除周期：检查点靠外键 ON DELETE CASCADE 一起删 */
export function deleteCycle(db: DatabaseSync, id: number): void {
  db.prepare('DELETE FROM fitness_cycles WHERE id = ?').run(id)
}

// ---------- 检查点 ----------

export function listChecks(db: DatabaseSync, cycleId: number): FitnessCycleCheck[] {
  return db.prepare(
    'SELECT * FROM fitness_cycle_checks WHERE cycle_id = ? ORDER BY week_no ASC, kind ASC'
  ).all(cycleId).map(asCheck)
}

/** 同一 (cycle_id, week_no, kind) 二次写入是覆盖，不是新增 */
export function upsertCheck(db: DatabaseSync, cycleId: number, input: CycleCheckInput): FitnessCycleCheck {
  if (!getCycle(db, cycleId)) throw new Error(`fitness_cycle ${cycleId} not found`)
  if (!Number.isInteger(input.weekNo) || input.weekNo < 1) throw new Error('检查点周次必须是 ≥1 的整数')
  const kind = assertKind(input.kind)
  assertOptionalNumber(input.value, '检查点数值', 10000)
  if (input.checkedAt) assertDateStr(input.checkedAt, '检查日期')

  db.prepare(`
    INSERT INTO fitness_cycle_checks (cycle_id, week_no, kind, value, note, checked_at)
    VALUES (?, ?, ?, ?, ?, ?)
    ON CONFLICT(cycle_id, week_no, kind) DO UPDATE SET
      value = excluded.value,
      note = excluded.note,
      checked_at = excluded.checked_at
  `).run(cycleId, input.weekNo, kind, input.value ?? null, input.note ?? null, input.checkedAt ?? null)

  return db.prepare(
    'SELECT * FROM fitness_cycle_checks WHERE cycle_id = ? AND week_no = ? AND kind = ?'
  ).get(cycleId, input.weekNo, kind) as unknown as FitnessCycleCheck
}

export function deleteCheck(db: DatabaseSync, id: number): void {
  db.prepare('DELETE FROM fitness_cycle_checks WHERE id = ?').run(id)
}
