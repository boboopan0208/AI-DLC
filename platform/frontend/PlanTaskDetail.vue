<template>
  <el-dialog :model-value="open" :title="editing ? (task?.name ? '编辑任务' : '新增任务') : task?.name || '任务详情'"
    width="min(760px, 94vw)" @update:model-value="emit('update:open', $event)">
    <el-form v-if="editing && edit" label-position="top" @submit.prevent="save">
      <el-form-item label="任务名称" required><el-input v-model="edit.name" aria-label="任务名称" maxlength="160" /></el-form-item>
      <div class="dlc-fields">
        <template v-if="doc.mode === 'waterfall'">
          <el-form-item label="阶段" required><el-input v-model="edit.phase" aria-label="阶段" maxlength="80" /></el-form-item>
          <el-form-item label="里程碑" required><el-input v-model="edit.milestone" aria-label="里程碑" maxlength="100" /></el-form-item>
        </template>
        <el-form-item v-else label="所属迭代">
          <el-select v-model="edit.iteration" clearable placeholder="待办池" aria-label="所属迭代" @change="scheduleIteration">
            <el-option v-for="item in doc.iterations" :key="item.id" :label="item.name" :value="item.id" />
          </el-select>
        </el-form-item>
        <el-form-item label="计划开始日期"><el-input v-model="edit.start" type="date" aria-label="计划开始日期" /></el-form-item>
        <el-form-item label="计划结束日期"><el-input v-model="edit.end" type="date" aria-label="计划结束日期" :min="edit.start" /></el-form-item>
        <el-form-item label="优先级">
          <el-select v-model="edit.priority" aria-label="优先级">
            <el-option v-for="(label, key) in planPriorities" :key="key" :label="label" :value="key" />
          </el-select>
        </el-form-item>
        <el-form-item label="初始状态">
          <el-select v-model="edit.initialStatus" aria-label="初始状态">
            <el-option v-for="value in planStates" :key="value" :value="value" :label="value" />
          </el-select>
        </el-form-item>
        <el-form-item label="预估工时（小时）"><el-input-number v-model="edit.estimatedHours" aria-label="预估工时"
          :min="0" :max="100000" :step="0.01" :precision="2" /></el-form-item>
      </div>
      <el-form-item label="责任人">
        <el-select v-model="assignedIds" multiple filterable collapse-tags :multiple-limit="30" aria-label="任务责任人"
          placeholder="从项目成员选择" class="dlc-form-wide">
          <el-option v-for="item in choices" :key="item.id" :label="item.label" :value="item.id" />
        </el-select>
      </el-form-item>
      <el-form-item v-if="edit.assignees.length > 1" label="主负责人">
        <el-select v-model="edit.lead" clearable aria-label="主负责人" placeholder="可指定一名主负责人">
          <el-option v-for="item in edit.assignees" :key="item.id" :label="item.name" :value="item.id" />
        </el-select>
      </el-form-item>
      <el-form-item label="前置任务">
        <el-select v-model="edit.dependencies" multiple filterable collapse-tags aria-label="前置任务" class="dlc-form-wide">
          <el-option v-for="item in doc.tasks.filter(item => item.id !== edit?.id)" :key="item.id" :label="item.name" :value="item.id" />
        </el-select>
      </el-form-item>
      <el-form-item v-if="doc.sources.length" label="关联需求版本">
        <el-select v-model="edit.requirements" multiple filterable collapse-tags aria-label="任务关联需求" class="dlc-form-wide">
          <el-option v-for="item in doc.sources" :key="sourceKey(item)" :label="sourceLabel(item)" :value="sourceKey(item)" />
        </el-select>
      </el-form-item>
      <div class="dlc-card-heading">
        <el-button v-if="existing" type="danger" link @click="emit('remove', edit.id)">从草案移出</el-button>
        <div class="dlc-actions"><el-button @click="emit('update:open', false)">取消</el-button>
          <el-button type="primary" native-type="submit" :disabled="!validTask">保存任务</el-button></div>
      </div>
    </el-form>
    <div v-else-if="task" class="dlc-stack">
      <dl class="plan-task-summary">
        <div><dt>责任人</dt><dd>{{ taskAssignees(task) }}</dd></div>
        <div><dt>主负责人</dt><dd>{{ task.assignees.find(item => item.id === task?.lead)?.name || '—' }}</dd></div>
        <div><dt>计划排期</dt><dd>{{ task.start && task.end ? task.start + ' 至 ' + task.end : '未排期' }}</dd></div>
        <div><dt>{{ doc.mode === 'agile' ? '所属迭代' : '阶段与里程碑' }}</dt>
          <dd>{{ doc.mode === 'agile' ? agileGroup(doc, task) : task.phase + ' / ' + task.milestone }}</dd></div>
        <div><dt>预估工时</dt><dd>{{ task.estimatedHours == null ? '—' : task.estimatedHours + ' 小时' }}</dd></div>
        <div><dt>实际投入</dt><dd>{{ actualHours }} 小时</dd></div>
        <div><dt>实际完成时间</dt><dd>{{ completedAt ? new Date(completedAt).toLocaleString('zh-CN') : '—' }}</dd></div>
        <div><dt>任务状态</dt><dd><el-tag :type="statusType(status)" size="small">{{ status }}</el-tag></dd></div>
        <div><dt>优先级</dt><dd>{{ planPriorities[task.priority] }}</dd></div>
        <div v-if="task.dependencies.length"><dt>前置任务</dt><dd>{{ task.dependencies.map(id => doc.tasks.find(row => row.id === id)?.name).filter(Boolean).join('、') }}</dd></div>
        <div v-if="task.requirements.length"><dt>关联需求</dt><dd>{{ doc.sources.filter(row => task?.requirements.includes(sourceKey(row))).map(sourceLabel).join('、') }}</dd></div>
      </dl>
      <div v-if="canStatus || canEdit" class="dlc-actions">
        <el-select v-if="canStatus" :model-value="status" aria-label="更新任务状态" style="width: 150px"
          :disabled="busy" @change="emit('status', $event)">
          <el-option v-for="value in planStates" :key="value" :value="value" :label="value" />
        </el-select>
        <el-button v-if="canEdit" @click="emit('edit', task)">编辑排期与责任人</el-button>
      </div>
      <el-form v-if="canComplete && status === '已完成'" label-position="top" @submit.prevent="saveCompletion">
        <el-form-item label="补录实际完成时间">
          <div class="dlc-actions">
            <el-input v-model="completion" type="datetime-local" aria-label="补录实际完成时间" class="completion-input" />
            <el-button native-type="submit" :loading="busy" :disabled="!completion">保存完成时间</el-button>
          </div>
        </el-form-item>
      </el-form>
      <div v-if="canHours" class="plan-task-log">
        <h3>登记实际工时</h3>
        <el-form label-position="top" @submit.prevent="submitHours">
          <div class="dlc-fields">
            <el-form-item label="工作日期"><el-input v-model="date" type="date" aria-label="工作日期" :max="today()" /></el-form-item>
            <el-form-item label="投入小时"><el-input-number v-model="hours" aria-label="投入小时"
              :min="0.01" :max="24" :step="0.01" :precision="2" /></el-form-item>
          </div>
          <el-form-item label="工时备注"><el-input v-model="note" aria-label="工时备注" maxlength="500" /></el-form-item>
          <el-button type="primary" native-type="submit" :loading="busy" :disabled="!date || !hours || hours <= 0 || date > today()">登记工时</el-button>
        </el-form>
      </div>
      <div v-loading="loading" class="dlc-stack">
        <h3>工时明细</h3>
        <el-table :data="timeline?.hours ?? []" empty-text="暂无工时记录">
          <el-table-column prop="author" label="登记人" min-width="82" />
          <el-table-column prop="workDate" label="日期" min-width="105" />
          <el-table-column prop="hours" label="小时" width="75" />
          <el-table-column prop="note" label="备注" min-width="96" />
        </el-table>
        <h3>状态记录</h3>
        <el-table :data="timeline?.changes ?? []" empty-text="暂无状态变更">
          <el-table-column prop="author" label="操作人" min-width="82" />
          <el-table-column label="变更" min-width="128"><template #default="{ row }">{{ row.beforeStatus }} → {{ row.afterStatus }}</template></el-table-column>
          <el-table-column label="记录的完成时间" min-width="135">
            <template #default="{ row }">{{ row.completedAfter ? new Date(row.completedAfter).toLocaleString('zh-CN') : '—' }}</template>
          </el-table-column>
          <el-table-column label="时间" min-width="130"><template #default="{ row }">{{ new Date(row.changedAt).toLocaleString('zh-CN') }}</template></el-table-column>
        </el-table>
      </div>
    </div>
  </el-dialog>
