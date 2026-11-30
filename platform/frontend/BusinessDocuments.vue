<template>
  <main class="dlc-workspace" v-loading="loading">
    <header class="dlc-heading">
      <div><div class="dlc-eyebrow">{{ brand.name }} · {{ kind === 'operations' ? '运维服务' : '售前拓展' }}</div>
        <h1>{{ businessNames[kind] }}</h1><p>{{ descriptions[kind] }}</p>
      </div>
      <el-select v-if="projects.length" :model-value="project?.id" aria-label="当前项目" filterable class="dlc-current-project"
        @change="(id: number) => router.replace({ query: { project: id } })">
        <el-option v-for="item in projects" :key="item.id" :label="item.name" :value="item.id" />
      </el-select>
    </header>
    <el-empty v-if="!project && !loading" class="dlc-card" description="创建项目后即可生成文件。">
      <RouterLink class="dlc-source-link" to="/dlc/projects">前往项目概览</RouterLink>
    </el-empty>
    <section v-else-if="project" class="dlc-card dlc-stack">
      <header class="dlc-card-heading">
        <div><h2>文件版本历史</h2><p>{{ rows.length }} 次生成</p></div>
        <div class="dlc-actions"><el-button @click="refresh">刷新</el-button>
          <el-button v-if="editable" type="primary" @click="open()">新建{{ businessNames[kind] }}</el-button></div>
      </header>
      <el-table :data="rows" row-key="id">
        <el-table-column label="文件" min-width="180"><template #default="{ row }">
          <strong>{{ row.title }}</strong><div class="dlc-muted">{{ row.format.toUpperCase() }} · {{ row.number ? 'v' + row.number : '生成任务' }}</div>
          <small class="dlc-muted">{{ new Date(row.createdAt).toLocaleString('zh-CN') }}</small>
        </template></el-table-column>
        <el-table-column label="状态" min-width="135"><template #default="{ row }">
          <el-tag :type="row.publishedNumber ? 'success' : row.status === 'failed' ? 'danger' : 'info'">
            {{ row.publishedNumber ? '已确认' : states[row.status as keyof typeof states] }}</el-tag>
          <p v-if="row.error || row.model" class="dlc-muted">{{ row.error || row.model }}</p>
        </template></el-table-column>
        <el-table-column prop="feedback" label="修改意见" show-overflow-tooltip />
        <el-table-column label="操作" min-width="240"><template #default="{ row }">
          <template v-if="row.status === 'succeeded'">
            <el-button link type="primary" @click="preview(row)">{{ editable && !row.publishedNumber ? '查看并确认' : '查看内容' }}</el-button>
            <el-button v-if="row.publishedNumber" link type="primary" @click="download(row)">下载文件</el-button>
            <el-button v-if="editable" link @click="open(row)">按意见再生成</el-button>
          </template>
          <el-button v-else-if="editable && row.status === 'failed'" link type="primary" @click="retry(row)">重试</el-button>
        </template></el-table-column>
        <template #empty><el-empty description="暂无生成记录" :image-size="70" /></template>
      </el-table>
    </section>

    <el-dialog v-model="dialog" :title="base ? '基于历史版本再生成' : '新建' + businessNames[kind]" width="min(800px, 94vw)">
      <el-form label-position="top" @submit.prevent="submit">
        <div class="dlc-fields">
          <el-form-item label="文件标题" required><el-input v-model="input.title" aria-label="文件标题" maxlength="120" /></el-form-item>
          <el-form-item v-if="kind !== 'operations'" label="客户" required><el-input v-model="input.client" aria-label="客户" maxlength="120" /></el-form-item>
          <el-form-item v-else label="报告周期" required>
            <el-date-picker v-model="dates" type="daterange" value-format="YYYY-MM-DD" start-placeholder="开始日期" end-placeholder="结束日期" />
          </el-form-item>
        </div>
        <el-form-item :label="notesLabel"><el-input v-model="input.notes" :aria-label="notesLabel" type="textarea" :rows="4" maxlength="14000" /></el-form-item>
        <template v-if="kind === 'proposal'">
          <div class="dlc-fields">
            <el-form-item label="客户行业"><el-input v-model="input.industry" aria-label="客户行业" maxlength="120" /></el-form-item>
            <el-form-item label="企业规模"><el-input v-model="input.size" aria-label="企业规模" maxlength="120" /></el-form-item>
          </div>
          <el-form-item label="竞品信息"><el-input v-model="input.competitors" aria-label="竞品信息" type="textarea" maxlength="3000" /></el-form-item>
        </template>
        <section v-if="kind === 'quote'" class="dlc-stack dlc-quote-lines">
          <header class="dlc-card-heading">
            <div><h3>产品与服务明细</h3><p v-if="!office.prices.length">请在企业配置的生成模板页添加报价价格目录。</p></div>
            <div class="dlc-actions">
              <el-button :disabled="!office.prices.length || !input.notes.trim() || !choice.template" :loading="busy" @click="suggest">AI 建议条目</el-button>
              <el-button :disabled="!office.prices.length || input.quantities.length >= 100" @click="addLine">添加条目</el-button>
            </div>
          </header>
          <div v-for="(line, i) in input.quantities" :key="i" class="dlc-quote-line">
            <el-select v-model="line.code" filterable aria-label="目录条目" placeholder="选择产品或服务" class="dlc-form-wide">
              <el-option v-for="item in office.prices" :key="item.code" :value="item.code" :label="`${item.name} · ${item.code} · ¥${item.price}/${item.unit}`" />
            </el-select>
            <el-input-number v-model="line.quantity" aria-label="数量" :min="0.0001" :max="9999999" :precision="4" />
            <el-button link type="danger" @click="input.quantities.splice(i, 1)">移除</el-button>
          </div>
          <div class="dlc-fields">
            <el-form-item label="折扣减免 %"><el-input-number v-model="input.discount" aria-label="折扣减免" :min="0" :max="100" :precision="2" /></el-form-item>
            <el-form-item label="税率 %"><el-input-number v-model="input.tax" aria-label="税率" :min="0" :max="100" :precision="2" /></el-form-item>
          </div>
        </section>
        <template v-if="kind === 'operations'">
          <div class="dlc-fields">
            <el-form-item label="工单总数"><el-input-number v-model="input.metrics.tickets" aria-label="工单总数" :min="0" :precision="0" /></el-form-item>
            <el-form-item label="SLA 达标工单数"><el-input-number v-model="input.metrics.withinSla" aria-label="SLA 达标工单数" :min="0" :precision="0" /></el-form-item>
            <el-form-item label="累计首次响应分钟"><el-input-number v-model="input.metrics.responseMinutes" aria-label="累计首次响应分钟" :min="0" :precision="2" /></el-form-item>
          </div>
        </template>
        <el-form-item v-if="kind !== 'quote'" label="上传素材">
          <input :key="fileKey" type="file" aria-label="业务素材" multiple accept=".xlsx,.pdf,.docx,.pptx,.txt,.md,.csv"
            @change="files = [...(($event.target as HTMLInputElement).files ?? [])]" />
          <p class="dlc-muted">单个文件最大 4 MB，一次可引用 8 份。{{ input.materials.length ? `已继承 ${input.materials.length} 份素材。` : '' }}</p>
          <p v-if="kind === 'operations'" class="dlc-muted">Excel 首行使用「工单编号」「首次响应分钟」「SLA达标」可自动计算指标。</p>
          <el-button v-if="input.materials.length" link @click="input.materials = []">清除继承素材</el-button>
        </el-form-item>
        <div class="dlc-fields">
          <el-form-item v-if="formats.length > 1" label="输出格式">
            <el-select v-model="input.format" aria-label="输出格式" @change="layoutKey = ''">
              <el-option v-for="format in formats" :key="format" :label="officeNames[format]" :value="format" />
            </el-select>
          </el-form-item>
          <el-form-item label="文件版式">
            <el-select v-model="layoutKey" aria-label="文件版式" placeholder="默认版式" clearable class="dlc-form-wide">
              <el-option v-for="item in layouts" :key="item.id" :label="`${item.name} · v${item.version}`" :value="item.id" />
            </el-select>
          </el-form-item>
        </div>
        <GenerationOptions v-model:choice="choice" :options="matchedGeneration" require-template />
        <el-form-item v-if="base" label="修改意见"><el-input v-model="feedback" aria-label="修改意见" type="textarea" maxlength="4000" /></el-form-item>
        <el-button type="primary" native-type="submit" :loading="busy" :disabled="!ready">提交生成</el-button>
      </el-form>
    </el-dialog>

    <el-dialog v-model="reviewOpen" :title="`${review?.title ?? ''} · v${review?.number ?? ''}`" width="min(840px, 94vw)">
      <section v-if="content && review" class="dlc-stack">
        <dl v-if="Object.keys(content.metrics).length" class="dlc-fields">
          <div v-for="(value, key) in content.metrics" :key="key"><dt>{{ key }}</dt><dd>{{ value }}</dd></div>
        </dl>
        <el-table v-if="content.lines.length" :data="content.lines">
          <el-table-column prop="name" label="产品或服务" />
          <el-table-column prop="quantity" label="数量" />
          <el-table-column prop="unitPrice" label="单价" />
          <el-table-column prop="net" label="折后金额" />
          <el-table-column prop="tax" label="税额" />
          <el-table-column prop="total" label="含税合计" />
        </el-table>
        <el-form v-if="canConfirm" label-position="top" @submit.prevent="confirm">
          <section v-for="(section, i) in content.sections" :key="i">
            <el-form-item :label="`章节 ${i + 1}`"><el-input v-model="section.title" maxlength="100" /></el-form-item>
            <el-form-item label="正文"><el-input v-model="section.text" type="textarea" :rows="4" maxlength="2500" /></el-form-item>
          </section>
          <el-button type="primary" :loading="busy" native-type="submit">确认导出</el-button>
        </el-form>
        <section v-for="section in canConfirm ? [] : content.sections" :key="section.title">
          <h3>{{ section.title }}</h3><p class="dlc-office-text">{{ section.text }}</p>
        </section>
        <ArtifactTrace v-if="project" :project="project.id" :kind="kind" :id="review.artifactId" :version-id="review.id" />
      </section>
    </el-dialog>
  </main>
