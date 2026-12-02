<template>
  <main class="dlc-workspace" v-loading="loading">
    <header class="dlc-heading">
      <div><div class="dlc-eyebrow">{{ brand.name }} · {{ kind === 'operations' ? '运维服务' : '售前拓展' }}</div>
        <h1>{{ businessNames[kind] }}</h1><p>{{ descriptions[kind] }}</p>
      </div>
      <div v-if="projects.length" class="dlc-current-project">
        <span>当前项目</span>
        <el-select :model-value="project?.id" aria-label="当前项目" filterable
          @change="(id: number) => router.replace({ query: { project: id } })">
          <el-option v-for="item in projects" :key="item.id" :label="item.name" :value="item.id" />
        </el-select>
      </div>
    </header>
    <el-empty v-if="!project && !loading" class="dlc-card" description="创建项目后即可生成文件。">
      <RouterLink class="dlc-source-link" to="/dlc/projects">前往项目概览</RouterLink>
    </el-empty>
    <section v-else-if="project" class="dlc-card dlc-stack">
      <header class="dlc-card-heading">
        <div><h2>文件版本历史</h2><p>{{ visibleRows.length }} 次生成</p></div>
        <div class="dlc-actions"><el-button @click="refresh">刷新</el-button>
          <el-button v-if="editable" type="primary" @click="open()">新建{{ businessNames[kind] }}</el-button></div>
      </header>
      <div v-if="kind !== 'operations'" class="dlc-actions">
        <el-select v-model="sourceFilter" clearable filterable aria-label="按需求筛选" placeholder="全部需求" class="history-filter">
          <el-option label="未关联需求" value="none" />
          <el-option v-for="item in requirementOptions" :key="item.id" :label="item.title + ' · 全部版本'" :value="'req:' + item.id" />
          <el-option v-for="item in sourceOptions" :key="sourceKey(item)" :label="sourceLabel(item)" :value="sourceKey(item)" />
        </el-select>
        <el-select v-model="seriesFilter" clearable filterable aria-label="按文件筛选" placeholder="全部文件" class="history-filter">
          <el-option v-for="item in seriesOptions" :key="item.artifactId" :label="item.title || businessNames[kind]" :value="item.artifactId" />
        </el-select>
      </div>
      <el-table :data="visibleRows" row-key="id" :row-class-name="highlightedRow">
        <el-table-column label="文件" min-width="180"><template #default="{ row }">
          <strong>{{ row.title }}</strong><div class="dlc-muted">{{ row.format.toUpperCase() }} · {{ row.number ? 'v' + row.number : '生成任务' }}</div>
          <small class="dlc-muted">{{ new Date(row.createdAt).toLocaleString('zh-CN') }}</small>
        </template></el-table-column>
        <el-table-column v-if="kind !== 'operations'" label="关联定稿需求" min-width="175">
          <template #default="{ row }">
            <RouterLink v-if="rowSource(row)" :to="requirementLink(project, rowSource(row)!)" class="dlc-source-link">{{ sourceLabel(rowSource(row)!) }}</RouterLink>
            <span v-else class="dlc-muted">—</span>
          </template>
        </el-table-column>
        <el-table-column label="状态" min-width="135"><template #default="{ row }">
          <el-tag :type="row.publishedNumber ? 'success' : row.status === 'failed' ? 'danger' : 'info'">
            {{ officeState(row) }}</el-tag>
          <p v-if="row.error || row.model" class="dlc-muted">{{ row.error || row.model }}</p>
        </template></el-table-column>
        <el-table-column prop="feedback" label="修改意见" show-overflow-tooltip />
        <el-table-column label="操作" min-width="240"><template #default="{ row }">
          <template v-if="row.status === 'succeeded'">
            <el-button link type="primary" @click="preview(row)">{{ editable && !row.publishedNumber ? '查看并确认' : '查看内容' }}</el-button>
            <el-button v-if="row.publishedNumber" link type="primary" @click="download(row)">下载文件</el-button>
            <el-button v-if="editable" link @click="open(row)">按意见再生成</el-button>
          </template>
          <el-button v-else-if="editable && row.status === 'failed'" link type="primary" @click="open(row)">编辑并重试</el-button>
        </template></el-table-column>
        <template #empty><el-empty description="暂无生成记录" :image-size="70" /></template>
      </el-table>
    </section>

    <el-dialog v-model="dialog" :title="base?.status === 'failed' ? '编辑并重试' : base ? '基于历史版本再生成' : '新建' + businessNames[kind]" width="min(940px, 94vw)">
      <el-form label-position="top" @submit.prevent="submit">
        <el-alert v-if="base?.status === 'failed' && base.error" :title="base.error" type="warning" :closable="false" />
        <div class="dlc-fields">
          <el-form-item label="文件标题" required><el-input v-model="input.title" aria-label="文件标题" maxlength="120" /></el-form-item>
          <el-form-item v-if="kind !== 'operations'" label="客户" required><el-input v-model="input.client" aria-label="客户" maxlength="120" /></el-form-item>
          <el-form-item v-else label="报告周期" required>
            <el-date-picker v-model="dates" type="daterange" value-format="YYYY-MM-DD" start-placeholder="开始日期" end-placeholder="结束日期" />
          </el-form-item>
        </div>
        <div v-if="kind !== 'operations'" class="dlc-fields">
          <el-form-item label="关联定稿需求">
            <el-select :model-value="selectedSource?.id" :disabled="!!input.prototypeVersion" filterable clearable placeholder="选择已定稿需求" aria-label="关联定稿需求"
              class="dlc-form-wide" @change="selectRequirement">
              <el-option v-for="item in requirementOptions" :key="item.id" :label="item.title" :value="item.id" />
            </el-select>
          </el-form-item>
          <el-form-item v-if="selectedSource" label="需求定稿版本">
            <el-select v-model="sourceId" :disabled="!!input.prototypeVersion" aria-label="需求定稿版本" class="dlc-form-wide">
              <el-option v-for="item in sourceOptions.filter(item => item.id === selectedSource?.id)" :key="sourceKey(item)"
                :label="'v' + item.number + '.0'" :value="sourceKey(item)" />
            </el-select>
          </el-form-item>
        </div>
        <el-form-item v-if="kind === 'proposal' && router.hasRoute('DlcPrototypes')" label="定稿原型">
          <el-select :model-value="input.prototypeVersion" aria-label="定稿原型" clearable filterable placeholder="选择可演示的定稿原型"
            @change="selectPrototype">
            <el-option v-for="item in prototypes" :key="item.id" :value="item.id" :label="`${item.title} · v${item.number}`" />
          </el-select>
        </el-form-item>
        <el-form-item :label="notesLabel">
          <template #label><span class="office-field-label">{{ notesLabel }}
            <TextPolish v-if="kind === 'proposal' && project" v-model="input.notes" :key="project.id" :project="project.id" field="notes" :label="notesLabel" />
          </span></template>
          <el-input v-model="input.notes" :aria-label="notesLabel" type="textarea" :rows="4" maxlength="14000" />
        </el-form-item>
        <template v-if="kind === 'proposal'">
          <el-form-item v-for="field in proposalFields" :key="field.key" :label="field.label">
            <template #label><span class="office-field-label">{{ field.label }}
              <TextPolish v-if="project" v-model="input[field.key]" :key="project.id" :project="project.id" :field="field.key" :label="field.label"
                :draft-source="{ text: input.notes, id: selectedSource?.id, number: selectedSource?.number }" />
            </span></template>
            <el-input v-model="input[field.key]" :aria-label="field.label" type="textarea" :rows="3" maxlength="10000" />
          </el-form-item>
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
              <el-button :disabled="!office.prices.length || (!input.notes.trim() && !selectedSource) || !choice.template" :loading="busy" @click="suggest">AI 建议条目</el-button>
              <el-button :disabled="!office.prices.length || input.quantities.length >= 100" @click="addLine()">添加条目</el-button>
            </div>
          </header>
          <div v-for="(line, i) in input.quantities" :key="i" class="dlc-quote-line">
            <el-select v-model="line.code" filterable aria-label="目录条目" placeholder="选择产品或服务" class="dlc-form-wide">
              <el-option v-for="item in office.prices" :key="item.code" :value="item.code" :label="`${item.name} · ${item.code} · ¥${item.price}/${item.unit}`" />
            </el-select>
            <el-input v-model="line.quantity" aria-label="数量" inputmode="decimal" placeholder="例如 2 或 2.5" maxlength="15" />
            <el-button link type="danger" @click="input.quantities.splice(i, 1)">移除</el-button>
          </div>
          <p v-if="input.quantities.some(line => !validQuantity(line.quantity))" class="office-validation">数量须为正数，最多一位小数。</p>
          <div class="dlc-fields">
            <el-form-item label="折扣减免 %"><el-input-number v-model="input.discount" aria-label="折扣减免" :min="0" :max="100" :precision="2" /></el-form-item>
            <el-form-item label="税率 %"><el-input-number v-model="input.tax" aria-label="税率" :min="0" :max="100" :precision="2" /></el-form-item>
          </div>
        </section>
        <section v-if="kind === 'quote'" class="dlc-stack dlc-quote-lines">
          <header class="dlc-card-heading">
            <div><h3>工作包与角色人天</h3><p>关联定稿需求后，可按角色和人数估算。每项人天为人数 × 每人投入天数。</p></div>
            <div class="dlc-actions">
              <el-button :disabled="roles.length >= 20" @click="roles.push({ name: '', people: 1 })">添加角色</el-button>
              <el-button :disabled="!canEstimate" :loading="busy" @click="estimate">AI 拆分工作包与人天</el-button>
              <el-button :disabled="(input.effort?.length ?? 0) >= 100" @click="addEffort">添加工作包</el-button>
            </div>
          </header>
          <div v-for="(role, i) in roles" :key="i" class="office-role-row">
            <el-input v-model="role.name" aria-label="估算角色" placeholder="角色名称" maxlength="80" />
            <el-input-number v-model="role.people" aria-label="角色人数" :min="1" :max="10000" :precision="0" />
            <el-button link type="danger" @click="roles.splice(i, 1)">移除角色</el-button>
          </div>
          <div v-for="(work, i) in input.effort" :key="i" class="office-effort-row">
            <label>报价大类<el-input v-model="work.category" aria-label="报价大类" maxlength="120" /></label>
            <label>角色<el-input v-model="work.role" aria-label="工作包角色" maxlength="80" /></label>
            <label>人数<el-input-number v-model="work.people" aria-label="工作包人数" :min="1" :max="10000" :precision="0" /></label>
            <label>每人投入天数<el-input-number v-model="work.daysPerPerson" aria-label="每人投入天数" :min="0.1" :max="9999999.9" :step="0.1" :precision="1" /></label>
            <label>估算依据<el-input v-model="work.basis" aria-label="估算依据" maxlength="500" /></label>
            <div class="dlc-actions">
              <strong>{{ personDays(work) || '—' }} 人天</strong>
              <el-button link type="primary" :disabled="!office.prices.length || input.quantities.length >= 100 || !validQuantity(personDays(work))"
                @click="addLine(personDays(work))">按人天添加报价条目</el-button>
              <el-button link type="danger" @click="input.effort?.splice(i, 1)">移除工作包</el-button>
            </div>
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
          <el-form-item :label="kind === 'proposal' ? '售前 PPT 模板' : '文件版式'">
            <el-select v-model="layoutKey" :aria-label="kind === 'proposal' ? '售前 PPT 模板' : '文件版式'" placeholder="默认版式" clearable class="dlc-form-wide">
              <el-option v-for="item in layouts" :key="layoutVersionKey(item)" :label="`${item.name} · v${item.version}`" :value="layoutVersionKey(item)" />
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
        <p v-if="content.prototype" class="dlc-muted">来源原型 · {{ content.prototype.title }} · v{{ content.prototype.number }}</p>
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
        <el-table v-if="content.effort?.length" :data="content.effort">
          <el-table-column prop="category" label="报价大类" />
          <el-table-column prop="role" label="角色" />
          <el-table-column prop="people" label="人数" width="70" />
          <el-table-column label="投入人天" width="95"><template #default="{ row }">{{ personDays(row) }}</template></el-table-column>
          <el-table-column prop="basis" label="估算依据" />
        </el-table>
        <el-form v-if="canConfirm" label-position="top" @submit.prevent="confirm">
          <section v-for="(section, i) in content.sections" :key="i">
            <el-form-item :label="`章节 ${i + 1}`"><el-input v-model="section.title" maxlength="100" /></el-form-item>
            <el-form-item label="正文"><el-input v-model="section.text" type="textarea" :rows="4" maxlength="2500" /></el-form-item>
            <el-form-item v-if="content.prototype" label="演示页面">
              <el-select v-model="section.screen" clearable placeholder="选择本节对应的原型画面">
                <el-option v-for="page in content.prototype.pages" :key="page.key" :label="page.name" :value="page.key" />
              </el-select>
            </el-form-item>
          </section>
          <el-button type="primary" :loading="busy" native-type="submit">确认导出</el-button>
        </el-form>
        <section v-for="section in canConfirm ? [] : content.sections" :key="section.title">
          <h3>{{ section.title }}</h3><p class="dlc-office-text">{{ section.text }}</p>
          <p v-if="section.screen" class="dlc-muted">演示页面 · {{ content.prototype?.pages.find(page => page.key === section.screen)?.name }}</p>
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
import { generationOptions, generationRequest, mockChoice } from './ai'
import type { GenerationChoice, GenerationOptions as Options } from './ai'
import ArtifactTrace from './ArtifactTrace.vue'
import GenerationOptions from './GenerationOptions.vue'
import TextPolish from './TextPolish.vue'
import { artifactFile, artifactVersions, downloadArtifact, enqueue, versionsOf } from './artifacts'
import type { ArtifactRevision } from './artifacts'
import { approvedPrototypes, businessNames, loadOffice, officeFormats, officeNames, officeState, personDays, validQuantity } from './office'
import type { BusinessKind, LayoutRef, OfficeContent, OfficeDraft, OfficeInput, OfficeOptions, QuoteEffort, QuoteRole } from './office'
import { endpoint, requirementLink, sourceKey, sourceLabel, sources, upload, useCurrentProject } from './workspace'
import type { Project, Source, View } from './workspace'
import './workspace.css'

