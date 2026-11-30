<template>
  <section class="dlc-stack" aria-label="模型接入">
    <header class="dlc-card-heading">
      <div><h2>模型接入</h2><p>本地模型连接自建服务。公网模型可填写供应商颁发的 API Key。</p></div>
      <div class="dlc-actions"><el-button @click="open(false)">添加本地模型</el-button><el-button type="primary" @click="open(true)">添加公网模型</el-button></div>
    </header>
    <el-alert v-if="models.some(item => item.pending)" title="待同步的配置已保存，网关就绪后可在对应行点击同步。" type="info" show-icon :closable="false" />
    <el-table :data="models" row-key="id">
      <el-table-column label="模型" min-width="175"><template #default="{ row }"><strong>{{ row.name }}</strong><div class="dlc-muted">{{ invalidIdentifier(row) ? '请编辑并填写正确的模型 ID' : row.providerModel }}</div></template></el-table-column>
      <el-table-column label="来源" width="110"><template #default="{ row }">{{ row.cloud ? '公网模型' : '本地模型' }}</template></el-table-column>
      <el-table-column label="模型类型" width="102"><template #default="{ row }">{{ row.kind === 'chat' ? '文本生成' : '文本向量' }}</template></el-table-column>
      <el-table-column label="推荐用途" min-width="132">
        <template #default="{ row }">{{ row.uses?.map(use => modelUseLabels[use]).join('、') || '—' }}</template>
      </el-table-column>
      <el-table-column label="API Key" width="110"><template #default="{ row }">{{ (row.keyConfigured ?? row.cloud) ? '已配置' : row.keyConfigured === false ? '未使用' : '由网关管理' }}</template></el-table-column>
      <el-table-column label="网关状态" width="115"><template #default="{ row }">
        <el-tag v-if="invalidIdentifier(row)" type="warning" effect="plain">待更正</el-tag>
        <el-tag v-else-if="row.pending" type="warning" effect="plain">待同步</el-tag>
        <el-tag v-else :type="row.enabled ? 'success' : 'info'" effect="plain">{{ row.enabled ? '已启用' : '已停用' }}</el-tag>
      </template></el-table-column>
      <el-table-column label="操作" width="200"><template #default="{ row }">
        <el-button link type="primary" :disabled="busy || Boolean(testing)" @click="open(row.cloud, row)">编辑</el-button>
        <template v-if="!invalidIdentifier(row)">
          <el-button v-if="row.pending" link type="primary" :disabled="busy || Boolean(testing)" @click="sync(row)">同步到网关</el-button>
          <el-button v-else link type="primary" :disabled="busy || Boolean(testing)" :loading="testing === row.id" @click="probe(row)">测试连接</el-button>
        </template>
      </template></el-table-column>
      <template #empty><el-empty description="暂无模型，选择上方的接入方式开始配置。" :image-size="75" /></template>
    </el-table>
  </section>

  <el-dialog v-model="visible" :title="dialogTitle" width="min(675px, 94vw)" :close-on-click-modal="!busy" @closed="key = ''">
    <el-form label-position="top" @submit.prevent="save">
      <div class="dlc-fields">
        <el-form-item label="服务商或接入方式" required>
          <el-select :model-value="presetId" aria-label="服务商或接入方式" class="dlc-form-wide" filterable @change="selectPreset">
            <el-option v-for="item in presets" :key="item.id" :label="item.label" :value="item.id" />
          </el-select>
        </el-form-item>
        <el-form-item label="显示名称" required><el-input v-model="form.name" aria-label="显示名称" maxlength="120" /></el-form-item>
        <el-form-item label="模型 ID" required :error="modelIdError"><el-input v-model="identifier" aria-label="模型 ID" :placeholder="preset.example" maxlength="110" />
          <div v-if="officialDeepSeek && form.kind === 'chat'" class="dlc-model-options">
            <el-button link type="primary" @click="identifier = 'deepseek-flash'">deepseek-flash</el-button>
            <el-button link type="primary" @click="identifier = 'deepseek-v4-pro'">deepseek-v4-pro</el-button>
          </div>
          <div v-if="officialKimi && form.kind === 'chat'" class="dlc-model-options">
            <el-button link type="primary" @click="identifier = 'kimi-k3.1-pro'">kimi-k3.1-pro</el-button>
            <el-button link type="primary" @click="identifier = 'kimi-k3.1-pro-highspeed'">kimi-k3.1-pro-highspeed</el-button>
          </div>
          <span class="dlc-muted">填写服务商 API 使用的模型 ID。</span></el-form-item>
        <el-form-item label="模型类型"><el-select v-model="form.kind" aria-label="模型类型" class="dlc-form-wide">
          <el-option v-if="kinds.includes('chat')" value="chat" label="文本生成" />
          <el-option v-if="kinds.includes('embedding')" value="embedding" label="文本向量" />
        </el-select></el-form-item>
      </div>
      <el-form-item v-if="form.kind === 'chat'" label="推荐用途">
        <el-select v-model="form.uses" aria-label="推荐用途" multiple class="dlc-form-wide">
          <el-option v-for="(label, value) in modelUseLabels" :key="value" :value="value" :label="label" />
        </el-select>
      </el-form-item>
      <el-form-item label="API Base URL" required>
        <el-input v-model="form.baseUrl" aria-label="API Base URL" placeholder="填写模型服务的 API 根地址" maxlength="400" />
        <span class="dlc-muted">{{ preset.help || '地址需能从网关访问，并在部署端的访问清单内。' }}</span>
      </el-form-item>
      <el-form-item :label="form.cloud ? preset.keyLabel : (keyRequired ? 'API Key' : 'API Key（选填）')" :required="keyRequired">
        <el-input v-model="key" aria-label="API Key" type="password" autocomplete="new-password" maxlength="1000"
          :placeholder="keyRequired ? '粘贴服务商颁发的 API Key' : original ? '留空保留现有连接的凭据' : '仅在本地服务要求鉴权时填写'" />
        <span class="dlc-muted">出于安全考虑，已保存的 Key 不会回显。在此输入新 Key 可更新凭据。</span>
      </el-form-item>
      <el-collapse v-model="advanced" class="dlc-model-advanced">
        <el-collapse-item title="高级设置" name="limits">
          <div class="dlc-fields">
            <el-form-item label="输入 Token 上限（0 为不限）"><el-input-number v-model="form.maxInputTokens" :min="0" :max="2147483647" aria-label="输入 Token 上限" /></el-form-item>
            <el-form-item v-if="form.kind === 'chat'" label="输出 Token 上限（0 为不限）"><el-input-number v-model="form.maxOutputTokens" :min="0" :max="2147483647" aria-label="输出 Token 上限" /></el-form-item>
            <el-form-item label="每分钟请求上限（0 为不限）"><el-input-number v-model="form.rateLimit" :min="0" aria-label="每分钟请求上限" /></el-form-item>
            <el-form-item label="输入单价（元 / 百万 Token）"><el-input-number v-model="form.inputRate" :min="0" :precision="6" /></el-form-item>
            <el-form-item label="缓存读取单价（元 / 百万 Token）"><el-input-number v-model="form.cachedRate" :min="0" :precision="6" /></el-form-item>
            <el-form-item label="输出单价（元 / 百万 Token）"><el-input-number v-model="form.outputRate" :min="0" :precision="6" /></el-form-item>
            <el-form-item label="启用模型"><el-switch v-model="form.enabled" aria-label="启用模型" /></el-form-item>
          </div>
        </el-collapse-item>
      </el-collapse>
      <div class="dlc-actions dlc-model-actions"><el-button :disabled="busy" @click="visible = false">取消</el-button>
        <el-button type="primary" native-type="submit" :loading="busy" :disabled="!valid">保存模型</el-button></div>
    </el-form>
  </el-dialog>
