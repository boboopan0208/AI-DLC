<template>
  <main class="dlc-workspace" v-loading="loading">
    <header class="dlc-heading">
      <div><h1>目录集成</h1><p>从 Active Directory 或 Microsoft Entra ID 同步公司、部门、岗位和人员。</p></div>
      <el-button type="primary" @click="open()">新建连接</el-button>
    </header>
    <section class="dlc-card">
      <el-table :data="sources" row-key="id" empty-text="暂无目录连接">
        <el-table-column prop="name" label="连接名称" min-width="150" />
        <el-table-column label="目录类型" min-width="165"><template #default="{ row }">{{ providers[row.provider as Provider] }}</template></el-table-column>
        <el-table-column label="状态" width="100"><template #default="{ row }">
          <el-tag :type="row.enabled ? 'success' : 'info'">{{ row.enabled ? '已启用' : '已停用' }}</el-tag>
        </template></el-table-column>
        <el-table-column label="下次同步" min-width="175"><template #default="{ row }">
          {{ row.nextSyncAt ? new Date(row.nextSyncAt).toLocaleString('zh-CN') : '手动同步' }}
        </template></el-table-column>
        <el-table-column label="操作" min-width="245"><template #default="{ row }">
          <el-button link type="primary" @click="open(row)">编辑与测试</el-button>
          <el-button link type="primary" :disabled="!row.enabled || !!synchronizing" :loading="synchronizing === row.id" @click="sync(row)">立即同步</el-button>
          <el-button link @click="loadHistory(row)">同步记录</el-button>
        </template></el-table-column>
      </el-table>
    </section>
  </main>

  <el-dialog v-model="editing" :title="form.id ? '编辑目录连接' : '新建目录连接'" width="min(690px, 94vw)" :close-on-click-modal="false"
    @closed="form.secret = ''">
    <el-form label-position="top" @submit.prevent="save">
      <div class="dlc-fields">
        <el-form-item label="连接名称" required><el-input v-model="form.name" aria-label="连接名称" maxlength="100" /></el-form-item>
        <el-form-item label="目录类型" required><el-select v-model="form.provider" aria-label="目录类型" :disabled="!!form.id" class="dlc-form-wide"
          @change="form.secret = ''">
          <el-option v-for="(name, key) in providers" :key="key" :value="key" :label="name" />
        </el-select></el-form-item>
      </div>
      <template v-if="form.provider === 'ad'">
        <el-form-item label="LDAPS 地址" required><el-input v-model="form.config.endpoint" aria-label="LDAPS 地址"
          placeholder="ldaps://dc.example.com:636" :disabled="!!form.id" /></el-form-item>
        <el-form-item label="搜索基准 DN" required><el-input v-model="form.config.baseDn" aria-label="搜索基准 DN"
          placeholder="OU=Employees,DC=example,DC=com" :disabled="!!form.id" /></el-form-item>
        <el-form-item label="只读绑定账号" required><el-input v-model="form.config.bindAccount" aria-label="只读绑定账号"
          placeholder="svc-dlc@example.com 或绑定 DN" /></el-form-item>
      </template>
      <div v-else class="dlc-fields">
        <el-form-item label="Entra 租户 ID" required><el-input v-model="form.config.tenantId" aria-label="Entra 租户 ID" :disabled="!!form.id" /></el-form-item>
        <el-form-item label="应用客户端 ID" required><el-input v-model="form.config.clientId" aria-label="应用客户端 ID" /></el-form-item>
      </div>
      <el-form-item :label="form.provider === 'ad' ? '绑定密码' : '客户端密钥'" :required="!form.id">
        <el-input v-model="form.secret" aria-label="目录凭证" type="password" autocomplete="new-password" show-password
          :placeholder="form.id ? '留空继续使用已保存的凭证' : '填写只读目录连接凭证'" />
      </el-form-item>
      <div class="dlc-fields">
        <el-form-item label="默认公司名称"><el-input v-model="form.config.company" aria-label="默认公司名称" maxlength="200"
          placeholder="目录未提供公司时使用" /></el-form-item>
        <el-form-item label="自动同步"><el-select v-model="form.intervalMinutes" aria-label="自动同步" class="dlc-form-wide">
          <el-option v-for="option in intervalOptions" :key="option.minutes" :value="option.minutes" :label="option.label" />
        </el-select></el-form-item>
      </div>
      <el-form-item><el-checkbox v-model="form.enabled">启用连接</el-checkbox></el-form-item>
      <el-alert v-if="probe" :title="'连接成功 · ' + probe.company" :description="'读取样本 ' + probe.sampleUsers + ' 个用户。'" type="success" :closable="false" />
      <div class="dlc-actions">
        <el-button :disabled="busy || !valid" :loading="testing" @click="test">测试连接</el-button>
        <el-button type="primary" native-type="submit" :disabled="busy || !valid" :loading="saving">保存连接</el-button>
      </div>
    </el-form>
  </el-dialog>

  <el-dialog v-model="historyOpen" :title="historyTitle" width="min(910px, 94vw)">
    <el-table v-loading="historyLoading" :data="runs" empty-text="暂无同步记录">
      <el-table-column label="同步时间" width="170"><template #default="{ row }">{{ new Date(row.createdAt).toLocaleString('zh-CN') }}</template></el-table-column>
      <el-table-column label="来源" width="90"><template #default="{ row }">{{ row.operatorId ? '手动' : '定时' }}</template></el-table-column>
      <el-table-column label="结果" min-width="300"><template #default="{ row }">
        <template v-if="row.result">
          公司 {{ row.result.companies }} · 部门 {{ row.result.departments }} · 岗位 {{ row.result.posts }} · 读取 {{ row.result.read }} 人<br />
          新增 {{ row.result.created }} · 更新 {{ row.result.updated }} · 保持 {{ row.result.unchanged }} · 冲突 {{ row.result.conflicts }} · 停用 {{ row.result.disabled }}
        </template>
        <span v-else>{{ row.error }}</span>
      </template></el-table-column>
    </el-table>
  </el-dialog>