const route = useRoute()
const router = useRouter()
const kind = computed<BusinessKind>(() => route.name === 'DlcQuotes' ? 'quote' : route.name === 'DlcProposals' ? 'proposal' : 'operations')
const projects = ref<Project[]>([])
const project = useCurrentProject(projects)
const rows = ref<ArtifactRevision[]>([])
const sourceOptions = ref<Source[]>([])
const sourceId = ref('')
const sourceFilter = ref('')
const seriesFilter = ref('')
const selectedSource = computed(() => sourceOptions.value.find(item => sourceKey(item) === sourceId.value))
const rowSource = (row: ArtifactRevision) => sourceOptions.value.find(item => item.id === row.source && item.number === row.sourceVersion)
const sourceInputs = () => selectedSource.value ? { source: selectedSource.value.id, sourceVersion: selectedSource.value.number } : {}
function selectRequirement(id?: string) {
  const match = sourceOptions.value.find(item => item.id === id)
  sourceId.value = match ? sourceKey(match) : ''
}
const requirementOptions = computed(() => [...new Map(sourceOptions.value.map(item => [item.id, item])).values()])
const seriesOptions = computed(() => [...new Map([...rows.value].reverse().map(row => [row.artifactId, row])).values()].reverse())
const visibleRows = computed(() => rows.value.filter(row =>
  (!seriesFilter.value || row.artifactId === seriesFilter.value) && (!sourceFilter.value
    || 'req:' + row.source === sourceFilter.value || (row.source ? `${row.source}:${row.sourceVersion}` : 'none') === sourceFilter.value)))
