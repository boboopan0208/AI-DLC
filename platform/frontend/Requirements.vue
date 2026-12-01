<template>
  <div class="dlc-split">
    <section class="dlc-card" aria-labelledby="requirement-list">
      <header class="dlc-card-heading"><h2 id="requirement-list">需求列表</h2>
        <el-button v-if="canEdit" type="primary" :icon="Plus" @click="openCreate">新建需求</el-button>
      </header>
      <div class="dlc-row-list" v-if="requirements.length">
        <button v-for="item in requirements" :key="item.id" class="dlc-list-button" type="button"
          :aria-pressed="current?.id === item.id" @click="select(item)">
          <strong>{{ item.title }}</strong>
          <small>{{ item.id }} · {{ item.versions.length ? `v${item.currentVersion ?? item.versions[0].number}.0` : '未定版' }}{{ item.draft ? ' · 有草稿' : '' }}</small>
        </button>
      </div>
      <el-empty v-else description="暂无需求" :image-size="75" />
    </section>

    <section v-if="current" class="dlc-card dlc-stack" aria-label="需求文档">
      <header class="dlc-card-heading">
        <div><h2>{{ current.title }}</h2><p>{{ current.id }} · {{ current.projectType }} · {{ current.industry }} · {{ current.complexity }}</p></div>
        <el-tag :type="version ? 'success' : 'warning'" effect="light">
          {{ version ? `当前查看 · PRD v${version.number}.0` : current.draft ? '当前查看 · 草稿' : '未定稿' }}
        </el-tag>
      </header>
      <div class="dlc-meta">
        <span v-if="current.brief" class="dlc-brief">需求简述：{{ current.brief }}</span>
        <el-button v-if="current.attachment" link type="primary" @click="downloadFile">下载素材 · {{ current.attachment.name }}</el-button>
      </div>
      <ArtifactTrace v-if="version?.fileId || !version" :project="project.id" kind="requirement" :id="current.id" :version-id="version?.fileId" />
      <ArtifactVersions :project="project.id" kind="requirement" :artifact="current.id" :title="current.title"
        :refresh-key="historyKey" :editable="canEdit" :owner="view.access === 'owner'" :published="publishedNumber"
        :selected="version?.fileId ?? (version ? `published:${version.number}` : undefined)" @view-published="number => select(current!, number)"
        @regenerate="openRegenerate" @published="publishedFile" />
      <div class="dlc-actions dlc-version-row" aria-label="需求版本">
        <el-button v-if="current.draft" :type="!version ? 'primary' : 'default'" plain @click="select(current, 'draft')">当前草稿</el-button>
        <el-button v-for="item in current.versions" :key="item.number" :type="version?.number === item.number ? 'primary' : 'default'"
          plain @click="select(current, item.number)">v{{ item.number }}.0</el-button>
        <el-button v-if="canEdit && !current.draft && current.versions.length" :loading="busy" @click="startRevision">创建修订草稿</el-button>
      </div>
      <template v-if="version">
        <div class="dlc-meta"><span>{{ version.number === publishedNumber ? '当前定稿' : '历史定稿' }} · {{ version.author }} · {{ version.date }} 确认</span>
          <el-button link type="primary" :icon="Download" @click="exportWord">导出 Word</el-button></div>
        <section v-for="[key, label] in publishedSections" :key="key" class="dlc-document-section">
          <h3>{{ label }}</h3><p class="dlc-prose">{{ version.fields[key] }}</p>
        </section>
        <div v-if="canEdit" class="dlc-actions">
          <el-button @click="openRegenerate(undefined, version.number)">基于此定稿再生成 PRD</el-button>
          <DeliveryWizard :key="current.id + ':' + version.number" :project="project"
            :source="{ id: current.id, number: version.number, title: current.title }" />
          <el-button :icon="Monitor" @click="followUp('prototypes')">从此版本生成原型</el-button>
          <el-button v-if="!view.workspace.plan" :icon="Calendar" @click="followUp('plan')">从此版本生成计划</el-button>
        </div>
      </template>
      <template v-else-if="current.draft">
        <section v-for="[key, label] in draftSections" :key="key" class="dlc-document-section">
          <div class="dlc-card-heading">
            <label :for="`dlc-field-${key}`">{{ label }}</label>
            <div v-if="canEdit" class="dlc-actions">
              <el-button link type="primary" :disabled="!editor[key]?.trim()" :aria-label="`AI 润色 ${label}`" @click="openPolish(key, label)">AI 润色</el-button>
              <el-button link type="primary" :icon="MagicStick" :aria-label="`模拟改写 ${label}`" @click="startRewrite(key, label)">模拟改写</el-button>
            </div>
          </div>
          <el-input v-if="canEdit" v-model="editor[key]" :id="`dlc-field-${key}`" :aria-label="label"
            type="textarea" :autosize="{ minRows: 2, maxRows: 8 }" maxlength="10000" />
          <p v-else class="dlc-prose">{{ editor[key] }}</p>
        </section>
        <div v-if="canEdit" class="dlc-actions">
          <el-button :loading="busy" :disabled="!complete" @click="saveDraft">保存草稿</el-button>
          <el-button v-if="view.access === 'owner'" type="primary" :loading="busy" :disabled="!complete" @click="publish">确认定版</el-button>
        </div>
      </template>
    </section>
    <el-empty v-else description="新建需求后，在这里编写、确认和导出需求文档。" class="dlc-card" />
  </div>

  <el-dialog v-model="createOpen" :title="regenerating ? '再次生成 PRD' : '新建需求'" width="min(580px, 94vw)" :close-on-click-modal="!creating">
    <el-form label-position="top" @submit.prevent="create">
      <template v-if="!regenerating">
      <el-form-item label="需求标题" required><el-input v-model="form.title" aria-label="需求标题" maxlength="120" /></el-form-item>
      <div class="dlc-fields">
        <el-form-item v-for="option in options" :key="option.key" :label="option.label">
          <el-select v-model="form[option.key]" :aria-label="option.label" class="dlc-form-wide">
            <el-option v-for="item in option.values" :key="item" :label="item" :value="item" />
          </el-select>
        </el-form-item>
      </div>
      <el-form-item label="需求简述">
        <el-input v-model="form.brief" type="textarea" aria-label="需求简述" :rows="4" maxlength="10000" placeholder="描述业务目标、用户和期望流程" />
      </el-form-item>
      <el-form-item label="来源素材">
        <div class="dlc-stack">
          <input :key="fileInputKey" type="file" aria-label="来源素材" accept=".txt,.md,.docx,.pdf" @change="setFile" />
          <p class="dlc-muted">支持 4 MB 以内的 TXT、Markdown、DOCX 或文本 PDF。未填简述时，将用附件中的文字生成草稿。</p>
        </div>
      </el-form-item>
      </template>
      <el-form-item v-else label="修改意见"><el-input v-model="feedback" aria-label="修改意见" type="textarea" :rows="4" maxlength="4000"
        placeholder="可填写需要补充或调整的内容" /></el-form-item>
      <GenerationOptions v-model:choice="choice" :options="matchingTemplates" :require-template="!!regenerating" />
      <div class="dlc-actions" style="justify-content: flex-end">
        <el-button :disabled="creating" @click="createOpen = false">取消</el-button>
        <el-button type="primary" native-type="submit" :loading="creating"
          :disabled="busy || (regenerating ? !choice.template : !form.title.trim() || (!form.brief.trim() && !file))">{{ choice.template ? '生成 Word PRD' : '模拟生成草稿' }}</el-button>
      </div>
    </el-form>
  </el-dialog>

  <el-dialog v-model="rewriteOpen" title="改写建议" width="min(530px, 94vw)">
    <el-form label-position="top" @submit.prevent="applyRewrite">
      <el-form-item :label="rewriteLabel"><el-input v-model="suggestion" aria-label="改写建议" type="textarea" :rows="6" maxlength="10000" /></el-form-item>
      <div class="dlc-actions" style="justify-content: flex-end">
        <el-button @click="rewriteOpen = false">取消</el-button>
        <el-button type="primary" native-type="submit" :disabled="!suggestion.trim()">应用到草稿</el-button>
      </div>
    </el-form>
  </el-dialog>

  <el-dialog v-model="polishOpen" :title="`AI 润色 · ${polishLabel}`" width="min(720px, 94vw)">
    <el-form label-position="top" @submit.prevent="runPolish">
      <el-form-item label="原文"><div class="dlc-polish-text">{{ polishSource }}</div></el-form-item>
      <ModelPicker v-if="polishModels.length" v-model:selection="polishModel" :models="polishModels" />
      <el-alert v-else-if="!polishLoading" title="暂无可用文本生成模型，请检查模型管理。" type="info" :closable="false" />
      <el-form-item v-if="polishResult" :label="`润色建议 · ${polishResult.model}`"><div class="dlc-polish-text">{{ polishResult.text }}</div></el-form-item>
      <el-alert v-if="polishChangedFacts" title="建议中的数字或编号发生变化，采纳前请核对。" type="warning" :closable="false" />
      <el-alert v-if="polishStale" title="当前草稿已变更，请关闭后重新发起润色。" type="warning" :closable="false" />
      <div class="dlc-actions dlc-polish-actions">
        <el-button @click="polishOpen = false">取消</el-button>
        <el-button native-type="submit" :loading="polishing || polishLoading" :disabled="!polishModels.length || polishStale">生成润色建议</el-button>
        <el-button v-if="polishResult" type="primary" :disabled="polishStale || polishing" @click="applyPolish">采纳到草稿</el-button>
      </div>
    </el-form>
  </el-dialog>
