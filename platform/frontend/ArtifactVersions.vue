<template>
  <section class="dlc-stack" aria-label="文件版本历史">
    <header class="dlc-card-heading">
      <h3>文件版本历史</h3>
      <div class="dlc-actions">
        <el-button link @click="load">刷新</el-button>
        <el-button v-if="editable && kind === 'requirement'" type="primary" plain @click="emit('regenerate')">再次生成 PRD</el-button>
      </div>
    </header>
    <el-alert v-if="readError" type="error" title="无法加载文件版本，请刷新重试。" :closable="false" />
    <el-tag v-if="kind === 'prototype' && active" type="primary">当前查看 · 原型 {{ versionLabel(active) }}</el-tag>
    <el-table v-if="rows.length || legacy" :data="rows" row-key="id" :row-class-name="rowClass">
      <el-table-column :label="kind === 'requirement' ? '生成稿编号' : '版本'" min-width="130">
        <template #default="{ row }">
          <strong>{{ row.number ? versionLabel(row) : '生成任务' }}</strong>
          <div class="dlc-muted">{{ row.legacy ? '历史原型' : new Date(row.createdAt).toLocaleString('zh-CN') }}</div>
          <small v-if="row.baseId || row.basePublished" class="dlc-muted">基于 {{ row.basePublished ? `PRD v${row.basePublished}.0` : baseVersion(row.baseId) }}</small>
          <div v-if="row.style" class="dlc-muted">{{ styleLabel(row.style) }}</div>
        </template>
      </el-table-column>
      <el-table-column label="状态" min-width="145">
        <template #default="{ row }">
          <el-tag v-if="row.publishedNumber || (kind === 'prototype' && row.id === currentPrototype?.id)"
            :type="kind === 'prototype' || row.publishedNumber === published ? 'success' : 'info'">
            {{ kind === 'prototype' ? '当前版本' : `${row.publishedNumber === published ? '当前定稿' : '历史定稿'} · PRD v${row.publishedNumber}.0` }}
          </el-tag>
          <el-tag v-else :type="row.status === 'failed' ? 'danger' : row.status === 'succeeded' ? 'success' : 'info'">{{ labels[row.status] }}</el-tag>
          <p v-if="row.error || row.model" class="dlc-muted">{{ row.error || row.model }}</p>
        </template>
      </el-table-column>
      <el-table-column label="修改意见" min-width="135" show-overflow-tooltip>
        <template #default="{ row }">{{ row.feedback || '—' }}</template>
      </el-table-column>
      <el-table-column label="操作" min-width="230">
        <template #default="{ row }">
          <template v-if="row.status === 'succeeded'">
            <el-button v-if="kind === 'prototype'" link :aria-pressed="row.id === active?.id" @click="select(row)">选择 {{ versionLabel(row) }}</el-button>
            <el-button link type="primary" @click="preview(row)">{{ kind === 'prototype' ? '新页签预览' : '查看正文' }}</el-button>
            <el-button link type="primary" @click="download(row)">{{ kind === 'prototype' ? '下载 HTML' : '下载 Word' }}</el-button>
            <el-button v-if="editable" link type="primary" @click="emit('regenerate', row.legacy ? undefined : row)">{{ kind === 'prototype' ? '按意见再生成' : '基于此版再生成' }}</el-button>
            <el-button v-if="kind === 'requirement' && owner && (!row.publishedNumber || row.publishedNumber !== published)"
              link type="primary" :disabled="acting" @click="publish(row)">设为当前定稿</el-button>
            <el-button v-if="kind === 'prototype' && editable && !row.legacy && !row.publishedNumber" link type="primary"
              :disabled="acting" @click="publish(row)">设为当前版本</el-button>
            <el-button v-if="kind === 'prototype' && editable && row.publishedNumber && router.hasRoute('DlcProposals')" link type="primary"
              @click="router.push({ name: 'DlcProposals', query: { project, prototype: row.id } })">生成售前方案</el-button>
          </template>
          <el-button v-else-if="editable && row.status === 'failed'" link type="primary" :disabled="acting" @click="retry(row)">重试</el-button>
          <template v-if="editable && kind === 'prototype' && row.status === 'failed'">
            <el-button link type="primary" :disabled="acting" @click="chooseRetryModel(row)">换模型重试</el-button>
            <el-button link @click="emit('regenerate', row)">调整后再生成</el-button>
          </template>
        </template>
      </el-table-column>
    </el-table>
    <ArtifactTrace v-if="kind === 'prototype' && active && !active.legacy" :project="project" kind="prototype"
      :id="artifact" :version-id="active.id" />
    <el-empty v-else-if="loaded && !readError" description="暂无生成文件" :image-size="52" />
  </section>

  <el-dialog v-model="previewOpen" :title="`${title} · 生成稿 G${previewNumber}`" width="min(800px, 94vw)">
    <div class="dlc-stack">
      <section v-for="[key, label] in prdSections" :key="key">
        <h3>{{ label }}</h3><p class="dlc-prose dlc-artifact-text">{{ content[key] }}</p>
      </section>
    </div>
  </el-dialog>
  <el-dialog :model-value="!!retryRow" title="换模型重试" width="min(520px, 94vw)" :close-on-click-modal="!acting"
    @update:model-value="open => { if (!open) retryRow = undefined }">
    <el-form label-position="top" @submit.prevent="submitModelRetry">
      <p class="dlc-muted">沿用该任务的定稿需求、模板、参考资料、技能和修改意见，在同一个原型下生成新版本。</p>
      <el-form-item label="重试模型" required>
        <el-select v-model="retryModelId" aria-label="重试模型" class="dlc-form-wide" :loading="loadingModels" placeholder="选择启用的模型">
          <el-option v-for="model in retryModels" :key="model.id" :value="model.id" :label="`${model.name} · ${model.cloud ? '公网' : '内网'}`" />
        </el-select>
      </el-form-item>
      <el-button type="primary" native-type="submit" :loading="acting" :disabled="!retryModelId || loadingModels">提交重试</el-button>
    </el-form>
  </el-dialog>