</template>

<script setup lang="ts">
import { ElMessage, ElMessageBox } from 'element-plus'
import request from '@/config/axios'
import { ai, modelUseLabels } from './ai'
import type { Model, ModelProvider } from './ai'

const props = defineProps<{ models: Model[]; busy: boolean; save: (action: string, data: object, secret?: string) => Promise<boolean> }>()
const both = ['chat', 'embedding']
const localPreset = (id: string, label: string, base: string, example: string, adapter = id): ModelProvider =>
  ({ id, label, base, example, adapter, kinds: both, keyLabel: 'API Key', help: '' })
const localPresets = [
  localPreset('ollama', 'Ollama', 'http://127.0.0.1:11434', '例如 qwen3:8b'),
  localPreset('vllm', 'vLLM', 'http://127.0.0.1:8000/v1', '填写 vLLM 暴露的模型 ID'),
  localPreset('local-compatible', '自建 OpenAI 兼容服务', 'http://127.0.0.1:8000/v1', '填写自建服务的模型 ID', 'openai')
]
const customCloud = localPreset('cloud-compatible', '其他 OpenAI 兼容服务', '', '填写服务商提供的模型 ID', 'openai')
const cloudPresets = ref<ModelProvider[]>([customCloud])
let catalogRequest: Promise<ModelProvider[]> | undefined

