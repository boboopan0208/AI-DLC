<template>
  <div v-loading="loading" class="dlc-stack plan-workspace">
    <el-alert v-if="loadError" type="error" title="无法读取项目计划" :closable="false">
      <el-button link type="primary" @click="load()">重新加载</el-button>
    </el-alert>
    <section v-else-if="state && !snapshot" class="dlc-card">
      <el-empty :description="canEdit ? '关联定稿需求或输入交付目标，起草项目计划。' : '项目还没有发布执行计划。'">
        <el-button v-if="canEdit" type="primary" @click="wizard = true">新建计划</el-button>
      </el-empty>
    </section>
    <template v-else-if="state && snapshot && doc">
      <section class="dlc-card dlc-stack" aria-labelledby="plan-summary">
        <header class="dlc-card-heading plan-heading">
          <div>
            <h2 id="plan-summary">交付计划 · v{{ snapshot.number }}
              <el-tag size="small" :type="isActive ? 'success' : snapshot.publishedAt ? 'info' : 'warning'">
                {{ isActive ? '已发布' : snapshot.publishedAt ? '历史版本' : '草案' }}
              </el-tag>
              <el-tag v-if="draft" size="small" type="warning" effect="plain">编辑中</el-tag>
            </h2>
            <p>{{ planModes[doc.mode] }} · {{ doc.start }} 至 {{ doc.deadline }} · {{ planOrigin[snapshot.origin] }}</p>
          </div>
          <div class="dlc-actions plan-actions">
            <el-select :model-value="snapshot.number" aria-label="计划版本" class="plan-version" :disabled="pending"
              @change="selectVersion">
              <el-option v-for="item in state.versions" :key="item.number" :value="item.number"
                :label="'v' + item.number + ' · ' + (item.number === state.activeVersion ? '当前执行' : item.publishedAt ? '历史版本' : '草案')" />
            </el-select>
            <el-button :loading="exporting" @click="download">{{ draft ? '导出已保存版' : '导出 Excel' }}</el-button>
            <el-button v-if="state.versions.length > 1 || draft" :disabled="pending" @click="openCompare">版本对比</el-button>
          </div>
        </header>
        <p v-if="doc.goal" class="plan-goal">{{ doc.goal }}</p>
        <div v-if="doc.sources.length" class="plan-source">
          <span class="dlc-muted">来源需求</span>
          <RouterLink v-for="item in doc.sources" :key="sourceKey(item)" class="dlc-source-link"
            :to="requirementLink(project, item)">{{ sourceLabel(item) }}</RouterLink>
        </div>
        <div class="plan-source dlc-muted">
          <span>{{ snapshot.author }} · {{ new Date(snapshot.savedAt).toLocaleString('zh-CN') }}</span>
          <span v-if="snapshot.basedOn">基于 v{{ snapshot.basedOn }} 创建</span>
          <span v-if="snapshot.provenance">{{ snapshot.provenance.model }} · 模板 v{{ snapshot.provenance.templateVersion }} · 路由 #{{ snapshot.provenance.routeRevision }}</span>
          <span v-for="skill in snapshot.provenance?.skills ?? []" :key="skill.id">{{ skill.name }} · v{{ skill.version }}</span>
        </div>
        <p v-if="snapshot.note" class="plan-goal dlc-muted">{{ snapshot.note }}</p>
        <el-alert v-if="outdated" title="来源需求已有新版本。请核对计划是否需要调整。" type="warning" :closable="false">
          <el-button v-if="canEdit && !draft" link type="primary" @click="updateSources">更新来源版本</el-button>
        </el-alert>
        <div class="plan-progress">
          <span>{{ finished }} / {{ doc.tasks.length }} 项完成</span>
          <el-progress :percentage="progress" :stroke-width="8" />
          <span>实际投入 {{ totalHours }} 小时</span>
        </div>
        <div v-if="canEdit" class="dlc-actions plan-actions">
          <template v-if="draft">
            <el-input v-model="note" maxlength="500" placeholder="版本说明（可选）" aria-label="版本说明" class="plan-note" />
            <el-button :disabled="pending" @click="leaveDraft">取消编辑</el-button>
            <el-button type="primary" :loading="pending" :disabled="!canSave" @click="save">保存新版本</el-button>
          </template>
          <template v-else>
            <el-button :disabled="pending" @click="beginDraft">{{ isActive ? '编辑计划' : '基于此版修订' }}</el-button>
            <el-button :disabled="pending" @click="wizard = true">重新生成计划</el-button>
            <el-button v-if="state.access === 'owner' && !isActive" type="primary" :disabled="pending || !doc.tasks.length || blockers"
              @click="openPublication">发布计划</el-button>
          </template>
        </div>
      </section>

      <section v-if="draft" class="dlc-card dlc-stack">
        <header class="dlc-card-heading"><h2>计划设置</h2></header>
        <el-form label-position="top" @submit.prevent>
          <el-form-item label="项目目标"><el-input v-model="draft.goal" aria-label="编辑项目目标" type="textarea" :rows="2" maxlength="8000" /></el-form-item>
          <div class="dlc-fields">
            <el-form-item label="项目开始日期" required><el-input v-model="draft.start" type="date" aria-label="编辑项目开始日期" /></el-form-item>
            <el-form-item label="目标交付日" required><el-input v-model="draft.deadline" type="date" :min="draft.start" aria-label="编辑目标交付日" /></el-form-item>
          </div>
          <el-form-item label="关联需求版本">
            <el-select :model-value="draft.sources.map(sourceKey)" multiple filterable collapse-tags :multiple-limit="20"
              aria-label="编辑关联需求版本" class="dlc-form-wide" @change="setSources">
              <el-option v-for="item in available" :key="sourceKey(item)" :label="sourceLabel(item)" :value="sourceKey(item)" />
            </el-select>
          </el-form-item>
        </el-form>
        <template v-if="draft.mode === 'agile'">
          <div class="dlc-card-heading"><h3>迭代排期</h3><el-button :disabled="draft.iterations.length >= 80" @click="addSprint">新增迭代</el-button></div>
          <div v-for="sprint in draft.iterations" :key="sprint.id" class="plan-sprint-edit">
            <label>迭代名称<el-input v-model="sprint.name" :aria-label="'迭代名称 ' + sprint.id" maxlength="100" /></label>
            <label>计划开始<el-input v-model="sprint.start" type="date" /></label>
            <label>计划结束<el-input v-model="sprint.end" type="date" :min="sprint.start" /></label>
            <label>可用工时<el-input-number v-model="sprint.capacity" :min="0" :max="100000" :step="0.01" :precision="2" /></label>
            <el-button link type="danger" @click="removeSprint(sprint.id)">移出迭代</el-button>
          </div>
        </template>
      </section>

      <section class="dlc-card dlc-stack" aria-labelledby="plan-tasks">
        <header class="dlc-card-heading plan-heading">
          <h2 id="plan-tasks">任务安排</h2>
          <div class="dlc-actions plan-actions">
            <el-radio-group v-model="layout" aria-label="计划视图">
              <el-radio-button value="list">列表</el-radio-button>
              <el-radio-button value="gantt">甘特图</el-radio-button>
              <el-radio-button value="kanban">看板</el-radio-button>
            </el-radio-group>
            <el-button v-if="canEdit" type="primary" plain :disabled="pending" @click="openTaskEditor()">新增任务</el-button>
          </div>
        </header>
        <div class="plan-filters">
          <el-select v-model="group" clearable :placeholder="doc.mode === 'waterfall' ? '全部阶段' : '全部迭代'" aria-label="筛选任务分组">
            <el-option v-for="item in groups" :key="item.value" :label="item.label" :value="item.value" />
          </el-select>
          <el-select v-model="person" clearable filterable placeholder="全部责任人" aria-label="筛选责任人">
            <el-option :value="0" label="待分配" />
            <el-option v-for="item in assignees" :key="item.id" :label="item.name" :value="item.id" />
          </el-select>
        </div>
        <PlanGantt v-if="layout === 'gantt'" :doc="doc" :tasks="tasks" :execution="statuses" :movable="canEdit && !pending"
          @detail="openTask" @move="moveDates" />
        <PlanKanban v-else-if="layout === 'kanban'" :doc="doc" :tasks="tasks" :execution="statuses" :hours="taskHours"
          :movable="canMove" @detail="openTask" @move="setStatus" />
        <el-table v-else :data="tasks" row-key="id" empty-text="暂无匹配的任务">
          <el-table-column prop="name" label="任务" min-width="170" show-overflow-tooltip />
          <el-table-column :label="doc.mode === 'agile' ? '迭代' : '阶段 / 里程碑'" min-width="130">
            <template #default="{ row }">{{ doc.mode === 'agile' ? agileGroup(doc, row) : [row.phase, row.milestone].filter(Boolean).join(' / ') }}</template>
          </el-table-column>
          <el-table-column label="责任人" min-width="120"><template #default="{ row }">{{ taskAssignees(row) }}</template></el-table-column>
          <el-table-column label="计划排期" min-width="190">
            <template #default="{ row }">{{ row.start && row.end ? row.start + ' 至 ' + row.end : '未排期' }}</template>
          </el-table-column>
          <el-table-column label="状态" width="90"><template #default="{ row }">
            <el-tag size="small" :type="statusType(statuses[row.id] ?? '待开始')">{{ statuses[row.id] ?? '待开始' }}</el-tag>
          </template></el-table-column>
          <el-table-column label="预估 / 实际" min-width="100"><template #default="{ row }">{{ row.estimatedHours ?? '—' }} / {{ taskHours[row.id] ?? 0 }} 小时</template></el-table-column>
          <el-table-column label="操作" width="120"><template #default="{ row }">
            <el-button link type="primary" :aria-label="'查看任务 ' + row.name" @click="openTask(row)">详情</el-button>
            <el-button v-if="canEdit" link type="primary" :aria-label="'编辑任务 ' + row.name" @click="openTaskEditor(row)">编辑</el-button>
          </template></el-table-column>
        </el-table>
      </section>
      <section v-if="!draft && issues.length" class="dlc-card dlc-stack">
        <header class="dlc-card-heading"><h2>排期检查</h2></header>
        <ul class="plan-issues">
          <li v-for="(issue, i) in issues" :key="issue.message + i">
            <el-tag size="small" :type="issue.severity === 'error' ? 'danger' : 'warning'">{{ issue.severity === 'error' ? '需修正' : '提醒' }}</el-tag>
            {{ issue.message }}
          </li>
        </ul>
      </section>
      <PlanTaskDetail v-model:open="taskOpen" :task="selectedTask" :doc="doc" :members="state.members"
        :editing="taskEditing" :can-edit="canEdit" :can-status="!!selectedTask && canMove(selectedTask)"
        :can-hours="!!selectedTask && live && assigned(selectedTask)" :status="statuses[selectedTask?.id ?? ''] ?? '待开始'"
        :actual-hours="taskHours[selectedTask?.id ?? ''] ?? 0" :completed-at="completedAt[selectedTask?.id ?? '']"
        :can-complete="!!selectedTask && live && canMove(selectedTask)" :timeline="timeline" :loading="loadingTimeline" :busy="pending"
        @edit="openTaskEditor" @save="replaceTask" @remove="removeTask"
        @status="value => selectedTask && setStatus(selectedTask, value)"
        @completion="value => selectedTask && setStatus(selectedTask, '已完成', value)" @hours="logHours" />

      <el-dialog v-model="compareOpen" :title="publishing ? '发布计划' : '版本对比'" width="min(850px, 94vw)">
        <div v-if="publishing" class="dlc-stack">
          <p>将 v{{ snapshot.number }} 设为当前执行计划。同一任务的状态和工时会沿用，历史版本仍可查看。</p>
          <p v-if="state.activeVersion">执行计划 v{{ state.activeVersion }} → v{{ snapshot.number }}</p>
        </div>
        <div v-else class="dlc-actions plan-compare-select">
          <span>对比基准</span>
          <el-select :model-value="comparedNumber" aria-label="对比基准版本" @change="loadComparison">
            <el-option v-for="item in state.versions" :key="item.number" :value="item.number" :label="'v' + item.number"
              :disabled="!draft && item.number === snapshot.number" />
          </el-select>
          <span>与 {{ draft ? '编辑中的草案' : 'v' + snapshot.number }} 比较</span>
        </div>
        <div v-loading="comparing" class="dlc-stack plan-comparison">
          <el-empty v-if="!diff.planChanges.length && !diff.differences.length" :image-size="50" description="排期及任务内容相同" />
          <div v-for="change in diff.planChanges" :key="change.label" class="plan-diff-line">
            <strong>{{ change.label }}</strong><del>{{ change.before }}</del><span>{{ change.after }}</span>
          </div>
          <div v-for="row in diff.differences" :key="row.id" class="plan-diff-task">
            <el-tag size="small" effect="plain" :type="row.type === '新增任务' ? 'success' : row.type === '移出计划' ? 'danger' : 'info'">{{ row.type }}</el-tag>
            <strong>{{ row.name }}</strong>
            <div v-for="change in row.changes" :key="change.label" class="plan-diff-line">
              <span>{{ change.label }}</span><del>{{ change.before }}</del><span>{{ change.after }}</span>
            </div>
          </div>
        </div>
        <template #footer>
          <el-button @click="compareOpen = false">{{ publishing ? '取消' : '关闭' }}</el-button>
          <el-button v-if="publishing" type="primary" :loading="pending" :disabled="comparing || comparisonFailed" @click="publish">确认发布</el-button>
        </template>
      </el-dialog>
    </template>
    <PlanWizard v-model:open="wizard" :project="project.id" :available="available" :base="snapshot"
      :requested-source="requestedSource" @generated="adoptGenerated" />
  </div>
