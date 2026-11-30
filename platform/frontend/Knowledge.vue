<template>
  <section class="dlc-card dlc-stack" v-loading="loading">
    <header class="dlc-card-heading"><div><h2>项目资料</h2><p>这里包含本项目资料和其他项目已授权的文档。</p></div>
      <div v-if="editable" class="dlc-actions"><el-button @click="openRequirement" :disabled="!published.length">导入定版需求</el-button><el-button type="primary" @click="openUpload">上传资料</el-button></div>
    </header>
    <el-table :data="documents" :row-class-name="({ row }) => row.id === route.query.document ? 'current-row' : ''">
      <el-table-column prop="title" label="资料名称" min-width="190" /><el-table-column prop="projectName" label="来源项目" min-width="160" /><el-table-column prop="version" label="版本" width="90" />
      <el-table-column label="检索状态" width="130"><template #default="{ row }"><el-tag :type="row.vectorIndexed ? 'success' : 'info'">{{ row.vectorIndexed ? '语义和关键词' : '关键词可用' }}</el-tag></template></el-table-column>
      <el-table-column label="操作" min-width="260"><template #default="{ row }"><template v-if="row.projectId === project.id">
        <el-button v-if="editable" link type="primary" @click="openIndex(row)">重建向量索引</el-button><el-button v-if="view.access === 'owner'" link type="primary" @click="openGrant(row)">引用授权</el-button>
        <el-button v-if="editable && remote" link type="primary" :disabled="row.remoteLinked" @click="sync(row)">{{ row.remoteLinked ? '已提交索引' : '同步到 WeKnora' }}</el-button>
        <el-button v-if="editable && admin" link type="primary" @click="shareEnterprise(row)">{{ row.enterpriseShared ? '撤销企业共享' : '共享到企业' }}</el-button>
      </template></template></el-table-column>
      <template #empty><el-empty :image-size="70" description="暂无可引用资料" /></template>
    </el-table>
  </section>

  <el-dialog v-model="importOpen" :title="fromRequirement ? '导入定版需求' : '上传项目资料'" width="min(510px, 94vw)">
    <el-form label-position="top" @submit.prevent="saveImport">
      <el-form-item v-if="fromRequirement" label="定版需求"><el-select v-model="selection" class="dlc-form-wide" aria-label="定版需求"><el-option v-for="entry in published" :key="sourceKey(entry)" :label="sourceLabel(entry)" :value="sourceKey(entry)" /></el-select></el-form-item>
      <el-form-item v-else label="文件"><input :key="picker" type="file" aria-label="项目资料文件"
        :accept="'.txt,.md,.csv,.pdf,.docx,.xlsx,.pptx,.html' + (remote ? ',.png,.jpg,.jpeg' : '')" @change="file = ($event.target as HTMLInputElement).files?.[0]" />
        <p class="dlc-muted">支持 4 MB 内的常见 Office 文件、PDF 和文本。{{ remote ? '扫描 PDF 和图片交由 WeKnora 处理。' : '' }}</p></el-form-item>
      <el-button type="primary" :loading="loading" :disabled="fromRequirement ? !selection : !file" native-type="submit">导入资料</el-button>
    </el-form>
  </el-dialog>

  <el-dialog v-model="indexOpen" title="重建向量索引" width="min(510px, 94vw)">
    <el-form label-position="top" @submit.prevent="index">
      <ModelPicker v-model:selection="indexSelection" :models="indexModels" />
      <p v-if="!indexModels.length" class="dlc-muted">暂无可用向量模型，关键词检索仍可使用。</p>
      <el-button type="primary" native-type="submit" :disabled="!indexModels.length" :loading="loading">开始重建</el-button>
    </el-form>
  </el-dialog>

  <el-dialog v-model="grantOpen" title="资料引用授权" width="min(550px, 94vw)">
    <el-form label-position="top" @submit.prevent="updateGrant(true)">
      <p class="dlc-muted mb-12px">授权后，指定项目的编辑者可检索该资料并引用相关片段。撤销后生效于后续生成。</p>
      <el-form-item label="目标项目编号"><el-input-number v-model="target" aria-label="目标项目编号" :min="1" /></el-form-item>
      <el-button type="primary" native-type="submit" :disabled="!target" :loading="loading">授权引用</el-button>
    </el-form>
    <el-table :data="grants.map(id => ({ id }))" class="mt-12px"><el-table-column prop="id" label="已授权项目编号" /><el-table-column label="操作"><template #default="{ row }"><el-button link type="danger" @click="updateGrant(false, row.id)">撤销授权</el-button></template></el-table-column></el-table>
  </el-dialog>
</template>

<script setup lang="ts">
import { ElMessage, ElMessageBox } from 'element-plus'
import request from '@/config/axios'
import { useRoute } from 'vue-router'
import { useUserStore } from '@/store/modules/user'
import { adminRoles } from './brand'
import { ai, confirmCloudUsage, generationOptions } from './ai'
import type { KnowledgeDocument, ModelChoice, ModelSelection } from './ai'
import ModelPicker from './ModelPicker.vue'
import { sourceKey, sourceLabel, sources, upload } from './workspace'
import type { WorkspaceProps } from './workspace'