const highlightedRow = ({ row }: { row: ArtifactRevision }) => row.id === route.query.artifact ? 'office-highlight' : ''
const loading = ref(false)
const busy = ref(false)
const dialog = ref(false)
const reviewOpen = ref(false)
const base = ref<ArtifactRevision>()
const review = ref<ArtifactRevision>()
const content = ref<OfficeContent>()
const choice = ref<GenerationChoice>(mockChoice())
const prototypePreset = '3cc9109a-998f-43ea-ad1c-000000000007'
const prototypes = ref<Awaited<ReturnType<typeof approvedPrototypes>>>([])
const generation = ref<Options>()
const office = ref<OfficeOptions>({ layouts: [], prices: [] })
const formats = computed(() => officeFormats[kind.value])
const emptyInput = (): OfficeInput => ({ title: '', format: formats.value[0], client: '', notes: '', industry: '', size: '', competitors: '',
  materials: [], quantities: [], tax: 0, discount: 0, metrics: {}, effort: [] })
const input = ref(emptyInput())
function selectPrototype(id?: string) {
  input.value.prototypeVersion = id || undefined
  const source = prototypes.value.find(item => item.id === id)
  if (source) {
    sourceId.value = `${source.requirement}:${source.requirementVersion}`
    if (!input.value.title.trim()) input.value.title = `${source.title} · 售前方案`
    if (generation.value?.templates.some(template => template.id === prototypePreset)) choice.value.template = prototypePreset
  } else if (choice.value.template === prototypePreset) {
    choice.value.template = matchedGeneration.value?.templates.find(template => template.id !== prototypePreset)?.id
  }
}
const roles = ref<QuoteRole[]>([])
const canEstimate = computed(() => selectedSource.value && choice.value.template && roles.value.length
  && roles.value.every(row => row.name.trim() && Number.isInteger(row.people) && row.people > 0)
  && new Set(roles.value.map(row => row.name.trim())).size === roles.value.length)
