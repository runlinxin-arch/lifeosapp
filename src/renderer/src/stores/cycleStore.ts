import { create } from 'zustand'
import type {
  CycleCheckInput, FitnessCycle, FitnessCycleCheck, FitnessCycleInput, FitnessCyclePatch
} from '@shared/types'
import { api } from '../lib/ipc'
import { LatestGuard } from '../lib/latest'
import { todayStr } from '../lib/dates'
import { formatIpcError } from '../lib/errors'

interface CycleState {
  cycles: FitnessCycle[]
  /** 当前生效周期 id；没有生效周期时为 null */
  activeId: number | null
  /** 当前周期的检查点 */
  checks: FitnessCycleCheck[]
  loading: boolean
  error: string | null

  clearError: () => void
  load: (today?: string) => Promise<boolean>
  create: (input: FitnessCycleInput) => Promise<boolean>
  update: (id: number, patch: FitnessCyclePatch) => Promise<boolean>
  remove: (id: number) => Promise<boolean>
  saveCheck: (input: CycleCheckInput) => Promise<boolean>
  removeCheck: (id: number) => Promise<boolean>
}

export const useCycleStore = create<CycleState>((set, get) => {
  const run = async (action: () => Promise<void>): Promise<boolean> => {
    try {
      await action()
      set({ error: null, loading: false })
      return true
    } catch (e) {
      set({ error: formatIpcError(e), loading: false })
      return false
    }
  }

  const cyclesGuard = new LatestGuard()
  const checksGuard = new LatestGuard()

  const fetchChecks = async (cycleId: number | null): Promise<void> => {
    if (cycleId === null) {
      set({ checks: [] })
      return
    }
    const isLatest = checksGuard.begin()
    const checks = await api.cycle.listChecks(cycleId)
    if (isLatest() && get().activeId === cycleId) set({ checks })
  }

  return {
    cycles: [],
    activeId: null,
    checks: [],
    loading: false,
    error: null,

    clearError: () => set({ error: null }),

    load: (today = todayStr()) => run(async () => {
      set({ loading: true })
      const isLatest = cyclesGuard.begin()
      const [cycles, active] = await Promise.all([api.cycle.list(), api.cycle.active(today)])
      if (!isLatest()) return
      const activeId = active?.id ?? null
      set({ cycles, activeId })
      await fetchChecks(activeId)
    }),

    create: (input) => run(async () => {
      const created = await api.cycle.create(input)
      set({ activeId: created.id })
      set({ cycles: await api.cycle.list() })
      await fetchChecks(created.id)
    }),

    update: (id, patch) => run(async () => {
      await api.cycle.update(id, patch)
      set({ cycles: await api.cycle.list() })
      // 改起止日后生效周期可能变化，重新判定
      await get().load()
    }),

    remove: (id) => run(async () => {
      await api.cycle.remove(id)
      set({ cycles: await api.cycle.list() })
      await get().load()
    }),

    saveCheck: (input) => run(async () => {
      const id = get().activeId
      if (id === null) throw new Error('还没有生效周期')
      await api.cycle.saveCheck(id, input)
      await fetchChecks(id)
    }),

    removeCheck: (id) => run(async () => {
      await api.cycle.removeCheck(id)
      await fetchChecks(get().activeId)
    })
  }
})
