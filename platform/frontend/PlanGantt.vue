<template>
  <section aria-label="甘特图">
    <div v-if="rows.length" class="plan-gantt" :style="{ '--timeline-width': width + 'px' }">
      <div class="plan-gantt-grid">
        <div class="plan-gantt-label plan-gantt-ruler">任务与里程碑</div>
        <div class="plan-gantt-scale plan-gantt-ruler">
          <span v-for="tick in ticks" :key="tick.day" :style="{ left: x(tick.day) + 'px' }">{{ dayLabel(tick.day).slice(5) }}</span>
        </div>
        <template v-for="task in rows" :key="task.id">
          <button class="plan-gantt-label plan-gantt-task" type="button" @click="emit('detail', task)">
            <strong :title="task.name">{{ task.name }}</strong>
            <small>{{ doc.mode === 'agile' ? agileGroup(doc, task) : task.phase + ' / ' + task.milestone }}</small>
          </button>
          <div class="plan-gantt-lane" :style="{ backgroundSize: pixels * tickStep + 'px 100%' }">
            <button type="button" class="plan-gantt-bar" :class="[{ 'is-movable': movable, 'is-dragging': drag?.id === task.id }, tone(task.id)]"
              :style="{ left: bar(task).left + 'px', width: bar(task).width + 'px' }"
              :title="task.name + ' · ' + dateRange(task)" :aria-label="'甘特任务 ' + task.name + ' ' + dateRange(task)"
              @pointerdown="begin($event, task)" @pointermove="move($event)" @pointerup="finish($event, task)"
              @pointercancel="drag = undefined" @click="activate($event, task)">
              {{ drag?.id === task.id && drag.days ? dateRange(task) : task.name }}
            </button>
            <span v-if="milestones.has(task.id)" class="plan-gantt-milestone" :style="{ left: bar(task).left + bar(task).width + 'px' }"
              :title="'里程碑 ' + task.milestone" :aria-label="'里程碑 ' + task.milestone">◆</span>
          </div>
        </template>
        <svg v-if="links.length" class="plan-gantt-connectors" :width="width" :height="rows.length * rowHeight" aria-hidden="true">
          <defs><marker :id="markerId" markerWidth="7" markerHeight="7" refX="6" refY="3" orient="auto">
            <path d="M0 0 L7 3 L0 6 Z" fill="currentColor" />
          </marker></defs>
          <path v-for="link in links" :key="link.id" :d="link.path" :marker-end="'url(#' + markerId + ')'" />
        </svg>
      </div>
    </div>
    <el-empty v-else :image-size="55" description="暂无已排期任务" />
    <div v-if="undated.length" class="plan-gantt-backlog">
      <span class="dlc-muted">未排期 {{ undated.length }} 项</span>
      <el-button v-for="task in undated" :key="task.id" link type="primary" @click="emit('detail', task)">{{ task.name }}</el-button>
    </div>
  </section>
</template>

<script setup lang="ts">
import { agileGroup, dayIndex, dayLabel, shiftDay } from './projectPlan'
import type { PlanDocument, ScheduledTask, TaskState } from './projectPlan'

const props = defineProps<{ doc: PlanDocument; tasks: ScheduledTask[]; movable: boolean; execution: Record<string, TaskState> }>()
const emit = defineEmits<{ detail: [task: ScheduledTask]; move: [task: ScheduledTask, start: string, end: string] }>()
type DatedTask = ScheduledTask & { start: string; end: string }
const rowHeight = 42
const markerId = 'plan-dependency-' + crypto.randomUUID()
const rows = computed(() => props.tasks.filter((task): task is DatedTask => Boolean(task.start && task.end)))
const undated = computed(() => props.tasks.filter(task => !task.start || !task.end))
const drag = ref<{ id: string; pointer: number; anchor: number; days: number; pixels: number }>()
let handledClick = false
const firstDay = computed(() => Math.min(...[dayIndex(props.doc.start), ...rows.value.map(task => dayIndex(task.start))].filter(Number.isFinite)))
const lastDay = computed(() => Math.max(...[dayIndex(props.doc.deadline), ...rows.value.map(task => dayIndex(task.end))].filter(Number.isFinite)) + 2)
const days = computed(() => lastDay.value - firstDay.value + 1)
const pixels = computed(() => Math.min(28, Math.max(600 / days.value, Math.min(4, 2600 / days.value))))
const width = computed(() => Math.ceil(days.value * pixels.value))
const tickStep = computed(() => Math.max(1, Math.ceil(days.value / 25)))
const ticks = computed(() => Array.from({ length: Math.ceil(days.value / tickStep.value) }, (_, i) => ({ day: firstDay.value + i * tickStep.value })))
const x = (day: number) => (day - firstDay.value) * pixels.value
const delta = (task: ScheduledTask) => drag.value?.id === task.id ? drag.value.days : 0
const bar = (task: DatedTask) => ({ left: x(dayIndex(task.start) + delta(task)), width: Math.max(5, (dayIndex(task.end) - dayIndex(task.start) + 1) * pixels.value - 2) })
const dateRange = (task: DatedTask) => shiftDay(task.start, delta(task)) + ' 至 ' + shiftDay(task.end, delta(task))
const tone = (id: string) => props.execution[id] === '已完成' ? 'is-done' : props.execution[id] === '阻塞' ? 'is-blocked' : ''