const proposalFields = [{ key: 'outline', label: '方案大纲' }, { key: 'approach', label: '解决方案核心思路' }] as const
const matchedGeneration = computed(() => generation.value && ({ ...generation.value,
  templates: generation.value.templates.filter(template => (!template.format || template.format === input.value.format)
    && (template.id !== prototypePreset || !!input.value.prototypeVersion)) }))
const dates = ref<[string, string] | null>(null)
const layoutKey = ref('')
const layoutVersionKey = (item: LayoutRef) => `${item.id}:${item.version}`
const layouts = computed(() => {
  const matches = office.value.layouts.filter(item => item.purpose === kind.value && item.format === input.value.format)
  const original = input.value.layout
  if (!original || input.value.format !== base.value?.format || matches.some(item => layoutVersionKey(item) === layoutVersionKey(original))) return matches
  const name = matches.find(item => item.id === original.id)?.name ?? '原文件版式'
  return [...matches, { ...original, purpose: kind.value, format: input.value.format, name }]
})
const files = ref<File[]>([])
const fileKey = ref(0)
const feedback = ref('')
const editable = computed(() => project.value && project.value.access !== 'viewer')
const canConfirm = computed(() => editable.value && !review.value?.publishedNumber)
const ready = computed(() => input.value.title.trim() && choice.value.template && (kind.value === 'operations' ? dates.value &&
  (input.value.notes.trim() || files.value.length || input.value.materials.length) : input.value.client.trim() &&
    (kind.value === 'quote' ? input.value.quantities.length && input.value.quantities.every(item => item.code && validQuantity(item.quantity))
      && (input.value.effort ?? []).every(item => item.category.trim() && item.role.trim() && validQuantity(personDays(item)))
      : input.value.notes.trim() || selectedSource.value)))