</template>

<script setup lang="ts">
import { agileGroup, copy, planPriorities, planStates, statusType, taskAssignees, today } from './projectPlan'
import { ElMessage } from 'element-plus'
import type { Member, PlanDocument, ScheduledTask, TaskState, Timeline } from './projectPlan'
import { sourceKey, sourceLabel } from './workspace'

const props = defineProps<{ open: boolean; task?: ScheduledTask; doc: PlanDocument; members: Member[];
  editing: boolean; canEdit: boolean; canStatus: boolean; canHours: boolean; status: TaskState;
  actualHours: number; completedAt?: string; canComplete: boolean; timeline?: Timeline; loading: boolean; busy: boolean }>()
const emit = defineEmits<{ 'update:open': [value: boolean]; edit: [task: ScheduledTask]; save: [task: ScheduledTask];
  remove: [id: string]; status: [value: TaskState]; completion: [value: string]; hours: [value: { workDate: string; hours: number; note: string }] }>()
const edit = ref<ScheduledTask>()
const date = ref(today())
const hours = ref<number>()
const note = ref('')
const completion = ref('')
watch(() => [props.open, props.task?.id, props.completedAt], () => {
  const stamp = props.completedAt ? new Date(props.completedAt) : undefined
  completion.value = stamp ? new Date(stamp.getTime() - stamp.getTimezoneOffset() * 60000).toISOString().slice(0, 16) : ''
}, { immediate: true })
const existing = computed(() => props.doc.tasks.some(item => item.id === edit.value?.id))
const choices = computed(() => {
  const result = props.members.map(item => ({ id: item.id, name: item.name, label: item.name + ' · ' + item.username }))
  for (const past of edit.value?.assignees ?? []) {
    if (!result.some(item => item.id === past.id)) result.push({ ...past, label: past.name + '（历史成员）' })
  }
  return result
})
const assignedIds = computed({
  get: () => edit.value?.assignees.map(item => item.id) ?? [],
  set: (ids: number[]) => {
    if (!edit.value) return
    edit.value.assignees = choices.value.filter(item => ids.includes(item.id)).map(({ id, name }) => ({ id, name }))
    if (ids.length === 1) edit.value.lead = ids[0]
    else if (!ids.includes(edit.value.lead ?? 0)) edit.value.lead = undefined
  }
})
const validTask = computed(() => {
  const task = edit.value
  if (!task?.name.trim()) return false
  const agile = props.doc.mode === 'agile'
  if (!agile && (!task.phase.trim() || !task.milestone.trim())) return false
  if (!task.start && !task.end) return agile && !task.iteration
  return Boolean(task.start && task.end && task.start <= task.end)
})
watch(() => [props.open, props.task?.id, props.editing], () => {
  if (!props.open) return
  edit.value = props.task ? copy(props.task) : undefined
  if (edit.value) edit.value.initialStatus ??= '待开始'
  date.value = today()
  hours.value = undefined
  note.value = ''
}, { immediate: true })

