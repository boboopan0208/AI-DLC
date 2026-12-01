<template>
  <el-button v-if="available.length" type="primary" @click="open">从此定稿生成交付物</el-button>
  <el-dialog v-model="visible" title="生成 HTML / PPTX 交付物" width="min(900px,94vw)" :close-on-click-modal="false">
    <p>{{ sourceLabel(source) }}</p>
    <el-form v-if="!jobs.length" v-loading="loading" label-position="top" @submit.prevent="submit">
      <el-form-item label="交付格式">
        <el-checkbox-group v-model="selected">
          <el-checkbox v-for="kind in available" :key="kind" :value="kind">{{ labels[kind] }}</el-checkbox>
        </el-checkbox-group>
      </el-form-item>
      <el-form-item label="交付标题" required><el-input v-model="title" aria-label="交付标题" maxlength="108" /></el-form-item>
      <section v-if="selected.includes('prototype')" class="dlc-stack">
        <h3>HTML 原型</h3>
        <el-form-item label="目标终端">
          <el-radio-group :model-value="style.platform" @change="choosePlatform">
            <el-radio-button value="mini-program">手机小程序</el-radio-button>
            <el-radio-button value="desktop">企业 B/S</el-radio-button>
          </el-radio-group>
        </el-form-item>
        <PrototypeStyleFields v-model:style="style" label="原型" />
        <GenerationOptions v-model:choice="prototypeChoice" :options="prototypeOptions" require-template />
      </section>
      <section v-if="selected.includes('proposal')" class="dlc-stack">
        <h3>PPTX 方案</h3>
        <div class="dlc-fields">
          <el-form-item label="客户"><el-input v-model="client" aria-label="交付客户" maxlength="120" /></el-form-item>
          <el-form-item label="PPT 版式">
            <el-select v-model="layoutId" aria-label="交付 PPT 版式" class="dlc-form-wide" placeholder="平台内置模板" clearable>
              <el-option v-for="item in layouts" :key="item.id" :value="item.id" :label="item.name + ' · v' + item.version" />
            </el-select>
          </el-form-item>
        </div>
        <GenerationOptions v-model:choice="proposalChoice" :options="proposalOptions" require-template />
      </section>
      <el-button type="primary" native-type="submit" :disabled="!ready" :loading="busy">提交生成</el-button>
    </el-form>
    <section v-else class="dlc-stack">
      <div v-for="job in jobs" :key="job.id" class="dlc-card-heading">
        <div>
          <strong>{{ job.kind === 'prototype' ? labels.prototype : labels.proposal }}</strong>
          <p>{{ states[job.status] }}<template v-if="job.error"> · {{ job.error }}</template></p>
        </div>
        <div class="dlc-actions">
          <el-button v-if="job.status === 'succeeded' && job.kind === 'prototype'" link type="primary" @click="showPrototype(job)">新页签预览</el-button>
          <el-button v-if="job.status === 'succeeded'" link type="primary" @click="download(job)">下载文件</el-button>
          <el-button link @click="openHistory(job)">查看版本历史</el-button>
        </div>
      </div>
    </section>
  </el-dialog>
</template>

<script setup lang="ts">
import { ElMessage } from 'element-plus'
import { generationOptions, generationRequest, mockChoice } from './ai'
import type { GenerationOptions as Options } from './ai'
import GenerationOptions from './GenerationOptions.vue'
import { artifactFile, downloadArtifact, enqueueDelivery, previewHtml, versionsOf } from './artifacts'
import type { ArtifactRevision } from './artifacts'
import { loadOffice } from './office'
import type { OfficeLayout } from './office'
import PrototypeStyleFields from './PrototypeStyleFields.vue'
import { defaultPrototypeStyle } from './prototypeStyle'
import type { PrototypePlatform } from './prototypeStyle'
import { sourceLabel } from './workspace'
import type { Project, Source } from './workspace'