const descriptions = { quote: '按企业目录核价，核对后导出 Excel 报价单。', proposal: '基于商机与需求整理提纲，导出可编辑的 PPT。',
  operations: '从运维过程资料生成 Word 或 PPT，并保留历次版本。' }
const notesLabel = computed(() => kind.value === 'quote' ? '采购需求与服务说明' : kind.value === 'proposal' ? '客户需求与商机线索' : '运维过程记录')
let requested = 0
let openedLink = ''
let openedPrototype = ''

async function refresh() {
  const key = ++requested
  const item = project.value
  if (!item) return
  try {
    const results = await versionsOf(item.id, kind.value)
    if (key === requested) rows.value = results
  } catch { /* The request handler presents the error. */ }
}
watch([() => project.value?.id, kind], async ([id, purpose]) => {
  rows.value = []; sourceOptions.value = []; sourceFilter.value = ''; seriesFilter.value = ''
  dialog.value = false; reviewOpen.value = false; openedLink = ''
  void refresh()
  if (!id || purpose === 'operations') return
  try {
    const view = await request.get<View>({ url: `${endpoint}/${id}/workspace` })
    if (id === project.value?.id && purpose === kind.value) sourceOptions.value = sources(view.workspace.requirements)
  } catch { /* The request handler presents the error. */ }
})
watch([() => route.query.artifact, rows], ([id, entries]) => {
  if (typeof id !== 'string' || openedLink === id) return
  const target = entries.find(row => row.id === id)
  if (target?.status === 'succeeded') { openedLink = id; void preview(target) }
})
watch([() => route.query.prototype, () => project.value?.id, kind, editable], ([id, projectId, purpose, allowed]) => {
  if (!id) openedPrototype = ''
  if (typeof id !== 'string' || !projectId || purpose !== 'proposal' || !allowed || openedPrototype === `${projectId}:${id}`) return
  openedPrototype = `${projectId}:${id}`
  void open()
}, { immediate: true })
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