</template>

<script setup lang="ts">
import { ElMessage } from 'element-plus'
import request from '@/config/axios'
import { useRoute, useRouter } from 'vue-router'
import { brand } from './brand'
import { confirmCloudUsage, generationOptions, generationRequest, mockChoice } from './ai'
import type { GenerationChoice, GenerationOptions as Options } from './ai'
import ArtifactTrace from './ArtifactTrace.vue'
import GenerationOptions from './GenerationOptions.vue'
import { artifactFile, artifactVersions, downloadArtifact, enqueue, retryArtifact, versionsOf } from './artifacts'
import type { ArtifactRevision } from './artifacts'
import { businessNames, loadOffice, officeFormats, officeNames } from './office'
import type { BusinessKind, OfficeContent, OfficeDraft, OfficeInput, OfficeOptions } from './office'
import { endpoint, upload } from './workspace'
import type { Project } from './workspace'
import './workspace.css'

const route = useRoute()
const router = useRouter()
const kind = computed<BusinessKind>(() => route.name === 'DlcQuotes' ? 'quote' : route.name === 'DlcProposals' ? 'proposal' : 'operations')
const project = computed(() => projects.value.find(item => String(item.id) === route.query.project) ?? projects.value[0])
const projects = ref<Project[]>([])
const rows = ref<ArtifactRevision[]>([])
const loading = ref(false)
const busy = ref(false)
const dialog = ref(false)
const reviewOpen = ref(false)
const base = ref<ArtifactRevision>()
const review = ref<ArtifactRevision>()
const content = ref<OfficeContent>()
const choice = ref<GenerationChoice>(mockChoice())
const generation = ref<Options>()
const office = ref<OfficeOptions>({ layouts: [], prices: [] })
const formats = computed(() => officeFormats[kind.value])
const emptyInput = (): OfficeInput => ({ title: '', format: formats.value[0], client: '', notes: '', industry: '', size: '', competitors: '',
  materials: [], quantities: [], tax: 0, discount: 0, metrics: {} })