const milestones = computed(() => {
  const groups = new Map<string, DatedTask>()
  for (const task of rows.value) {
    if (!task.milestone) continue
    const key = task.phase + '/' + task.milestone
    const previous = groups.get(key)
    if (!previous || task.end >= previous.end) groups.set(key, task)
  }
  return new Set([...groups.values()].map(task => task.id))
})

const links = computed(() => {
  const indexed = new Map(rows.value.map((item, row) => [item.id, { item, row }]))
  return rows.value.flatMap((item, row) => item.dependencies.flatMap((id) => {
    const before = indexed.get(id)
    if (!before) return []
    const prior = bar(before.item)
    const startX = Math.max(0, prior.left + prior.width)
    const endX = Math.max(0, bar(item).left)
    const fromY = before.row * rowHeight + rowHeight / 2
    const toY = row * rowHeight + rowHeight / 2
    const elbow = Math.max(startX + 8, (startX + endX) / 2)
    return [{ id: id + '-' + item.id, path: 'M' + startX + ',' + fromY + ' H' + elbow + ' V' + toY + ' H' + endX }]
  }))
})

function begin(event: PointerEvent, task: DatedTask) {
  if (!props.movable || event.button !== 0) return
  handledClick = false
  ;(event.currentTarget as HTMLElement).setPointerCapture(event.pointerId)
  drag.value = { id: task.id, pointer: event.pointerId, anchor: event.clientX, days: 0, pixels: pixels.value }
}
function move(event: PointerEvent) {
  if (drag.value?.pointer === event.pointerId) drag.value.days = Math.round((event.clientX - drag.value.anchor) / drag.value.pixels)
}
function finish(event: PointerEvent, task: DatedTask) {
  if (drag.value?.pointer !== event.pointerId) return
  const change = drag.value.days
  drag.value = undefined
  if (!change) return
  handledClick = true
  emit('move', task, shiftDay(task.start, change), shiftDay(task.end, change))
}
function activate(event: MouseEvent, task: DatedTask) {
  if (!handledClick || event.detail === 0) emit('detail', task)
  handledClick = false
}
</script>

<style scoped>
.plan-gantt { overflow: auto; max-height: 540px; border: 1px solid var(--el-border-color-lighter); border-radius: 9px; }
.plan-gantt-grid { position: relative; width: max-content; display: grid; grid-template-columns: 172px var(--timeline-width); grid-auto-rows: 42px; }
.plan-gantt-label { position: sticky; left: 0; z-index: 3; padding: 4px 9px; border: 0; border-bottom: 1px solid var(--el-border-color-lighter); background: var(--el-bg-color); text-align: left; }
.plan-gantt-ruler { position: sticky; top: 0; z-index: 4; display: flex; align-items: center; font-size: 12px; color: var(--el-text-color-secondary); background: var(--el-fill-color-light); }
.plan-gantt-label.plan-gantt-ruler { z-index: 5; }
.plan-gantt-scale span { position: absolute; padding-left: 5px; border-left: 1px solid var(--el-border-color); line-height: 18px; white-space: nowrap; }
.plan-gantt-task { display: grid; gap: 2px; align-content: center; min-width: 0; color: var(--el-text-color-primary); cursor: pointer; }
.plan-gantt-task strong, .plan-gantt-task small { overflow: hidden; white-space: nowrap; text-overflow: ellipsis; }
.plan-gantt-task small { color: var(--el-text-color-secondary); }
.plan-gantt-lane { position: relative; border-bottom: 1px solid var(--el-border-color-lighter); background-image: linear-gradient(to right, var(--el-border-color-lighter) 1px, transparent 1px); }
.plan-gantt-bar { position: absolute; top: 8px; z-index: 2; height: 26px; background: var(--el-color-primary-light-8); color: var(--el-color-primary-dark-2);
  border: 1px solid var(--el-color-primary-light-5); border-radius: 5px; overflow: hidden; white-space: nowrap; text-overflow: ellipsis; padding: 0 5px; font-size: 11px; cursor: pointer; }
.plan-gantt-bar.is-movable { cursor: grab; touch-action: none; }
.plan-gantt-bar.is-dragging { cursor: grabbing; }
.plan-gantt-bar.is-done { color: var(--el-color-success-dark-2); background: var(--el-color-success-light-8); border-color: var(--el-color-success-light-5); }
.plan-gantt-bar.is-blocked { color: var(--el-color-danger-dark-2); background: var(--el-color-danger-light-8); border-color: var(--el-color-danger-light-5); }
.plan-gantt-milestone { position: absolute; top: 12px; z-index: 2; color: var(--el-color-warning); font-size: 13px; }
.plan-gantt-connectors { position: absolute; top: 42px; left: 172px; overflow: visible; color: var(--el-color-info); pointer-events: none; z-index: 1; }
.plan-gantt-connectors > path { fill: none; stroke: currentColor; stroke-width: 1.2; }
.plan-gantt-backlog { display: flex; gap: 8px; align-items: center; flex-wrap: wrap; padding: 10px 4px 0; }
</style>