const props = defineProps<{ project: Project; source: Source }>()
const router = useRouter()
type Kind = 'prototype' | 'proposal'
const available = computed<Kind[]>(() => {
  const kinds: Kind[] = []
  if (router.hasRoute('DlcPrototypes')) kinds.push('prototype')
  if (router.hasRoute('DlcProposals')) kinds.push('proposal')
  return kinds
})
const labels = { prototype: '交互 HTML 原型', proposal: '可编辑 PPTX 方案' } as const
const states = { queued: '排队中', running: '生成中', succeeded: '已生成', failed: '失败' }
const visible = ref(false)
const busy = ref(false)
const loading = ref(false)
const polling = ref(false)
const selected = ref<Kind[]>([])
const title = ref('')
const client = ref('')
const layoutId = ref('')
const layouts = ref<OfficeLayout[]>([])
const jobs = ref<ArtifactRevision[]>([])
const prototypeOptions = ref<Options>()
const proposalOptions = ref<Options>()
const prototypeChoice = ref(mockChoice())
const proposalChoice = ref(mockChoice())
const style = ref(defaultPrototypeStyle('desktop'))
const ready = computed(() => !loading.value && title.value.trim() && selected.value.length
  && (!selected.value.includes('prototype') || (prototypeChoice.value.template && prototypeOptions.value?.models.length))
  && (!selected.value.includes('proposal') || (proposalChoice.value.template && proposalOptions.value?.models.length)))
const choosePlatform = (value: string | number | boolean | undefined) => {
  if (value === 'mini-program' || value === 'desktop') style.value = defaultPrototypeStyle(value as PrototypePlatform)
}

async function open() {
  selected.value = [...available.value]
  title.value = props.source.title.slice(0, 108)
  client.value = props.project.name
  jobs.value = []
  layoutId.value = ''
  style.value = defaultPrototypeStyle('desktop')
  prototypeChoice.value = mockChoice()
  proposalChoice.value = mockChoice()
  prototypeOptions.value = undefined
  proposalOptions.value = undefined
  loading.value = true
  visible.value = true
  try {
    const id = props.project.id
    const [prototype, proposal, office] = await Promise.all([
      available.value.includes('prototype') ? generationOptions(id, 'prototype') : undefined,
      available.value.includes('proposal') ? generationOptions(id, 'proposal') : undefined,
      available.value.includes('proposal') ? loadOffice() : undefined
    ])
    prototypeOptions.value = prototype
    proposalOptions.value = proposal && { ...proposal, templates: proposal.templates.filter(item => !item.format || item.format === 'pptx') }
    prototypeChoice.value.template = prototype?.templates[0]?.id
    proposalChoice.value.template = proposalOptions.value?.templates[0]?.id
    layouts.value = (office?.layouts ?? []).filter(item => item.purpose === 'proposal' && item.format === 'pptx')
  } catch { /* The request handler shows any loading error. */ }
  finally { loading.value = false }
}

async function submit() {
  if (!ready.value || busy.value) return
  busy.value = true
  const source = { source: props.source.id, sourceVersion: props.source.number }
  const name = title.value.trim()
  const commands: object[] = []
  try {
    if (selected.value.includes('prototype')) {
      const request = await generationRequest('prototype', prototypeOptions.value, prototypeChoice.value, source)
      if (!request) return
      commands.push({ kind: 'prototype', name: name + ' · 原型', request: { ...request, style: style.value } })
    }
    if (selected.value.includes('proposal')) {
      const request = await generationRequest('proposal', proposalOptions.value, proposalChoice.value, source)
      if (!request) return
      const layout = layouts.value.find(item => item.id === layoutId.value)
      commands.push({ kind: 'proposal', request, office: { format: 'pptx', title: name + ' · 方案',
        client: client.value.trim() || props.project.name, layout: layout && { id: layout.id, version: layout.version } } })
    }
    jobs.value = await enqueueDelivery(props.project.id, commands)
    ElMessage.success('已提交交付物生成任务')
  } catch { /* The request handler shows any submission error. */ }
  finally { busy.value = false }
}

async function poll() {
  if (!visible.value || polling.value || !jobs.value.some(item => item.status === 'queued' || item.status === 'running')) return
  polling.value = true
  try {
    jobs.value = await Promise.all(jobs.value.map(async job => (await versionsOf(props.project.id, job.kind, job.artifactId))
      .find(row => row.id === job.id) ?? job))
  } catch { /* The next poll can recover a temporary connection error. */ }
  finally { polling.value = false }
}
const timer = setInterval(poll, 1800)
onUnmounted(() => clearInterval(timer))

const showPrototype = (job: ArtifactRevision) => previewHtml(artifactFile(props.project.id, job.id), title.value)
const download = (job: ArtifactRevision) => downloadArtifact(artifactFile(props.project.id, job.id),
  title.value + '-v' + job.number + (job.kind === 'prototype' ? '.html' : '.pptx'))
function openHistory(job: ArtifactRevision) {
  const project = props.project.id
  void (job.kind === 'prototype'
    ? router.push({ name: 'DlcPrototypes', query: { project, prototype: job.artifactId } })
    : router.push({ name: 'DlcProposals', query: { project, artifact: job.id } }))
}
</script>