function loadProviders() {
  catalogRequest ??= request.get<ModelProvider[]>({ url: `${ai}/admin/providers` }).then(value => {
    cloudPresets.value = value
    return value
  }).catch(error => { catalogRequest = undefined; throw error })
  return catalogRequest
}

onMounted(() => { void loadProviders().catch(() => undefined) })

function blank(cloud: boolean): Model {
  return { name: '', providerModel: '', baseUrl: '', kind: 'chat', cloud, enabled: true, uses: [], maxInputTokens: 0, maxOutputTokens: 0, rateLimit: 0 }
}

const form = ref<Model>(blank(false))
const original = ref<Model>()
const identifier = ref('')
const key = ref('')
const visible = ref(false)
const presetId = ref('ollama')
const advanced = ref<string[]>([])
const testing = ref<string>()
const presets = computed(() => form.value.cloud ? cloudPresets.value : localPresets)
const preset = computed(() => presets.value.find(item => item.id === presetId.value) ?? presets.value[0])
const kinds = computed(() => [...new Set([...preset.value.kinds, ...(original.value && identifyPreset(original.value) === presetId.value ? [original.value.kind] : [])])])
const deepSeekAddress = (address: string) => /^https:\/\/api\.deepseek\.com(?:\/v1)?\/?$/i.test(address.trim())
const officialDeepSeek = computed(() => form.value.cloud && deepSeekAddress(form.value.baseUrl))
const officialKimi = computed(() => form.value.cloud && /^https:\/\/api\.moonshot\.(?:cn|ai)\/v1\/?$/i.test(form.value.baseUrl.trim()))
const resemblesKey = (value: string) => /^(?:sk|ak|pk)[-_][a-z0-9][a-z0-9_-]{15,}$/i.test(value)
const invalidIdentifier = (model: Model) => model.cloud && (model.providerModel.endsWith('/[invalid-model-id]')
  || resemblesKey(model.providerModel.slice(model.providerModel.indexOf('/') + 1).trim()))
const modelIdError = computed(() => {
  const id = identifier.value.trim()
  if ((form.value.cloud && resemblesKey(id)) || (id && id === key.value.trim())) return '模型 ID 疑似填入了 API Key，请核对两个字段。'
  if (!id && original.value && invalidIdentifier(original.value)) return '请填写服务商提供的模型 ID。'
  if (/\s/.test(id)) {
    if (officialDeepSeek.value) return 'DeepSeek 模型 ID 不能包含空格。V4.1 Flash 请填写 deepseek-flash。'
    if (officialKimi.value) return 'Kimi 模型 ID 不能包含空格。K3.1 Pro 请填写 kimi-k3.1-pro。'
  }
  return ''
})
const dialogTitle = computed(() => `${original.value ? '编辑' : '添加'}${form.value.cloud ? '公网模型' : '本地模型'}`)
const providerModel = computed(() => {
  const current = original.value
  const id = identifier.value.trim()
  if (current && current.kind === form.value.kind && identifyPreset(current) === presetId.value) {
    return current.providerModel.split('/')[0] + '/' + id
  }
  if (presetId.value === 'ollama') return `${form.value.kind === 'embedding' ? 'ollama' : 'ollama_chat'}/${id}`
  return `${preset.value.adapter}/${id}`
})
const keyRequired = computed(() => {
  const previous = original.value
  const otherChanges = !previous || previous.baseUrl !== form.value.baseUrl.trim()
    || previous.kind !== form.value.kind || previous.rateLimit !== form.value.rateLimit
  const reuseKey = previous?.connection && !previous.pending && previous.keyConfigured
    && (officialDeepSeek.value || officialKimi.value) && previous.providerModel.startsWith('openai/') && providerModel.value.startsWith('openai/')
  const changed = otherChanges || (!reuseKey && previous?.providerModel !== providerModel.value)
  return changed && (form.value.cloud || Boolean(previous?.keyConfigured))
})
const valid = computed(() => Boolean(form.value.name.trim() && identifier.value.trim() && form.value.baseUrl.trim()
  && !modelIdError.value && (!keyRequired.value || key.value.trim())))