const input = ref(emptyInput())
const matchedGeneration = computed(() => generation.value && ({ ...generation.value,
  templates: generation.value.templates.filter(template => !template.format || template.format === input.value.format) }))
const dates = ref<[string, string] | null>(null)
const layoutKey = ref('')
const layouts = computed(() => office.value.layouts.filter(item => item.purpose === kind.value && item.format === input.value.format))
const files = ref<File[]>([])
const fileKey = ref(0)
const feedback = ref('')
const editable = computed(() => project.value && project.value.access !== 'viewer')
const canConfirm = computed(() => editable.value && !review.value?.publishedNumber)
const ready = computed(() => input.value.title.trim() && choice.value.template && (kind.value === 'operations' ? dates.value &&
  (input.value.notes.trim() || files.value.length || input.value.materials.length) : input.value.client.trim() &&
    (kind.value === 'quote' ? input.value.quantities.length && input.value.quantities.every(item => item.code && item.quantity > 0)
      : input.value.notes.trim())))
const descriptions = { quote: '按企业目录核价，核对后导出 Excel 报价单。', proposal: '基于商机与需求整理提纲，导出可编辑的 PPT。',
  operations: '从运维过程资料生成 Word 或 PPT，并保留历次版本。' }
const notesLabel = computed(() => kind.value === 'quote' ? '采购需求与服务说明' : kind.value === 'proposal' ? '客户需求与商机线索' : '运维过程记录')
const states = { queued: '排队中', running: '生成中', failed: '失败', succeeded: '待确认' }
let requested = 0

