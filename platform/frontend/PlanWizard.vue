<template>
  <el-dialog :model-value="open" :title="base ? '基于 v' + base.number + ' 生成计划' : '新建计划'" width="min(710px, 94vw)"
    :close-on-click-modal="!waiting" :show-close="!waiting" @update:model-value="emit('update:open', $event)">
    <el-steps :active="step" finish-status="success" simple class="plan-wizard-steps">
      <el-step title="目标与需求" /><el-step title="排期与补问" />
    </el-steps>
    <el-form v-if="step === 0" label-position="top" @submit.prevent="next">
      <el-form-item label="计划模式" required>
        <el-radio-group v-model="input.mode" aria-label="计划模式">
          <el-radio-button v-for="(label, mode) in planModes" :key="mode" :value="mode">{{ label }}</el-radio-button>
        </el-radio-group>
      </el-form-item>
      <el-form-item label="关联需求版本">
        <el-select v-model="links" multiple filterable collapse-tags :multiple-limit="20" placeholder="选择已定版需求"
          aria-label="关联需求版本" class="dlc-form-wide">
          <el-option v-for="item in available" :key="sourceKey(item)" :label="sourceLabel(item)" :value="sourceKey(item)" />
        </el-select>
      </el-form-item>
      <el-form-item label="项目目标" :required="!links.length">
        <el-input v-model="input.goal" type="textarea" :rows="4" maxlength="8000" aria-label="项目目标"
          placeholder="说明交付物、目标和成功标准" />
      </el-form-item>
      <el-button type="primary" native-type="submit" :disabled="!scopeReady">下一步</el-button>
    </el-form>
    <el-form v-else label-position="top" @submit.prevent="generate">
      <div class="dlc-fields">
        <el-form-item label="项目开始日期" required>
          <el-input v-model="input.start" type="date" aria-label="项目开始日期" @change="moveDeadline" />
        </el-form-item>
        <el-form-item label="目标交付日" required>
          <el-input v-model="input.deadline" type="date" aria-label="目标交付日" :min="input.start" />
        </el-form-item>
      </div>
      <div v-if="input.mode === 'agile'" class="dlc-fields">
        <el-form-item label="迭代周期（天）"><el-input-number v-model="input.sprintDays" aria-label="迭代周期"
          :min="1" :max="60" :precision="0" /></el-form-item>
        <el-form-item label="每迭代可用工时"><el-input-number v-model="input.capacity" aria-label="每迭代可用工时"
          :min="0" :max="100000" :step="0.01" :precision="2" /></el-form-item>
      </div>
      <el-form-item :label="input.mode === 'agile' ? '迭代目标、优先级与依赖' : '里程碑、验收节点与前置依赖'">
        <el-input v-model="input.constraints" type="textarea" :rows="3" maxlength="4000" aria-label="交付约束与修改意见"
          :placeholder="base ? '说明要调整的排期、责任分工或交付范围' : '填写已有的约束和已确认的信息'" />
      </el-form-item>
      <GenerationOptions v-model:choice="choice" :options="options" />
      <div class="dlc-stack plan-wizard-questions">
        <div class="dlc-card-heading">
          <strong>计划补问</strong>
          <el-button :loading="guiding" :disabled="!ready || waiting" @click="ask">{{ choice.template ? 'AI 补问' : '查看补问建议' }}</el-button>
        </div>
        <el-alert v-if="asked && !input.answers.length" title="已有信息足以起草计划。" type="success" :closable="false" />
        <el-form-item v-for="(item, i) in input.answers" :key="item.question" :label="item.question">
          <el-input v-model="item.answer" maxlength="1000" :aria-label="'补问答复 ' + (i + 1)" />
        </el-form-item>
      </div>
      <div class="dlc-actions" style="justify-content: flex-end">
        <el-button :disabled="waiting" @click="step = 0">上一步</el-button>
        <el-button type="primary" native-type="submit" :loading="generating" :disabled="!ready || guiding">
          {{ choice.template ? '生成并预览计划' : '模拟生成计划' }}
        </el-button>
      </div>
    </el-form>
  </el-dialog>
</template>

<script setup lang="ts">
import { ElMessage } from 'element-plus'
import GenerationOptions from './GenerationOptions.vue'
import { generationOptions, generationRequest, mockChoice } from './ai'
import type { GenerationOptions as Options } from './ai'
import { sourceKey, sourceLabel } from './workspace'
import type { Source } from './workspace'
import { generatePlan, getPlanGuide, planModes, shiftDay, today } from './projectPlan'
import type { PlanInput, PlanSnapshot, PlanState } from './projectPlan'