function scheduleIteration(key?: string) {
  if (!edit.value) return
  edit.value.iteration = key || undefined
  const sprint = props.doc.iterations.find(item => item.id === key)
  if (sprint && !edit.value.start && !edit.value.end) {
    edit.value.start = sprint.start
    edit.value.end = sprint.end
  }
}
function save() {
  if (!edit.value || !validTask.value) return
  emit('save', { ...edit.value, start: edit.value.start || undefined, end: edit.value.end || undefined, lead: edit.value.lead || undefined })
}
function submitHours() {
  if (!hours.value || props.busy || !date.value || date.value > today()) return
  emit('hours', { workDate: date.value, hours: hours.value, note: note.value })
}
function saveCompletion() {
  const stamp = new Date(completion.value)
  if (!Number.isFinite(stamp.getTime()) || stamp.getTime() > Date.now()) {
    ElMessage.warning('实际完成时间不能晚于当前时间。')
    return
  }
  emit('completion', stamp.toISOString())
}
</script>

<style scoped>
.plan-task-summary { display: grid; grid-template-columns: repeat(auto-fit, minmax(155px, 1fr)); gap: 10px; margin: 0; }
.plan-task-summary dt { color: var(--el-text-color-secondary); font-size: 12px; }
.plan-task-summary dd { margin: 3px 0 0; }
.plan-task-log { padding: 12px; border: 1px solid var(--el-border-color-lighter); border-radius: 8px; }
.completion-input { width: 230px; }
h3 { margin: 0 0 6px; font-size: 14px; }
</style>
