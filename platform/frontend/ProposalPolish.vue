<template>
  <el-button link type="primary" :disabled="!modelValue?.trim()" :aria-label="'AI 润色 ' + label" @click="open">AI 润色</el-button>
  <el-dialog v-model="visible" append-to-body :title="'AI 润色 · ' + label" width="min(720px, 94vw)">
    <el-form v-loading="loading" label-position="top" @submit.prevent="run">
      <el-form-item label="原文"><div class="polish-text">{{ original }}</div></el-form-item>
      <ModelPicker v-if="models.length" v-model:selection="selection" :models="models" />
      <el-alert v-else-if="!loading" title="暂无可用文本生成模型，请检查模型管理。" type="info" :closable="false" />
      <el-form-item v-if="result" :label="'润色建议 · ' + result.model"><div class="polish-text">{{ result.text }}</div></el-form-item>
      <el-alert v-if="result && numberTokens(original) !== numberTokens(result.text)" title="建议中的数字或编号发生变化，采纳前请核对。" type="warning" :closable="false" />
      <el-alert v-if="stale" title="原文已变更，请重新发起润色。" type="warning" :closable="false" />
      <div class="dlc-actions">
        <el-button @click="visible = false">取消</el-button>
        <el-button native-type="submit" :disabled="!models.length || stale" :loading="working">生成润色建议</el-button>
        <el-button v-if="result" type="primary" :disabled="stale || working" @click="apply">采纳到方案</el-button>
      </div>
    </el-form>
  </el-dialog>
</template>

<script setup lang="ts">
import ModelPicker from './ModelPicker.vue'
import { confirmCloudUsage, generationOptions, numberTokens, polishSection } from './ai'
import type { ModelChoice, ModelSelection } from './ai'

const props = defineProps<{ project: number; field: 'notes' | 'outline' | 'approach'; label: string; modelValue?: string }>()
const emit = defineEmits<{ 'update:modelValue': [text: string] }>()
const visible = ref(false)
const loading = ref(false)
const working = ref(false)
const original = ref('')
const models = ref<ModelChoice[]>([])
const selection = ref<ModelSelection>({ cloud: false })
const result = ref<{ text: string; model: string }>()
const stale = computed(() => original.value !== props.modelValue)
let session = 0
watch(visible, value => { if (!value) session++ }, { flush: 'sync' })
onUnmounted(() => { session++ })

async function open() {
  if (!props.modelValue?.trim()) return
  const id = ++session
  original.value = props.modelValue
  result.value = undefined
  models.value = []
  selection.value = { cloud: false }
  loading.value = true
  working.value = false
  visible.value = true
  try {
    const options = await generationOptions(props.project, 'polish')
    if (id === session) models.value = options.models
  } catch { /* The request handler presents the error. */ }
  finally { if (id === session) loading.value = false }
}
async function run() {
  if (working.value || stale.value || !models.value.length) return
  const id = session
  const model = models.value.find(item => item.id === selection.value.model)
  const allowCloud = model?.cloud ?? selection.value.cloud
  working.value = true
  result.value = undefined
  try {
    if (allowCloud && !await confirmCloudUsage('当前方案区块的原文', model)) return
    if (id !== session || stale.value) return
    const response = await polishSection(props.project, { purpose: 'proposal', section: props.field,
      text: original.value, model: model?.id, allowCloud })
    if (id === session) result.value = response
  } catch { /* The request handler presents the error. */ }
  finally { if (id === session) working.value = false }
}
function apply() {
  if (stale.value || !result.value) return
  emit('update:modelValue', result.value.text)
  visible.value = false
}
</script>

<style scoped>
.polish-text { white-space: pre-wrap; overflow-wrap: anywhere; max-height: 240px; overflow: auto; }
</style>