const props = defineProps<{ open: boolean; project: number; available: Source[]; base?: PlanSnapshot; requestedSource?: string }>()
const emit = defineEmits<{ 'update:open': [open: boolean]; generated: [state: PlanState] }>()
const step = ref(0)
const links = ref<string[]>([])
const options = ref<Options>()
const choice = ref(mockChoice())
const guiding = ref(false)
const generating = ref(false)
const asked = ref(false)
const waiting = computed(() => guiding.value || generating.value)
const scopeReady = computed(() => Boolean(links.value.length || input.value.goal.trim()))
const ready = computed(() => scopeReady.value && Boolean(input.value.start && input.value.deadline && input.value.start <= input.value.deadline))
const fresh = (): PlanInput => {
  const doc = props.base?.document
  const start = doc?.start ?? today()
  return { mode: doc?.mode ?? 'waterfall', goal: doc?.goal ?? '', start, deadline: doc?.deadline ?? shiftDay(start, 21),
    sources: [], constraints: '', sprintDays: 14, capacity: doc?.iterations[0]?.capacity, answers: [] }
}
const input = ref(fresh())
let openVersion = 0
let previous: { key: string; id: string } | undefined

watch(() => props.open, (shown) => {
  const version = ++openVersion
  if (!shown) return
  step.value = 0
  asked.value = false
  previous = undefined
  input.value = fresh()
  const keys = new Set(props.available.map(sourceKey))
  links.value = props.base?.document.sources.map(sourceKey).filter(key => keys.has(key))
    ?? (props.requestedSource && keys.has(props.requestedSource) ? [props.requestedSource] : [])
  options.value = undefined
  choice.value = mockChoice(props.base?.provenance?.skills)
  void generationOptions(props.project, 'plan').then(result => {
    if (version !== openVersion) return
    options.value = result
    choice.value.skills = choice.value.skills.filter(skill => result.skills?.some(item => item.id === skill.id && item.version === skill.version))
    if (result.models.length) choice.value.template = result.templates[0]?.id
    if (result.models.length === 1) choice.value.model = result.models[0].id
  }).catch(() => undefined)
}, { immediate: true })

function next() { if (scopeReady.value) step.value = 1 }
function moveDeadline() {
  if (input.value.start && (!input.value.deadline || input.value.deadline < input.value.start)) {
    input.value.deadline = shiftDay(input.value.start, 21)
  }
}
async function requestData() {
  const settings = choice.value.template ? await generationRequest('plan', options.value, choice.value, {}, Boolean(props.base),
    '本次调用还会使用填写的交付目标、日期、补问答复和项目成员名称。') : undefined
  if (settings === null) return null
  const sources = props.available.filter(item => links.value.includes(sourceKey(item))).map(item => ({ id: item.id, number: item.number }))
  return { basedOn: props.base?.number, settings, input: { ...input.value, sources } }
}
async function ask() {
  if (waiting.value || !ready.value) return
  guiding.value = true
  try {
    const data = await requestData()
    if (!data) return
    const earlier = new Map(input.value.answers.filter(item => item.answer.trim()).map(item => [item.question, item.answer]))
    const result = await getPlanGuide(props.project, data)
    input.value.answers = [...new Set([...earlier.keys(), ...result.questions])].slice(0, 4)
      .map(question => ({ question, answer: earlier.get(question) ?? '' }))
    asked.value = true
  } catch { /* The request handler presents the error. */ }
  finally { guiding.value = false }
}
async function generate() {
  if (waiting.value || !ready.value) return
  generating.value = true
  try {
    const data = await requestData()
    if (!data) return
    const key = JSON.stringify(data)
    if (previous?.key !== key) previous = { key, id: crypto.randomUUID() }
    const result = await generatePlan(props.project, { ...data, requestId: previous.id })
    emit('generated', result)
    emit('update:open', false)
    ElMessage.success('已保存计划草案')
  } catch { /* The request handler presents the error. */ }
  finally { generating.value = false }
}
</script>

<style scoped>
.plan-wizard-steps { margin-bottom: 18px; }
.plan-wizard-questions { margin: 14px 0; padding: 12px; border: 1px solid var(--el-border-color-lighter); border-radius: 8px; }
.plan-wizard-questions :deep(.el-form-item) { margin: 0; }
</style>