</template>

<script setup lang="ts">
import { ElMessage, ElMessageBox } from 'element-plus'
import request from '@/config/axios'
import './workspace.css'

type Provider = 'ad' | 'entra'
interface Config { endpoint?: string; baseDn?: string; bindAccount?: string; tenantId?: string; clientId?: string; company?: string }
interface Source { id?: string; name: string; provider: Provider; config: Config; intervalMinutes: number; enabled: boolean; nextSyncAt?: string }
interface Summary { read: number; companies: number; departments: number; posts: number; created: number; updated: number; unchanged: number; conflicts: number; disabled: number }
interface Run { id: string; createdAt: string; state: string; result?: Summary; error?: string; operatorId?: number }
const providers: Record<Provider, string> = { ad: 'Active Directory (LDAPS)', entra: 'Microsoft Entra ID (AAD)' }
const intervalOptions = [
  { minutes: 0, label: '仅手动' }, { minutes: 15, label: '每 15 分钟' }, { minutes: 60, label: '每小时' },
  { minutes: 360, label: '每 6 小时' }, { minutes: 1440, label: '每天' }, { minutes: 10080, label: '每周' }
]
const endpoint = '/dlc/directory'
const sources = ref<Source[]>([])
const blank = (): Source & { secret: string } => ({ name: '', provider: 'ad', config: {}, intervalMinutes: 0, enabled: true, secret: '' })
const form = ref(blank())
const editing = ref(false)
const loading = ref(false)
const saving = ref(false)
const testing = ref(false)
const synchronizing = ref<string>()
const probe = ref<{ company: string; sampleUsers: number }>()
const historyOpen = ref(false)
const historyLoading = ref(false)
const historyTitle = ref('')
const runs = ref<Run[]>([])
const busy = computed(() => saving.value || testing.value)
const valid = computed(() => {
  const value = form.value
  return Boolean(value.name.trim() && (value.id || value.secret) && (value.provider === 'ad'
    ? value.config.endpoint && value.config.baseDn && value.config.bindAccount : value.config.tenantId && value.config.clientId))
})
watch(form, () => { probe.value = undefined }, { deep: true })

async function refresh() {
  loading.value = true
  try { sources.value = await request.get({ url: endpoint }) }
  finally { loading.value = false }
}
onMounted(refresh)
function open(source?: Source) {
  form.value = source ? { ...source, config: { ...source.config }, secret: '' } : blank()
  editing.value = true
}
async function test() {
  if (!valid.value || busy.value) return
  testing.value = true
  probe.value = undefined
  try { probe.value = await request.post({ url: endpoint + '/test', data: form.value, timeout: 90000 }) }
  finally { testing.value = false }
}
async function save() {
  if (!valid.value || busy.value) return
  saving.value = true
  try {
    await request.post({ url: endpoint, data: form.value })
    editing.value = false
    await refresh()
    ElMessage.success('连接已保存')
  } finally { saving.value = false }
}
async function sync(source: Source) {
  if (!source.id || synchronizing.value) return
  const confirmed = await ElMessageBox.confirm('将读取该目录并更新已关联的本地人员、部门和岗位。', '立即同步', { type: 'info' }).then(() => true, () => false)
  if (!confirmed) return
  synchronizing.value = source.id
  try {
    const result = await request.post<Summary>({ url: endpoint + '/' + source.id + '/sync', timeout: 290000 })
    ElMessage.success(`已读取 ${result.read} 人，新增 ${result.created}，更新 ${result.updated}，冲突 ${result.conflicts}`)
  } finally {
    synchronizing.value = undefined
    await refresh()
  }
}
async function loadHistory(source: Source) {
  historyTitle.value = source.name + ' · 同步记录'
  historyOpen.value = true
  historyLoading.value = true
  runs.value = []
  try { runs.value = await request.get({ url: endpoint + '/' + source.id + '/history' }) }
  finally { historyLoading.value = false }
}
</script>