</template>

<script setup lang="ts">
import { ElMessage, ElMessageBox } from 'element-plus'
import { useRoute } from 'vue-router'
import PlanGantt from './PlanGantt.vue'
import PlanKanban from './PlanKanban.vue'
import PlanTaskDetail from './PlanTaskDetail.vue'
import PlanWizard from './PlanWizard.vue'
import { changeStatus, copy, comparePlans, exportPlan, getPlan, publishPlan, recordHours, savePlan, taskTimeline,
  agileGroup, planModes, planOrigin, statusType, taskAssignees } from './projectPlan'
import type { PlanDocument, PlanState, ScheduledTask, TaskState, Timeline } from './projectPlan'
import { latestVersion, requirementLink, sourceKey, sourceLabel, sources } from './workspace'
import type { WorkspaceProps } from './workspace'

const props = defineProps<WorkspaceProps>()
const route = useRoute()
const state = ref<PlanState>()
const draft = ref<PlanDocument>()
const note = ref('')
const snapshot = computed(() => state.value?.selected ?? undefined)
const doc = computed(() => draft.value ?? snapshot.value?.document)
const canEdit = computed(() => !!state.value && state.value.access !== 'viewer')
const isActive = computed(() => !!snapshot.value && state.value?.activeVersion === snapshot.value.number)
const live = computed(() => isActive.value && !draft.value)
const available = computed(() => sources(props.view.workspace.requirements))
const requestedSource = computed(() => typeof route.query.source === 'string' ? route.query.source : undefined)
const outdated = computed(() => doc.value?.sources.some(item => item.number !== latestVersion(props.view.workspace.requirements, item)))
const issues = computed(() => state.value?.issues ?? [])
const blockers = computed(() => issues.value.some(issue => issue.severity === 'error'))
const canSave = computed(() => Boolean(draft.value?.start && draft.value.deadline && draft.value.start <= draft.value.deadline
  && (draft.value.goal.trim() || draft.value.sources.length)
  && draft.value.iterations.every(item => item.name.trim() && item.start && item.end && item.start <= item.end)))