</template>

<script setup lang="ts">
import { ElMessage, ElMessageBox } from 'element-plus'
import { useRouter } from 'vue-router'
import ArtifactTrace from './ArtifactTrace.vue'
import { confirmCloudUsage, generationOptions } from './ai'
import type { ModelChoice } from './ai'
import { styleLabel } from './prototypeStyle'
import type { PrototypeStyle } from './prototypeStyle'
import { artifactFile, downloadArtifact, legacyHtml, prdSections, previewHtml, publishArtifact, readPrd, retryArtifact, versionsOf } from './artifacts'
import type { ArtifactKind, ArtifactRevision } from './artifacts'

const props = defineProps<{ project: number; kind: ArtifactKind; artifact: string; title: string; refreshKey: number;
  editable: boolean; owner?: boolean; published?: number; legacy?: boolean; selected?: string; legacyStyle?: PrototypeStyle }>()
const router = useRouter()
const emit = defineEmits<{ regenerate: [row?: ArtifactRevision]; published: [number: number];
  select: [id: string]; viewPublished: [number: number] }>()
type Row = ArtifactRevision & { legacy?: boolean }
const versions = ref<ArtifactRevision[]>([])
const loaded = ref(false)
const readError = ref(false)
const acting = ref(false)
const previewOpen = ref(false)
const previewNumber = ref(0)
const content = ref<Record<string, string>>({})
const retryRow = ref<Row>()
const retryModelId = ref<string>()
const retryModels = ref<ModelChoice[]>([])
const loadingModels = ref(false)
const labels = { queued: '排队中', running: '生成中', succeeded: '已生成', failed: '失败' }
const rows = computed<Row[]>(() => props.legacy
  ? [...versions.value, { id: 'legacy', kind: props.kind, artifactId: props.artifact, status: 'succeeded', number: 1,
    legacy: true, cloud: false, feedback: '', createdAt: '', style: props.legacyStyle }] : versions.value)
let requested = 0
let previewRequested = 0
const currentPrototype = computed(() => rows.value.find(row => row.publishedNumber)
  ?? rows.value.find(row => row.status === 'succeeded'))
const active = computed(() => rows.value.find(row => row.id === props.selected && row.status === 'succeeded')
  ?? (props.kind === 'prototype' ? currentPrototype.value : undefined))