function addLine(quantity = 1) { input.value.quantities.push({ code: '', quantity }) }
function addEffort() {
  const role = roles.value[0]
  input.value.effort?.push({ category: '', role: role?.name ?? '', people: role?.people ?? 1, daysPerPerson: 1, basis: '' })
}
async function estimate() {
  const id = project.value?.id
  if (!id || !canEstimate.value || busy.value) return
  busy.value = true
  try {
    const source = sourceId.value
    const config = await generationRequest('quote', matchedGeneration.value, choice.value, { brief: input.value.notes.trim(), ...sourceInputs() },
      false, '本次还会发送估算角色和人数。')
    if (!config) return
    const estimateRows = await request.post<QuoteEffort[]>({ url: `/dlc/office/projects/${id}/quote-estimate`,
      data: { generation: config, roles: roles.value }, timeout: 290000 })
    if (id !== project.value?.id || source !== sourceId.value || !dialog.value || kind.value !== 'quote') return
    const current = input.value.effort ?? []
    const existing = new Set(current.map(work => JSON.stringify([work.category, work.role])))
    input.value.effort = [...current, ...estimateRows.filter(work => {
      const key = JSON.stringify([work.category, work.role])
      if (existing.has(key)) return false
      existing.add(key)
      return true
    })].slice(0, 100)
    ElMessage.success('请核对工作包、角色和人天')
  } catch { /* The request handler presents the error. */ }
  finally { busy.value = false }
}
async function suggest() {
  const item = project.value
  if (!item || busy.value) return
  busy.value = true
  try {
    const config = await generationRequest('quote', matchedGeneration.value, choice.value, { brief: input.value.notes.trim(), ...sourceInputs() })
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
    const [available, options, draft, finalized] = await Promise.all([loadOffice(), generationOptions(item.id, purpose),
      row ? request.get<OfficeDraft>({ url: `${artifactVersions(item.id)}/${row.id}/office` }) : Promise.resolve(undefined),
      purpose === 'proposal' && router.hasRoute('DlcPrototypes') ? approvedPrototypes(item.id).catch(() => []) : Promise.resolve([])])
    if (item.id !== project.value?.id || purpose !== kind.value) return
    office.value = available
    generation.value = options
    prototypes.value = finalized
    input.value = draft?.input ?? emptyInput()
    input.value.materials ??= []
    input.value.quantities ??= []
    input.value.effort ??= []
    roles.value = [...new Map(input.value.effort.map(work => [work.role, { name: work.role, people: work.people }])).values()]
    sourceId.value = draft?.source && draft.sourceVersion ? `${draft.source}:${draft.sourceVersion}` : ''
    dates.value = input.value.from && input.value.to ? [input.value.from, input.value.to] : null
    layoutKey.value = input.value.layout ? layoutVersionKey(input.value.layout) : ''
    const availableTemplates = matchedGeneration.value?.templates ?? []
    choice.value = { ...mockChoice(draft?.skills ?? []), cloud: !draft?.model && !!row?.cloud,
      template: availableTemplates.find(template => template.id === draft?.template)?.id ?? availableTemplates[0]?.id,
      model: options.models.find(model => model.id === draft?.model)?.id,
      documents: (draft?.documents ?? []).filter(id => options.documents.some(doc => doc.id === id)) }
    if (!row && purpose === 'proposal' && typeof route.query.prototype === 'string') selectPrototype(route.query.prototype)
    feedback.value = row?.status === 'failed' ? row.feedback || '' : ''; files.value = []; fileKey.value++; base.value = row; dialog.value = true
  } catch { /* The request handler presents the error. */ }
  finally { busy.value = false }
}
async function submit() {
  const item = project.value
  if (!item || busy.value || !ready.value) return
  const purpose = kind.value
  const copy = { ...input.value }
  if (purpose === 'quote') copy.quantities = copy.quantities.map(row => ({ ...row, quantity: Number(row.quantity) }))
  const previous = base.value
  const selectedLayout = layouts.value.find(entry => layoutVersionKey(entry) === layoutKey.value)
  copy.layout = selectedLayout && { id: selectedLayout.id, version: selectedLayout.version }
  if (purpose === 'operations') [copy.from, copy.to] = dates.value ?? []
  if (copy.materials.length + files.value.length > 8 || files.value.some(file => file.size > 4 * 1024 * 1024)) {
    ElMessage.warning('最多 8 份素材，单个文件不超过 4 MB。'); return
  }
  busy.value = true
  try {
    const config = await generationRequest(purpose, matchedGeneration.value, choice.value, sourceInputs(), !!previous,
      copy.prototypeVersion ? '本次还会发送定稿原型的页面说明。'
        : purpose === 'quote' && copy.effort?.length ? '本次还会发送工作包及角色人天。' : '')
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
    await request.post({ url: `${artifactVersions(item.id)}/${row.id}/office-confirm`, data: { sections: content.value.sections }, timeout: 180000 })
    reviewOpen.value = false
    await refresh()
    await download(row, item.id)
  } catch { /* The request handler presents the error. */ }
  finally { busy.value = false }
}
function download(row: ArtifactRevision, id = project.value?.id) {
  return id ? downloadArtifact(artifactFile(id, row.id), `${row.title}-v${row.number}.${row.format}`).catch(() => undefined) : Promise.resolve()
}
</script>

<style scoped>
.dlc-quote-lines { margin-bottom: 12px; }
.dlc-quote-line, .office-role-row { display: grid; grid-template-columns: minmax(120px, 1fr) minmax(100px, 145px) auto; gap: 8px; align-items: center; }
.office-effort-row { display: grid; grid-template-columns: repeat(auto-fit, minmax(140px, 1fr)); gap: 8px; align-items: end; border: 1px solid var(--el-border-color-lighter); padding: 8px; border-radius: 8px; }
.office-effort-row label { display: grid; gap: 4px; }
.office-effort-row .dlc-actions { grid-column: 1 / -1; }
.office-field-label { display: flex; justify-content: space-between; align-items: center; gap: 8px; width: 100%; }
.office-validation { margin: 0; color: var(--el-color-danger); font-size: 13px; }
.history-filter { width: min(225px, 100%); }
:deep(.office-highlight) { --el-table-tr-bg-color: var(--el-color-primary-light-9); }
:deep(.el-form-item__label) { width: 100%; }
.dlc-office-text { white-space: pre-wrap; overflow-wrap: anywhere; }
</style>