const statuses = computed<Record<string, TaskState>>(() => {
  const actual = live.value ? new Map(state.value?.executions.map(item => [item.taskId, item.status])) : new Map()
  return Object.fromEntries(doc.value?.tasks.map(task => [task.id, actual.get(task.id) ?? task.initialStatus ?? '待开始']) ?? [])
})
const taskHours = computed<Record<string, number>>(() => Object.fromEntries(state.value?.executions.map(item => [item.taskId, item.actualHours]) ?? []))
const completedAt = computed<Record<string, string | undefined>>(() =>
  Object.fromEntries(state.value?.executions.map(item => [item.taskId, item.actualCompletedAt]) ?? []))
const finished = computed(() => doc.value?.tasks.filter(item => statuses.value[item.id] === '已完成').length ?? 0)
const progress = computed(() => doc.value?.tasks.length ? Math.round(finished.value / doc.value.tasks.length * 100) : 0)
const totalHours = computed(() => Number((doc.value?.tasks.reduce((sum, task) => sum + (taskHours.value[task.id] ?? 0), 0) ?? 0).toFixed(2)))

const loading = ref(false)
const pending = ref(false)
const exporting = ref(false)
const loadError = ref(false)
const wizard = ref(false)
const layout = ref<'list' | 'gantt' | 'kanban'>('gantt')
const group = ref('')
const person = ref<number>()
const groups = computed(() => {
  if (!doc.value) return []
  if (doc.value.mode === 'agile') return [...doc.value.iterations.map(item => ({ value: item.id, label: item.name })), { value: 'backlog', label: '待办池' }]
  return [...new Set(doc.value.tasks.map(item => item.phase).filter(Boolean))].map(value => ({ value, label: value }))
})
const assignees = computed(() => [...new Map(doc.value?.tasks.flatMap(item => item.assignees.map(person => [person.id, person] as const))).values()])
const tasks = computed(() => doc.value?.tasks.filter(item => {
  const key = doc.value?.mode === 'agile' ? item.iteration ?? 'backlog' : item.phase
  return (!group.value || key === group.value)
    && (person.value === undefined || person.value === null || (person.value === 0 ? !item.assignees.length : item.assignees.some(item => item.id === person.value)))
}) ?? [])