async function refresh() {
  const key = ++requested
  const item = project.value
  if (!item) return
  try {
    const results = await versionsOf(item.id, kind.value)
    if (key === requested) rows.value = results
  } catch { /* The request handler presents the error. */ }
}
watch([() => project.value?.id, kind], () => { rows.value = []; dialog.value = false; reviewOpen.value = false; void refresh() })
watch(() => input.value.format, () => {
  if (!matchedGeneration.value?.templates.some(template => template.id === choice.value.template)) {
    choice.value.template = matchedGeneration.value?.templates[0]?.id
  }
})
const timer = setInterval(() => {
  if (rows.value.some(row => row.status === 'queued' || row.status === 'running')) void refresh()
}, 1500)
onUnmounted(() => { ++requested; clearInterval(timer) })
onMounted(async () => {
  loading.value = true
  try { projects.value = await request.get<Project[]>({ url: endpoint }) }
  catch { /* The request handler presents the error. */ }
  finally { loading.value = false }
})

function addLine() { input.value.quantities.push({ code: '', quantity: 1 }) }
async function suggest() {
  const item = project.value
  if (!item || busy.value) return
  busy.value = true
  try {
    const config = await generationRequest('quote', matchedGeneration.value, choice.value, { brief: input.value.notes.trim() })
    if (!config) return
    const proposed = await request.post<OfficeInput['quantities']>({ url: `/dlc/office/projects/${item.id}/quote-suggestions`, data: config, timeout: 290000 })
    if (item.id !== project.value?.id) return
    const existing = new Set(input.value.quantities.map(line => line.code))
    const newLines = proposed.filter(line => !existing.has(line.code)).slice(0, 100 - input.value.quantities.length)
    input.value.quantities.push(...newLines)
    if (newLines.length) ElMessage.success('已添加建议条目，请核对产品和数量')
    else ElMessage.info('暂无可新增的目录条目')
  } catch { /* The request handler presents the error. */ }
  finally { busy.value = false }
}
async function open(row?: ArtifactRevision) {
  const item = project.value
  const purpose = kind.value
  if (!item || busy.value) return
  busy.value = true
  try {
    const [available, options, draft] = await Promise.all([loadOffice(), generationOptions(item.id, purpose),
      row ? request.get<OfficeDraft>({ url: `${artifactVersions(item.id)}/${row.id}/office` }) : Promise.resolve(undefined)])
    if (item.id !== project.value?.id || purpose !== kind.value) return
    office.value = available
    generation.value = options
    input.value = draft?.input ?? emptyInput()
    input.value.materials ??= []
    input.value.quantities ??= []
    dates.value = input.value.from && input.value.to ? [input.value.from, input.value.to] : null
    layoutKey.value = input.value.layout?.id ?? ''
    const availableTemplates = matchedGeneration.value?.templates ?? []
    choice.value = { ...mockChoice(draft?.skills), template: availableTemplates.find(template => template.id === draft?.template)?.id ?? availableTemplates[0]?.id,
      model: options.models.find(model => model.id === draft?.model)?.id,
      documents: (draft?.documents ?? []).filter(id => options.documents.some(doc => doc.id === id)) }
    feedback.value = ''; files.value = []; fileKey.value++; base.value = row; dialog.value = true
  } catch { /* The request handler presents the error. */ }
  finally { busy.value = false }
}
async function submit() {
  const item = project.value
  if (!item || busy.value || !ready.value) return
  const purpose = kind.value
  const copy = { ...input.value }
  const previous = base.value
  const selectedLayout = layouts.value.find(entry => entry.id === layoutKey.value)
  copy.layout = selectedLayout && { id: selectedLayout.id, version: selectedLayout.version }
  if (purpose === 'operations') [copy.from, copy.to] = dates.value ?? []
  if (copy.materials.length + files.value.length > 8 || files.value.some(file => file.size > 4 * 1024 * 1024)) {
    ElMessage.warning('最多 8 份素材，单个文件不超过 4 MB。'); return
  }
  busy.value = true
  try {
    const config = await generationRequest(purpose, matchedGeneration.value, choice.value, {}, !!previous)
    if (!config) return
    const attachments = await Promise.all(files.value.map(file => upload(item, file)))
    copy.materials = [...copy.materials, ...attachments.map(entry => entry.id)]
    const sameSeries = previous?.format === copy.format ? previous : undefined
    await enqueue(item.id, { kind: purpose, artifactId: sameSeries?.artifactId, baseId: sameSeries?.id, feedback: feedback.value,
      request: config, office: copy })
    dialog.value = false
    await refresh()
    ElMessage.success('已提交后台生成')
  } catch { /* The request handler presents the error. */ }
  finally { busy.value = false }
}

