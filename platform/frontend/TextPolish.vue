<template>
  <el-button link type="primary" :disabled="!modelValue?.trim() && !canDraft" :aria-label="action + ' ' + label" @click="open">{{ action }}</el-button>
  <el-dialog v-model="visible" append-to-body :title="action + ' · ' + label" width="min(720px, 94vw)">
    <el-form v-loading="loading" label-position="top" @submit.prevent="run">
      <el-form-item :label="drafting ? '起草依据' : '原文'"><div class="polish-text">{{ drafting ? draftSource?.text || '当前选定的定稿需求' : original }}</div></el-form-item>
      <ModelPicker v-if="models.length" v-model:selection="selection" :models="models" />
      <el-alert v-else-if="!loading" title="暂无可用文本生成模型，请检查模型管理。" type="info" :closable="false" />
      <el-form-item v-if="result" :label="'润色建议 · ' + result.model"><div class="polish-text">{{ result.text }}</div></el-form-item>
      <el-alert v-if="result && !result.changed" title="本次建议与原文相同，可更换模型或调整原文后重试。" type="info" :closable="false" />
      <el-alert v-if="failed" title="本次生成失败，可重试或更换模型。原文仍在下方草稿中。" type="warning" :closable="false" />
      <el-alert v-if="stale" title="原文已变更，请重新发起润色。" type="warning" :closable="false" />
      <div class="dlc-actions">
        <el-button @click="visible = false">取消</el-button>
        <el-button native-type="submit" :disabled="!models.length || stale" :loading="working">{{ drafting ? '生成起草建议' : '生成润色建议' }}</el-button>
        <el-button v-if="result?.changed" type="primary" :disabled="stale || working" @click="apply">{{ requirement ? '采纳到草稿' : '采纳到方案' }}</el-button>
      </div>
    </el-form>
  </el-dialog>
</template>

<script setup lang="ts">
import ModelPicker from './ModelPicker.vue'
import { confirmCloudUsage, generationOptions, polishSection } from './ai'
import type { ModelChoice, ModelSelection } from './ai'

const props = defineProps<{ project: number; field: string; label: string; modelValue?: string; requirement?: string;
  draftSource?: { text: string; id?: string; number?: number } }>()
const emit = defineEmits<{ 'update:modelValue': [text: string] }>()
const visible = ref(false)
const loading = ref(false)
const working = ref(false)
const original = ref('')
const models = ref<ModelChoice[]>([])
const selection = ref<ModelSelection>({ cloud: false })
const result = ref<{ text: string; model: string; changed: boolean }>()
const failed = ref(false)
const canDraft = computed(() => !!(props.draftSource?.text.trim() || props.draftSource?.id))
const drafting = computed(() => !original.value.trim())
const action = computed(() => !props.modelValue?.trim() && canDraft.value ? 'AI 起草' : 'AI 润色')
const sourceStamp = ref('')
const stale = computed(() => original.value !== (props.modelValue ?? '') || drafting.value && sourceStamp.value !== JSON.stringify(props.draftSource))
let session = 0
watch(visible, value => { if (!value) session++ }, { flush: 'sync' })
onUnmounted(() => { session++ })

async function open() {
  if (!props.modelValue?.trim() && !canDraft.value) return
  const id = ++session
  original.value = props.modelValue ?? ''
  sourceStamp.value = JSON.stringify(props.draftSource ?? null)
  failed.value = false
  result.value = undefined
  models.value = []
  selection.value = { cloud: false }
  loading.value = true
  working.value = false
  visible.value = true
  try {
    const options = await generationOptions(props.project, 'polish')
    if (id !== session) return
    models.value = options.models
    if (models.value.length && models.value.every(item => item.cloud)) selection.value = { model: models.value[0].id, cloud: false }
    if (!props.requirement && models.value.length) void run()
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
  failed.value = false
  try {
    if (allowCloud && !await confirmCloudUsage(drafting.value ? '当前商机线索及所选定稿需求' : '当前区块原文', model)) return
    if (id !== session || stale.value) return
    const response = await polishSection(props.project, { purpose: props.requirement ? undefined : 'proposal', requirement: props.requirement,
      section: props.field, text: original.value, model: model?.id, allowCloud, ...(drafting.value ? { draft: true,
        reference: props.draftSource?.text, source: props.draftSource?.id, sourceVersion: props.draftSource?.number } : {}) })
    if (id === session) result.value = response
  } catch { if (id === session) failed.value = true }
  finally { if (id === session) working.value = false }
}
function apply() {
  if (stale.value || !result.value?.changed) return
  emit('update:modelValue', result.value.text)
  visible.value = false
}
</script>

<style scoped>
.polish-text { white-space: pre-wrap; overflow-wrap: anywhere; max-height: 240px; overflow: auto; }
</style>