const taskOpen = ref(false)
const taskEditing = ref(false)
const selectedTask = ref<ScheduledTask>()
const timeline = ref<Timeline>()
const loadingTimeline = ref(false)
let timelineRequest = 0
const assigned = (task: ScheduledTask) => task.assignees.some(item => item.id === state.value?.actorId)
const canMove = (task: ScheduledTask) => !pending.value && (live.value ? canEdit.value || assigned(task)
  : canEdit.value && (!!draft.value || !snapshot.value?.publishedAt))

const compareOpen = ref(false)
const publishing = ref(false)
const comparing = ref(false)
const comparedNumber = ref<number>()
const comparedDoc = ref<PlanDocument>()
const comparisonFailed = ref(false)
const diff = computed(() => doc.value ? comparePlans(comparedDoc.value, doc.value) : { planChanges: [], differences: [] })
let comparisonRequest = 0
let previousSave: { body: string; id: string } | undefined

function showState(result: PlanState) {
  if (result.selected?.document.mode !== snapshot.value?.document.mode) {
    layout.value = result.selected?.document.mode === 'agile' ? 'kanban' : 'gantt'
  }
  if (result.selected?.number !== snapshot.value?.number) {
    group.value = ''
    person.value = undefined
    taskOpen.value = false
  }
  state.value = result
}
async function load(version?: number) {
  if (loading.value) return
  loading.value = true
  loadError.value = false
  try {
    showState(await getPlan(props.project.id, version))
  } catch { loadError.value = !state.value }
  finally { loading.value = false }
}
onMounted(async () => {
  const version = Number(route.query.version)
  await load(Number.isInteger(version) && version > 0 ? version : undefined)
  if (!snapshot.value && requestedSource.value && canEdit.value) wizard.value = true
})
function beginDraft() {
  if (draft.value || !canEdit.value || !snapshot.value) return
  draft.value = copy(snapshot.value.document)
  note.value = ''
  previousSave = undefined
}
async function leaveDraft() {
  if (!draft.value) return true
  const changed = JSON.stringify(draft.value) !== JSON.stringify(snapshot.value?.document) || !!note.value.trim()
  if (changed) {
    try { await ElMessageBox.confirm('当前调整尚未保存。', '放弃这次编辑？', { type: 'warning', confirmButtonText: '放弃编辑', cancelButtonText: '继续编辑' }) }
    catch { return false }
  }
  draft.value = undefined
  group.value = ''
  person.value = undefined
  return true
}
async function selectVersion(version: number) {
  if (pending.value || snapshot.value?.number === version || !await leaveDraft()) return
  await load(version)
}
function adoptGenerated(result: PlanState) {
  showState(result)
  void props.refreshWorkspace()
}
function setSources(keys: string[]) {
  if (!draft.value) return
  const selected = keys.map(key => available.value.find(item => sourceKey(item) === key)).filter(item => item != null)
  const updated = new Map(selected.map(item => [item.id, sourceKey(item)]))
  const old = new Map(draft.value.sources.map(item => [sourceKey(item), item.id]))
  for (const task of draft.value.tasks) {
    task.requirements = [...new Set(task.requirements.map(key => keys.includes(key) ? key : updated.get(old.get(key) ?? '')).filter(key => key != null))]
  }
  draft.value.sources = selected
}
function updateSources() {
  beginDraft()
  setSources(draft.value?.sources.map(item => item.id + ':' + latestVersion(props.view.workspace.requirements, item)) ?? [])
}
function addSprint() {
  if (!draft.value) return
  let index = draft.value.iterations.length + 1
  while (draft.value.iterations.some(item => item.name === '迭代 ' + index)) index++
  draft.value.iterations.push({ id: crypto.randomUUID(), name: '迭代 ' + index, start: draft.value.start, end: draft.value.deadline })
}
function removeSprint(id: string) {
  if (!draft.value) return
  draft.value.iterations = draft.value.iterations.filter(item => item.id !== id)
  for (const task of draft.value.tasks) if (task.iteration === id) task.iteration = undefined
  if (group.value === id) group.value = ''
}
async function save() {
  if (!draft.value || !state.value || !snapshot.value || !canSave.value || pending.value) return
  const data = { expectedLatest: state.value.latestVersion, basedOn: snapshot.value.number, document: draft.value, note: note.value }
  const body = JSON.stringify(data)
  if (previousSave?.body !== body) previousSave = { body, id: crypto.randomUUID() }
  pending.value = true
  try {
    const result = await savePlan(props.project.id, { ...data, requestId: previousSave.id })
    draft.value = undefined
    showState(result)
    await props.refreshWorkspace()
    ElMessage.success('已保存新版本')
  } catch {
    const current = await getPlan(props.project.id, snapshot.value.number).catch(() => undefined)
    if (current) state.value = current
  } finally { pending.value = false }
}
async function download() {
  if (!snapshot.value || exporting.value) return
  exporting.value = true
  try { await exportPlan(props.project, snapshot.value.number) } catch { /* API feedback comes from the request handler. */ }
  finally { exporting.value = false }
}
async function loadComparison(version?: number) {
  const request = ++comparisonRequest
  comparedNumber.value = version
  comparedDoc.value = undefined
  comparisonFailed.value = false
  comparing.value = !!version
  if (!version) return
  try {
    const other = version === snapshot.value?.number ? snapshot.value : (await getPlan(props.project.id, version)).selected
    if (request === comparisonRequest) comparedDoc.value = other?.document
  } catch { if (request === comparisonRequest) comparisonFailed.value = true }
  finally { if (request === comparisonRequest) comparing.value = false }
}
function openCompare() {
  if (!snapshot.value) return
  publishing.value = false
  compareOpen.value = true
  const peers = state.value?.versions.filter(item => item.number !== snapshot.value?.number) ?? []
  void loadComparison(draft.value ? snapshot.value.number : peers.find(item => item.number === snapshot.value?.basedOn)?.number ?? peers[0]?.number)
}
function openPublication() {
  publishing.value = true
  compareOpen.value = true
  void loadComparison(state.value?.activeVersion ?? undefined)
}
async function publish() {
  if (!snapshot.value || !state.value || pending.value || comparing.value || comparisonFailed.value) return
  pending.value = true
  try {
    showState(await publishPlan(props.project.id, snapshot.value.number, state.value.activeVersion))
    compareOpen.value = false
    await props.refreshWorkspace()
    ElMessage.success('计划已发布')
  } catch { /* API feedback comes from the request handler. */ }
  finally { pending.value = false }
}
function openTask(task: ScheduledTask) {
  selectedTask.value = task
  taskEditing.value = false
  taskOpen.value = true
  void loadTimeline(task)
}
async function loadTimeline(task: ScheduledTask) {
  const request = ++timelineRequest
  timeline.value = undefined
  loadingTimeline.value = false
  if (!snapshot.value?.document.tasks.some(item => item.id === task.id)) return
  loadingTimeline.value = true
  try {
    const result = await taskTimeline(props.project.id, snapshot.value.number, task.id)
    if (request === timelineRequest) timeline.value = result
  } catch { /* API feedback comes from the request handler. */ }
  finally { if (request === timelineRequest) loadingTimeline.value = false }
}
function openTaskEditor(task?: ScheduledTask) {
  beginDraft()
  if (!draft.value) return
  const first = draft.value.tasks[0]
  selectedTask.value = task ?? { id: crypto.randomUUID(), name: '', phase: first?.phase ?? '', milestone: first?.milestone ?? '',
    priority: 'normal', start: draft.value.mode === 'waterfall' ? draft.value.start : undefined,
    end: draft.value.mode === 'waterfall' ? draft.value.start : undefined, assignees: [], dependencies: [], requirements: [] }
  taskEditing.value = true
  taskOpen.value = true
}
function replaceTask(task: ScheduledTask) {
  if (!draft.value) return
  const index = draft.value.tasks.findIndex(item => item.id === task.id)
  if (index === -1) draft.value.tasks.push(task)
  else draft.value.tasks[index] = task
  taskOpen.value = false
}
function removeTask(id: string) {
  if (!draft.value) return
  draft.value.tasks = draft.value.tasks.filter(item => item.id !== id)
  for (const task of draft.value.tasks) task.dependencies = task.dependencies.filter(item => item !== id)
  taskOpen.value = false
}
function moveDates(task: ScheduledTask, start: string, end: string) {
  beginDraft()
  if (!draft.value) return
  replaceTask({ ...copy(task), start, end })
  const affected = draft.value.tasks.filter(item => item.dependencies.includes(task.id) && item.start && item.start < end)
  if (affected.length) ElMessage.warning('需核对后续任务：' + affected.map(item => item.name).join('、'))
}
async function setStatus(task: ScheduledTask, status: TaskState, actualCompletedAt?: string) {
  if (!canMove(task) || (!actualCompletedAt && status === statuses.value[task.id])) return
  if (!live.value) {
    beginDraft()
    const entry = draft.value?.tasks.find(item => item.id === task.id)
    if (entry) entry.initialStatus = status
    return
  }
  if (!snapshot.value) return
  pending.value = true
  try {
    showState(await changeStatus(props.project.id, task.id, { version: snapshot.value.number, requestId: crypto.randomUUID(),
      expectedStatus: statuses.value[task.id] ?? '待开始', status, actualCompletedAt }))
    if (taskOpen.value) await loadTimeline(task)
    await props.refreshWorkspace()
  } catch { await load(snapshot.value.number) }
  finally { pending.value = false }
}
let previousHours: { body: string; id: string } | undefined
async function logHours(input: { workDate: string; hours: number; note: string }) {
  const task = selectedTask.value
  if (!task || !assigned(task) || !snapshot.value || !live.value || pending.value) return
  const data = { ...input, version: snapshot.value.number }
  const body = JSON.stringify([task.id, data])
  if (previousHours?.body !== body) previousHours = { body, id: crypto.randomUUID() }
  pending.value = true
  try {
    showState(await recordHours(props.project.id, task.id, { ...data, requestId: previousHours.id }))
    previousHours = undefined
    taskOpen.value = false
    ElMessage.success('工时已登记')
  } catch { /* API feedback comes from the request handler. */ }
  finally { pending.value = false }
}
</script>