</template>

<script setup lang="ts">
import { Calendar, Download, MagicStick, Monitor, Plus } from '@element-plus/icons-vue'
import { ElMessage, ElMessageBox } from 'element-plus'
import { useRoute, useRouter } from 'vue-router'
import GenerationOptions from './GenerationOptions.vue'
import ArtifactVersions from './ArtifactVersions.vue'
import DeliveryWizard from './DeliveryWizard.vue'
import ArtifactTrace from './ArtifactTrace.vue'
import ModelPicker from './ModelPicker.vue'
import { confirmCloudUsage, generationRequest, generationOptions, mockChoice, numberTokens, polishSection, requirementOptions as options } from './ai'
import type { GenerationOptions as Options, ModelChoice, ModelSelection } from './ai'
import { download } from './docx'
import { downloadAttachment, sections, sourceKey, upload } from './workspace'
import type { Attachment, Fields, Requirement, WorkspaceProps } from './workspace'
import { artifactFile, downloadArtifact, enqueue, prdSections } from './artifacts'
import type { ArtifactRevision } from './artifacts'

const props = defineProps<WorkspaceProps>()
const route = useRoute()
const router = useRouter()
const requirements = computed(() => props.view.workspace.requirements)
const current = computed(() => requirements.value.find(item => item.id === route.query.requirement) ?? requirements.value[0])
const publishedNumber = computed(() => current.value?.currentVersion ?? current.value?.versions[0]?.number)
const version = computed(() => current.value?.versions.find(item => String(item.number) === route.query.version)
  ?? (route.query.version === 'draft' && current.value?.draft ? undefined
    : current.value?.versions.find(item => item.number === publishedNumber.value)))