function identifyPreset(model: Model) {
  if (!model.cloud) {
    if (/^ollama(?:_chat)?\//.test(model.providerModel)) return 'ollama'
    return model.providerModel.startsWith('vllm/') ? 'vllm' : 'local-compatible'
  }
  const host = URL.canParse(model.baseUrl) ? new URL(model.baseUrl).hostname : ''
  if (host.startsWith('dashscope') && host.endsWith('.aliyuncs.com') || host.endsWith('.maas.aliyuncs.com')) return 'dashscope'
  if (host.endsWith('.openai.azure.com') || host.endsWith('.services.ai.azure.com')) return 'azure'
  if (/^bedrock-(runtime|mantle)\./.test(host)) return 'bedrock'
  return cloudPresets.value.find(item => item.base && new URL(item.base).hostname === host)?.id ?? customCloud.id
}

async function open(cloud: boolean, model?: Model) {
  if (cloud) await loadProviders().catch(() => undefined)
  original.value = model ? { ...model } : undefined
  form.value = model ? { ...model, uses: model.uses ?? [], maxInputTokens: model.maxInputTokens ?? 0, maxOutputTokens: model.maxOutputTokens ?? 0 } : blank(cloud)
  key.value = ''
  advanced.value = []
  identifier.value = model && !invalidIdentifier(model) ? model.providerModel.slice(model.providerModel.indexOf('/') + 1) : ''
  if (model) presetId.value = identifyPreset(model)
  else selectPreset(presets.value[0].id)
  visible.value = true
}

function selectPreset(value: string) {
  presetId.value = value
  form.value.baseUrl = preset.value.base
  if (!preset.value.kinds.includes(form.value.kind)) form.value.kind = preset.value.kinds[0]
  key.value = ''
}

async function save() {
  if (!valid.value || props.busy) return
  if (await props.save('model', { model: { ...form.value, providerModel: providerModel.value } }, key.value.trim())) {
    key.value = ''
    visible.value = false
  }
}

async function sync(model: Model) {
  if (model.id) await props.save('sync-model', { modelId: model.id })
}

async function probe(model: Model) {
  if (!model.id || testing.value) return
  if (model.cloud && !await ElMessageBox.confirm('将向该服务发送一条固定测试内容，可能产生少量 Token 用量。', '测试公网模型', {
    confirmButtonText: '开始测试', cancelButtonText: '取消', type: 'info'
  }).then(() => true, () => false)) return
  testing.value = model.id
  try {
    const value = await request.post<{ durationMs: number }>({ url: `${ai}/admin/models/${model.id}/probe`, timeout: 30000 })
    ElMessage.success(`连接成功 · ${value.durationMs} ms`)
  } catch { /* The request handler presents the error. */ }
  finally { testing.value = undefined }
}
</script>

<style scoped>
.dlc-model-actions { justify-content: flex-end; margin-top: 16px; }
.dlc-model-advanced { border-bottom: 0; }
.dlc-model-options { display: flex; width: 100%; gap: 12px; margin-top: 4px; }
.dlc-model-options :deep(.el-button + .el-button) { margin-left: 0; }
</style>