<style scoped>
.plan-workspace { min-height: 160px; }
.plan-heading { flex-wrap: wrap; align-items: flex-start; }
.plan-heading h2 .el-tag { vertical-align: middle; }
.plan-actions { flex-wrap: wrap; }
.plan-actions :deep(.el-button + .el-button) { margin-left: 0; }
.plan-version { width: 145px; }
.plan-note { width: min(320px, 100%); }
.plan-goal { margin: 0; white-space: pre-wrap; overflow-wrap: anywhere; }
.plan-source, .plan-filters, .plan-progress { display: flex; gap: 10px 16px; flex-wrap: wrap; align-items: center; }
.plan-progress :deep(.el-progress) { flex: 1 1 130px; }
.plan-filters .el-select { width: min(175px, 100%); }
.plan-sprint-edit { display: grid; grid-template-columns: repeat(auto-fit, minmax(135px, 1fr)); gap: 10px; align-items: end; }
.plan-sprint-edit label { display: grid; gap: 4px; }
.plan-issues { margin: 0; padding: 0; list-style: none; display: grid; gap: 8px; }
.plan-comparison { margin-top: 14px; max-height: 55vh; overflow-y: auto; }
.plan-compare-select .el-select { width: 105px; }
.plan-diff-task { padding: 10px; border: 1px solid var(--el-border-color-lighter); border-radius: 6px; }
.plan-diff-task .el-tag { margin-right: 8px; }
.plan-diff-line { display: grid; grid-template-columns: minmax(74px, 110px) repeat(2, minmax(0, 1fr)); gap: 8px; margin-top: 4px; overflow-wrap: anywhere; }
.plan-diff-line del { color: var(--el-text-color-secondary); }
h3 { margin: 0; font-size: 15px; }
</style>