const props = defineProps<WorkspaceProps>()
const route = useRoute()
const admin = computed(() => [...useUserStore().getRoles].some(role => adminRoles.includes(role)))
const remote = ref(false)
const documents = ref<KnowledgeDocument[]>([])
const loading = ref(false)
const file = ref<File>()
const picker = ref(0)
const importOpen = ref(false)
const grantOpen = ref(false)
const indexOpen = ref(false)
const indexDocument = ref<KnowledgeDocument>()
const indexModels = ref<ModelChoice[]>([])
const indexSelection = ref<ModelSelection>({ cloud: false })
const selectedDocument = ref<KnowledgeDocument>()
const grants = ref<number[]>([])
const selection = ref('')
const target = ref<number>()
const fromRequirement = ref(false)
const url = computed(() => `${ai}/projects/${props.project.id}/knowledge`)
const editable = computed(() => props.view.access !== 'viewer')
const published = computed(() => sources(props.view.workspace.requirements))

async function load() { documents.value = await request.get<KnowledgeDocument[]>({ url: url.value }) }
function openUpload() { fromRequirement.value = false; file.value = undefined; picker.value++; importOpen.value = true }
function openRequirement() { fromRequirement.value = true; selection.value = sourceKey(published.value[0]); importOpen.value = true }

async function saveImport() {
  loading.value = true
  try {
    const source = published.value.find(entry => sourceKey(entry) === selection.value)
    const data = fromRequirement.value ? { requirement: source?.id, version: source?.number }
      : file.value ? { attachment: (await upload(props.project, file.value)).id } : null
    if (!data) return
    const imported = await request.post<KnowledgeDocument>({ url: url.value, data })
    importOpen.value = false
    await load()
    ElMessage.success('资料已导入')
    if (remote.value) await sync(imported)
  } catch { /* The request handler presents the error. */ }
  finally { loading.value = false }
}

async function sync(row: KnowledgeDocument) {
  loading.value = true
  try {
    await request.post({ url: `${url.value}/${row.id}/weknora`, timeout: 30000 })
    await load()
  } catch { /* The local index remains available. */ }
  finally { loading.value = false }
}

async function shareEnterprise(row: KnowledgeDocument) {
  const action = row.enterpriseShared ? '撤销企业共享' : '共享到企业'
  if (!await ElMessageBox.confirm(`确认${action}「${row.title}」？`, action).then(() => true, () => false)) return
  try {
    await request.post({ url: `${url.value}/${row.id}/enterprise`, data: { shared: !row.enterpriseShared } })
    await load()
  } catch { /* The request handler presents the error. */ }
}

async function openIndex(row: KnowledgeDocument) {
  try {
    indexModels.value = (await generationOptions(props.project.id, 'embedding')).models ?? []
    indexSelection.value = { cloud: false }
    indexDocument.value = row
    indexOpen.value = true
  } catch { /* The request handler presents the error. */ }
}

async function index() {
  const row = indexDocument.value
  if (!row || !indexModels.value.length || loading.value) return
  const { model, cloud } = indexSelection.value
  const selected = indexModels.value.find(item => item.id === model)
  const allowCloud = model ? Boolean(selected?.cloud) : cloud
  loading.value = true
  try {
    if (allowCloud && !await confirmCloudUsage(`「${row.title}」的文档文本`, selected)) return
    await request.post({ url: `${url.value}/${row.id}/index`, data: { model, allowCloud }, timeout: 290000 })
    indexOpen.value = false
    await load()
    ElMessage.success('向量索引已更新')
  }
  catch { /* Keep the existing keyword index available. */ }
  finally { loading.value = false }
}

async function openGrant(row: KnowledgeDocument) {
  try { grants.value = await request.get({ url: `${url.value}/${row.id}/grants` }); selectedDocument.value = row; target.value = undefined; grantOpen.value = true }
  catch { /* The request handler presents the error. */ }
}

async function updateGrant(enabled: boolean, id = target.value) {
  if (!selectedDocument.value || !id) return
  if (!enabled && !await ElMessageBox.confirm(`撤销项目 #${id} 的资料引用权限？`, '撤销授权').then(() => true, () => false)) return
  loading.value = true
  try { grants.value = await request.post({ url: `${url.value}/${selectedDocument.value.id}/grants`, data: { targetProject: id, enabled } }); target.value = undefined }
  catch { /* The request handler presents the error. */ }
  finally { loading.value = false }
}

onMounted(() => {
  void load().catch(() => undefined)
  void request.get<{ remote: boolean }>({ url: `${ai}/knowledge/options` }).then(result => { remote.value = result.remote }).catch(() => undefined)
})
</script>