async function preview(row: ArtifactRevision) {
  const item = project.value
  if (!item) return
  const value = await request.get<OfficeContent>({ url: `${artifactVersions(item.id)}/${row.id}/content` }).catch(() => undefined)
  if (value && item.id === project.value?.id) { review.value = row; content.value = value; reviewOpen.value = true }
}
async function confirm() {
  const item = project.value
  if (!item || !review.value || !content.value || busy.value) return
  busy.value = true
  try {
    const row = review.value
    await request.post({ url: `${artifactVersions(item.id)}/${row.id}/office-confirm`, data: { sections: content.value.sections } })
    reviewOpen.value = false
    await refresh()
    await download(row, item.id)
  } catch { /* The request handler presents the error. */ }
  finally { busy.value = false }
}
async function retry(row: ArtifactRevision) {
  const item = project.value
  if (!item || busy.value) return
  busy.value = true
  try {
    if (row.cloud && !await confirmCloudUsage('原任务信息、素材和参考资料')) return
    await retryArtifact(item.id, row.id, row.cloud)
    await refresh()
  } catch { /* The request handler presents the error. */ }
  finally { busy.value = false }
}
function download(row: ArtifactRevision, id = project.value?.id) {
  return id ? downloadArtifact(artifactFile(id, row.id), `${row.title}-v${row.number}.${row.format}`).catch(() => undefined) : Promise.resolve()
}
</script>

<style scoped>
.dlc-quote-lines { margin-bottom: 12px; }
.dlc-quote-line { display: grid; grid-template-columns: minmax(120px, 1fr) auto auto; gap: 8px; align-items: center; }
.dlc-office-text { white-space: pre-wrap; overflow-wrap: anywhere; }
</style>