const documentSections = (fields: Record<string, string | undefined> | undefined) => fields && 'features' in fields ? prdSections : sections
const publishedSections = computed(() => documentSections(version.value?.fields))
const draftSections = computed(() => documentSections(current.value?.draft))
const canEdit = computed(() => props.view.access !== 'viewer')
const emptyFields = (): Fields => ({ goal: '', scope: '', acceptance: '', questions: '' })
const editor = reactive<Record<string, string>>(emptyFields())
const complete = computed(() => draftSections.value.every(([key]) => editor[key]?.trim()))
const createOpen = ref(false)
const creating = ref(false)
const generation = ref<Options>()
const choice = ref(mockChoice())
const regenerating = ref<string>()
const base = ref<ArtifactRevision>()
const basePublished = ref<number>()
const feedback = ref('')
const historyKey = ref(0)
const rewriteOpen = ref(false)
const rewriteKey = ref('goal')
const rewriteLabel = ref('')
const suggestion = ref('')
const prompts: Record<string, string> = {
  goal: '评审时确认目标用户、业务价值和可衡量的结果。',
  scope: '评审时明确每个节点的责任人及退回后的处理路径。',
  acceptance: '验收时分别验证正常流程、退回流程和权限边界。',
  questions: '为每项待确认事项指定确认人和完成日期。'
}
const polishOpen = ref(false)
const polishing = ref(false)
const polishLoading = ref(false)
const polishKey = ref('')
const polishLabel = ref('')
const polishSource = ref('')
const polishTarget = ref('')
const polishDraft = shallowRef<Fields>()
const polishModels = ref<ModelChoice[]>([])
const polishModel = ref<ModelSelection>({ cloud: false })
const polishResult = ref<{ text: string; model: string }>()
let polishSession = 0
const polishStale = computed(() => !canEdit.value || !!version.value || current.value?.id !== polishTarget.value
  || current.value.draft !== polishDraft.value || editor[polishKey.value] !== polishSource.value)