const versionLabel = (row: Row) => props.kind === 'requirement' ? `G${row.number}` : `v${row.number}`
const rowClass = ({ row }: { row: Row }) => row.id === active.value?.id ? 'dlc-selected-version' : ''

async function load() {
  const number = ++requested
  try {
    const value = await versionsOf(props.project, props.kind, props.artifact)
    if (number === requested) { versions.value = value; readError.value = false }
  } catch {
    if (number === requested) readError.value = true
  } finally {
    if (number === requested) loaded.value = true
  }
}

watch(() => props.artifact, () => { versions.value = []; loaded.value = false; retryRow.value = undefined; void load() }, { immediate: true })
watch(() => [props.artifact, props.selected], () => { previewRequested++; previewOpen.value = false })
watch(() => props.refreshKey, () => { void load() })
const timer = setInterval(() => {
  if (versions.value.some(row => row.status === 'queued' || row.status === 'running')) void load()
}, 1600)
onUnmounted(() => { clearInterval(timer); requested++; previewRequested++ })

function baseVersion(id: string) {
  const row = versions.value.find(row => row.id === id)
  return row ? versionLabel(row) : '—'
}
const filePath = (row: Row) => row.legacy ? legacyHtml(props.project, props.artifact) : artifactFile(props.project, row.id)
const fileName = (row: Row) => `${props.title}-${versionLabel(row)}.${props.kind === 'prototype' ? 'html' : 'docx'}`

function download(row: Row) { void downloadArtifact(filePath(row), fileName(row)).catch(() => undefined) }
function select(row: Row) { emit('select', row.id) }

async function preview(row: Row) {
  if (props.kind === 'prototype') { select(row); await previewHtml(filePath(row), fileName(row)); return }
  const selection = ++previewRequested
  if (row.publishedNumber) { emit('viewPublished', row.publishedNumber); return }
  try {
    const value = await readPrd(props.project, row.id)
    if (selection !== previewRequested) return
    content.value = value
    previewNumber.value = row.number ?? 0
    previewOpen.value = true
  } catch { /* The request handler presents the error. */ }
}

async function publish(row: Row) {
  const isPrd = props.kind === 'requirement'
  if (!await ElMessageBox.confirm(`将文件 ${versionLabel(row)} 设为${isPrd ? '当前定稿' : '当前版本'}？`, isPrd ? '确认需求定稿' : '确认原型版本', {
    type: 'warning', confirmButtonText: isPrd ? '设为定稿' : '设为当前版本', cancelButtonText: '取消'
  }).then(() => true, () => false)) return
  acting.value = true
  try {
    const number = await publishArtifact(props.project, row.id)
    await load()
    if (!isPrd) select(row)
    emit('published', number)
    ElMessage.success(isPrd ? '当前定稿已更新' : '当前原型版本已更新')
  } catch { /* The request handler presents the error. */ }
  finally { acting.value = false }
}

async function chooseRetryModel(row: Row) {
  retryRow.value = row
  retryModelId.value = undefined
  retryModels.value = []
  loadingModels.value = true
  try {
    const options = await generationOptions(props.project, 'prototype')
    if (retryRow.value?.id === row.id) retryModels.value = options.models
  } catch { /* The request handler presents the error. */ }
  finally { if (retryRow.value?.id === row.id) loadingModels.value = false }
}

function submitModelRetry() {
  const row = retryRow.value
  const model = retryModels.value.find(item => item.id === retryModelId.value)
  if (row && model) void retry(row, model)
}

async function retry(row: Row, model?: ModelChoice) {
  if (acting.value) return
  acting.value = true
  try {
    const cloud = model?.cloud ?? row.cloud
    if (cloud && !await confirmCloudUsage('本次文件生成所用的模板、来源资料、历史版本、修改意见和已选技能', model)) return
    await retryArtifact(props.project, row.id, cloud, model?.id)
    retryRow.value = undefined
    ElMessage.success('重试任务已提交')
    await load()
  } catch { /* The request handler presents the error. */ }
  finally { acting.value = false }
}
</script>

<style scoped>
.dlc-artifact-text { white-space: pre-wrap; overflow-wrap: anywhere; }
:deep(.el-table__row.dlc-selected-version > td) { background: var(--el-color-primary-light-9); }
</style>
