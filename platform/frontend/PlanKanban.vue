<template>
  <div class="plan-kanban" aria-label="任务看板">
    <section v-for="status in planStates" :key="status" class="plan-column" :class="{ 'is-target': target === status }"
      :aria-label="status + '任务'" @dragover="allow($event, status)" @dragleave="leave($event)" @drop="drop($event, status)">
      <div class="plan-column-heading">
        <h3>{{ status }}</h3><el-tag :type="statusType(status)" size="small">{{ columns[status].length }}</el-tag>
      </div>
      <div v-if="!columns[status].length" class="plan-column-empty">暂无任务</div>
      <article v-for="task in columns[status]" :key="task.id" class="plan-kanban-card" :draggable="movable(task)"
        @dragstart="begin($event, task)" @dragend="clear">
        <button type="button" class="kanban-task-link" :aria-label="'看板任务 ' + task.name" @click="emit('detail', task)"
          :draggable="movable(task)" @dragstart.stop="begin($event, task)">
          <strong>{{ task.name }}</strong>
          <small>{{ taskAssignees(task) }}</small>
          <small>{{ doc.mode === 'agile' ? agileGroup(doc, task) : task.milestone }}<template v-if="task.end"> · {{ task.end }}</template></small>
          <small v-if="hours[task.id]">{{ hours[task.id] }} 小时实际投入</small>
        </button>
        <el-dropdown v-if="movable(task)" trigger="click" @command="value => emit('move', task, value)">
          <el-button link type="primary" :aria-label="'更新状态 ' + task.name">更新状态</el-button>
          <template #dropdown><el-dropdown-menu>
            <el-dropdown-item v-for="value in planStates" :key="value" :command="value" :disabled="value === status">{{ value }}</el-dropdown-item>
          </el-dropdown-menu></template>
        </el-dropdown>
      </article>
    </section>
  </div>
</template>

<script setup lang="ts">
import { agileGroup, planStates, statusType, taskAssignees } from './projectPlan'
import type { PlanDocument, ScheduledTask, TaskState } from './projectPlan'
const props = defineProps<{ doc: PlanDocument; tasks: ScheduledTask[]; execution: Record<string, TaskState>;
  hours: Record<string, number>; movable: (task: ScheduledTask) => boolean }>()
const emit = defineEmits<{ detail: [task: ScheduledTask]; move: [task: ScheduledTask, status: TaskState] }>()
const dragged = ref<string>()
const target = ref<TaskState>()
const columns = computed(() => {
  const result: Record<TaskState, ScheduledTask[]> = { 待开始: [], 进行中: [], 阻塞: [], 已完成: [] }
  for (const task of props.tasks) result[props.execution[task.id] ?? '待开始'].push(task)
  return result
})
function begin(event: DragEvent, task: ScheduledTask) {
  if (!props.movable(task)) { event.preventDefault(); return }
  dragged.value = task.id
  event.dataTransfer?.setData('text/plain', task.id)
  if (event.dataTransfer) event.dataTransfer.effectAllowed = 'move'
}
function allow(event: DragEvent, status: TaskState) {
  if (!dragged.value) return
  event.preventDefault()
  target.value = status
}
function leave(event: DragEvent) {
  if (!(event.currentTarget as HTMLElement).contains(event.relatedTarget as Node | null)) target.value = undefined
}
function clear() { dragged.value = undefined; target.value = undefined }
function drop(event: DragEvent, status: TaskState) {
  if (!dragged.value) return
  event.preventDefault()
  const item = props.tasks.find(task => task.id === dragged.value)
  clear()
  if (item && props.movable(item)) emit('move', item, status)
}
</script>

<style scoped>
.plan-kanban { display: grid; grid-template-columns: repeat(4, minmax(150px, 1fr)); gap: 10px; overflow-x: auto; }
.plan-column { min-height: 174px; padding: 9px; background: var(--el-fill-color-light); border: 1px solid var(--el-border-color-lighter); border-radius: 9px; }
.plan-column.is-target { border-color: var(--el-color-primary); }
.plan-column-heading { display: flex; align-items: center; justify-content: space-between; margin-bottom: 8px; }
.plan-column-heading h3 { margin: 0; font-size: 14px; }
.plan-column-empty { color: var(--el-text-color-secondary); font-size: 12px; padding: 12px 3px; }
.plan-kanban-card { display: grid; width: 100%; padding: 9px; gap: 5px; margin-bottom: 8px; text-align: left; font: inherit;
  border: 1px solid var(--el-border-color-lighter); border-radius: 8px; color: var(--el-text-color-primary); background: var(--el-bg-color); cursor: pointer; overflow-wrap: anywhere; }
.plan-kanban-card[draggable=true] { cursor: grab; }
.plan-kanban-card:hover { border-color: var(--el-color-primary-light-5); }
.plan-kanban-card small { color: var(--el-text-color-secondary); }
.kanban-task-link { display: grid; gap: 5px; background: none; border: none; padding: 0; text-align: left; font: inherit; color: inherit; cursor: pointer; min-width: 0; overflow-wrap: anywhere; }
</style>