const polishChangedFacts = computed(() => !!polishResult.value && numberTokens(polishSource.value) !== numberTokens(polishResult.value.text))
const file = ref<File>()
const uploaded = ref<Attachment>()
const fileInputKey = ref(0)
const initialForm = () => ({ title: '', brief: '', projectType: '企业应用', industry: '通用', complexity: '标准版' })
const form = reactive(initialForm())
const matchingTemplates = computed(() => generation.value && { ...generation.value,
  templates: generation.value.templates.filter(item => options.every(option => !item[option.key] || item[option.key] === form[option.key]))
    .sort((a, b) => options.filter(option => Boolean(b[option.key])).length - options.filter(option => Boolean(a[option.key])).length) })
watch(matchingTemplates, value => {
  if (choice.value.template && !value?.templates.some(item => item.id === choice.value.template)) choice.value = mockChoice(choice.value.skills)
})

watch(current, item => {
  for (const key of Object.keys(editor)) delete editor[key]
  Object.assign(editor, emptyFields(), item?.draft)
}, { immediate: true })
watch(polishOpen, open => { if (!open) polishSession++ }, { flush: 'sync' })
onUnmounted(() => { polishSession++ })

function select(item: Requirement, number?: number | 'draft') {
  return router.replace({ path: '/dlc/requirements', query: { project: props.project.id, requirement: item.id,
    version: number } })
}

function startRewrite(key: string, label: string) {
  rewriteKey.value = key
  rewriteLabel.value = label
  const prompt = prompts[key] ?? '评审时核对本节的事实、术语和例外情况。'
  suggestion.value = editor[key].includes(prompt) ? editor[key] : [editor[key], prompt].filter(Boolean).join('\n').slice(0, 10000)
  rewriteOpen.value = true
}

function applyRewrite() {
  editor[rewriteKey.value] = suggestion.value
  rewriteOpen.value = false
}

async function openPolish(key: string, label: string) {
  const item = current.value
  if (!item?.draft || !editor[key]?.trim()) return
  const session = ++polishSession
  polishTarget.value = item.id
  polishDraft.value = item.draft
  polishKey.value = key
  polishLabel.value = label
  polishSource.value = editor[key]
  polishModels.value = []
  polishModel.value = { cloud: false }
  polishResult.value = undefined
  polishing.value = false
  polishLoading.value = true
  polishOpen.value = true
  try {
    const { models } = await generationOptions(props.project.id, 'polish')
    if (session !== polishSession) return
    polishModels.value = models
  } catch { /* The request handler presents the error. */ }
  finally { if (session === polishSession) polishLoading.value = false }
}

async function runPolish() {
  if (polishing.value || polishLoading.value || polishStale.value || !polishModels.value.length) return
  const session = polishSession
  const selected = polishModels.value.find(model => model.id === polishModel.value.model)
  const allowCloud = selected?.cloud ?? polishModel.value.cloud
  polishing.value = true
  polishResult.value = undefined
  try {
    if (allowCloud && !await confirmCloudUsage('当前区块标题及正文', selected)) return
    if (session !== polishSession || polishStale.value) return
    const result = await polishSection(props.project.id, {
      requirement: polishTarget.value, section: polishKey.value, text: polishSource.value, model: selected?.id, allowCloud
    })
    if (session === polishSession) polishResult.value = result
  } catch { /* The request handler presents the error. */ }
  finally { if (session === polishSession) polishing.value = false }
}

function applyPolish() {
  if (polishStale.value || !polishResult.value) return
  editor[polishKey.value] = polishResult.value.text
  polishOpen.value = false
}

function followUp(target: 'prototypes' | 'plan') {
  if (current.value && version.value) void router.push({ path: `/dlc/${target}`,
    query: { project: props.project.id, source: sourceKey({ id: current.value.id, number: version.value.number, title: current.value.title }) } })
}

function openCreate() {
  Object.assign(form, initialForm())
  file.value = undefined
  uploaded.value = undefined
  regenerating.value = undefined
  base.value = undefined
  basePublished.value = undefined
  feedback.value = ''
  openGeneration()
}

function openRegenerate(row?: ArtifactRevision, published?: number) {
  const item = current.value
  if (!item) return
  regenerating.value = item.id
  base.value = row
  basePublished.value = published
  feedback.value = ''
  Object.assign(form, { title: item.title, brief: item.brief, projectType: item.projectType, industry: item.industry, complexity: item.complexity })
  openGeneration()
}

