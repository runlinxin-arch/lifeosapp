import type { DayType, Meal } from '@shared/types'
import { MEAL_LABELS, MEAL_TYPES } from '@shared/dietContent'
import { dayNutrition, nutritionByMeal } from '@shared/dietStats'
import { DAY_TYPE_LABELS } from '@shared/fitnessContent'
import { FAT_FLOOR_G, PROTEIN_FLOOR_G, calorieTarget } from '@shared/cycleRules'
import { useModuleColors } from '../../hooks/useModuleColors'

const fmt = (n: number): string => (Number.isInteger(n) ? n.toLocaleString() : n.toFixed(1))

interface NutritionPanelProps {
  date: string
  meals: Meal[]
  /** 当天日类型（来自打卡或计划）；null = 未标注，目标区置灰 */
  dayType: DayType | null
  /** 类型来源，用于注明「按计划」还是「已打卡」 */
  source?: 'log' | 'plan' | 'none'
}

/**
 * 每日摄入面板：热量 + 三大营养素，对照当天日类型的目标。
 *
 * 目标由 `calorieTarget(dayType)` 派生，**只读**——改目标只能改日类型/周期参数，
 * 不能在这里手填（PRD：缺口只由规则改，不由情绪改）。
 */
export function NutritionPanel({ date, meals, dayType, source = 'none' }: NutritionPanelProps): JSX.Element {
  const mc = useModuleColors()
  const total = dayNutrition(meals, date)
  const byMeal = nutritionByMeal(meals, date)
  const target = dayType ? calorieTarget(dayType) : null
  const empty = total.calories === 0 && total.protein === 0 && total.carbs === 0 && total.fat === 0

  const kcalGap = target ? target.kcal - total.calories : null
  const proteinGap = target ? total.protein - PROTEIN_FLOOR_G : null
  const fatGap = target ? total.fat - FAT_FLOOR_G : null

  return (
    <div className="bg-[var(--card)] border border-[var(--border)] rounded-lg p-3" data-nutrition-panel>
      <div className="flex items-center gap-2 mb-2">
        <span className="text-sm font-bold">🍽 今日摄入</span>
        <span className="ml-auto text-[9px] text-[var(--muted)]">{date}</span>
      </div>

      <div className="flex items-end gap-2 mb-1">
        <span className="text-2xl font-bold leading-none" style={{ color: mc.diet }} data-nutrition-calories={total.calories}>
          {fmt(total.calories)}
        </span>
        <span className="text-[10px] text-[var(--muted)] mb-0.5">
          {target ? `/ ${fmt(target.kcal)} kcal` : 'kcal'}
        </span>
        {kcalGap !== null && (
          <span
            data-nutrition-gap={Math.round(kcalGap)}
            className="text-[10px] mb-1 ml-auto"
            style={{ color: kcalGap < 0 ? '#e74c3c' : 'var(--muted)' }}
          >
            {kcalGap >= 0 ? `还差 ${fmt(kcalGap)}` : `超出 ${fmt(-kcalGap)}`}
          </span>
        )}
      </div>

      <div className="text-[9px] text-[var(--muted)] mb-3" data-nutrition-target-source>
        {dayType
          ? `目标由今日类型决定：${DAY_TYPE_LABELS[dayType]}${source === 'plan' ? '（按计划，尚未打卡）' : source === 'log' ? '（已打卡）' : ''}`
          : '今天还没标注练什么——去「个人训练助手」标一下类型，这里才有目标'}
      </div>

      <div className="grid grid-cols-3 gap-2 mb-3">
        <div>
          <div className="text-[10px] text-[var(--muted)]">蛋白质</div>
          <div className="text-sm font-bold" data-nutrition-protein={total.protein}>
            {fmt(total.protein)}
            <span className="text-[9px] text-[var(--muted)] ml-0.5">/ {target ? target.protein : PROTEIN_FLOOR_G}g</span>
          </div>
        </div>
        <div>
          <div className="text-[10px] text-[var(--muted)]">碳水</div>
          <div className="text-sm font-bold" data-nutrition-carbs={total.carbs}>
            {fmt(total.carbs)}
            <span className="text-[9px] text-[var(--muted)] ml-0.5">/ {target ? target.carbs : '—'}g</span>
          </div>
        </div>
        <div>
          <div className="text-[10px] text-[var(--muted)]">脂肪</div>
          <div className="text-sm font-bold" data-nutrition-fat={total.fat}>
            {fmt(total.fat)}
            <span className="text-[9px] text-[var(--muted)] ml-0.5">/ {target ? target.fat : FAT_FLOOR_G}g</span>
          </div>
        </div>
      </div>

      {proteinGap !== null && proteinGap < 0 && (
        <div data-nutrition-warn="protein" className="text-[10px] mb-1" style={{ color: '#e74c3c' }}>
          蛋白还差 {fmt(-proteinGap)} g（下限 {PROTEIN_FLOOR_G} g）。缺口日优先砍脂肪和碳水，不砍蛋白。
        </div>
      )}
      {fatGap !== null && fatGap < 0 && (
        <div data-nutrition-warn="fat" className="text-[10px] mb-1" style={{ color: '#f39c12' }}>
          脂肪还差 {fmt(-fatGap)} g。低于 {FAT_FLOOR_G} g 长期影响激素与恢复，别把脂肪压到零。
        </div>
      )}

      <div className="border-t border-[var(--border)] pt-2">
        <div className="text-[10px] text-[var(--muted)] mb-1">按餐次</div>
        {MEAL_TYPES.map((t) => (
          <div key={t} className="flex items-center gap-2 text-[11px] py-0.5" data-nutrition-meal={t}>
            <span className="w-8 text-[var(--muted)]">{MEAL_LABELS[t]}</span>
            <span className="flex-1 text-right">{fmt(byMeal[t].calories)} kcal</span>
            <span className="text-[var(--muted)] w-28 text-right">
              蛋{fmt(byMeal[t].protein)} 碳{fmt(byMeal[t].carbs)} 脂{fmt(byMeal[t].fat)}
            </span>
          </div>
        ))}
      </div>

      {empty && <div className="text-[10px] text-[var(--muted)] mt-2">这一天还没有记录</div>}
    </div>
  )
}