function openGeneration() {
  choice.value = mockChoice(base.value?.skills)
  generation.value = undefined
  void generationOptions(props.project.id, 'requirement').then(value => {
    generation.value = value
    const template = matchingTemplates.value?.templates[0]
    if (value.models.length && template) choice.value.template = template.id
    if (value.models.length === 1) choice.value.model = value.models[0].id
  }).catch(() => undefined)
  fileInputKey.value++
  createOpen.value = true
}

function setFile(event: Event) {
  const input = event.target as HTMLInputElement
  const candidate = input.files?.[0]
  uploaded.value = undefined
  if (candidate && (!/\.(txt|md|docx|pdf)$/i.test(candidate.name) || candidate.size > 4 * 1024 * 1024 || !candidate.size)) {
    ElMessage.warning('请选择 4 MB 以内的 TXT、Markdown、DOCX 或 PDF 文件。')
    input.value = ''
    file.value = undefined
    return
  }
  file.value = candidate
}

async function create() {
  if (creating.value || (!regenerating.value && (!form.title.trim() || (!form.brief.trim() && !file.value)))) return
  creating.value = true
  try {
    const id = `REQ-${String(requirements.value.length + 1).padStart(3, '0')}`
    if (!regenerating.value && file.value && !uploaded.value) uploaded.value = await upload(props.project, file.value)
    if (choice.value.template) {
      const request = await generationRequest('requirement', generation.value, choice.value, {
        ...form, attachment: uploaded.value?.id, basePublished: basePublished.value
      }, !!regenerating.value)
      if (!request) return
      const job = await enqueue(props.project.id, { kind: 'requirement', artifactId: regenerating.value, baseId: base.value?.id, feedback: feedback.value, request })
      await props.refreshWorkspace()
      await router.replace({ query: { project: props.project.id, requirement: job.artifactId } })
      historyKey.value++
      createOpen.value = false
      ElMessage.success('PRD 生成任务已提交')
    } else if (!regenerating.value && await props.change('create-requirement', { ...form, attachment: uploaded.value?.id ?? '' })) {
      createOpen.value = false
      await router.replace({ query: { project: props.project.id, requirement: id } })
      ElMessage.success('需求草稿已生成')
    }
  } catch {
    // The platform request handler shows upload errors.
  } finally {
    creating.value = false
  }
}

async function publishedFile(number: number) {
  const id = current.value?.id
  await props.refreshWorkspace()
  const item = requirements.value.find(item => item.id === id)
  if (item) await select(item, number)
}

async function saveDraft() {
  if (current.value && await props.change('save-draft', { id: current.value.id, fields: { ...editor } })) {
    ElMessage.success('草稿已保存')
  }
}

async function startRevision() {
  const item = current.value
  if (item && await props.change('start-revision', { id: item.id, number: version.value?.number })) {
    await router.replace({ query: { project: props.project.id, requirement: item.id, version: 'draft' } })
    ElMessage.success('已创建修订草稿')
  }
}

async function publish() {
  const item = current.value
  if (!item) return
  const number = item.versions.length + 1
  const confirmed = await ElMessageBox.confirm(`确认后将锁定 v${number}.0，后续调整可创建修订草稿。`, '确认需求版本', {
    confirmButtonText: '确认定版', cancelButtonText: '取消', type: 'warning'
  }).then(() => true, () => false)
  if (confirmed && await props.change('publish-requirement', { id: item.id, fields: { ...editor } })) {
    await select(item, number)
    ElMessage.success('需求已定版')
  }
}

function exportWord() {
  if (current.value && version.value) {
    if (version.value.fileId) {
      void downloadArtifact(artifactFile(props.project.id, version.value.fileId), `${current.value.title}-v${version.value.number}.0.docx`).catch(() => undefined)
    } else download(props.project, { ...current.value, attachment: current.value.attachment?.name }, version.value, publishedSections.value)
  }
}

async function downloadFile() {
  if (current.value?.attachment) await downloadAttachment(props.project, current.value.attachment).catch(() => undefined)
}
</script>

<style scoped>
.dlc-document-section { display: grid; gap: 8px; padding: 14px 0 0; border-top: 1px solid var(--dlc-border); }
.dlc-document-section h3, .dlc-document-section label { font-size: 14px; font-weight: 650; }
.dlc-brief { max-width: 100%; white-space: pre-wrap; overflow-wrap: anywhere; max-height: 140px; overflow-y: auto; }
.dlc-version-row { padding: 4px 0; }
.dlc-polish-text { white-space: pre-wrap; overflow-wrap: anywhere; max-height: 240px; overflow: auto; width: 100%; }
.dlc-polish-actions { justify-content: flex-end; }
</style>
