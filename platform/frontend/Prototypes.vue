<template>
  <div class="dlc-split">
    <section class="dlc-card" aria-labelledby="prototype-list">
      <header class="dlc-card-heading"><h2 id="prototype-list">原型列表</h2>
        <el-button v-if="canEdit" type="primary" :icon="Plus" :disabled="!available.length" @click="openCreate()">生成原型</el-button>
      </header>
      <div v-if="prototypes.length" class="dlc-row-list">
        <button v-for="item in prototypes" :key="item.id" class="dlc-list-button" type="button"
          :aria-pressed="active?.id === item.id" @click="selectPrototype(item.id)">
          <strong>{{ item.name }}</strong><small>{{ sourceLabel(item.source) }}</small>
        </button>
      </div>
      <el-empty v-else description="暂无原型" :image-size="75" />
    </section>

    <section v-if="active" class="dlc-card dlc-stack" aria-label="原型文件">
      <header class="dlc-card-heading">
        <div><h2>{{ active.name }}</h2><p>来源 PRD <RouterLink class="dlc-source-link" :to="requirementLink(project, active.source)">{{ sourceLabel(active.source) }}</RouterLink></p></div>
      </header>
      <el-alert v-if="outdated" title="来源需求的当前定稿已变更。可用当前定稿另建原型。" type="warning" :closable="false" show-icon />
      <ArtifactVersions :project="project.id" kind="prototype" :artifact="active.id" :title="active.name"
        :refresh-key="historyKey" :editable="canEdit" :legacy="!!active.pages.length" :legacy-style="active.style"
        :selected="selectedVersion" @select="id => selectPrototype(active!.id, id)" @regenerate="openRegenerate" />
    </section>
    <el-empty v-else class="dlc-card" :description="available.length ? '选择定版需求，生成 HTML 原型。' : '先确认一个需求版本，即可生成原型。'">
      <RouterLink v-if="!available.length" class="dlc-source-link" :to="{ path: '/dlc/requirements', query: { project: project.id } }">前往需求管理</RouterLink>
    </el-empty>
  </div>

  <el-dialog v-model="creating" :title="regenerating ? '按意见再生成原型' : '生成原型'" width="min(540px, 94vw)" :close-on-click-modal="!generating">
    <el-form label-position="top" @submit.prevent="create">
      <el-form-item label="来源需求版本" required>
        <el-select v-model="source" aria-label="来源需求版本" class="dlc-form-wide" :disabled="!!regenerating" @change="useSourceName">
          <el-option v-for="item in available" :key="sourceKey(item)" :label="sourceLabel(item)" :value="sourceKey(item)" />
        </el-select>
      </el-form-item>
      <el-form-item v-if="!regenerating" label="原型名称" required><el-input v-model="name" aria-label="原型名称" maxlength="120" /></el-form-item>
      <el-form-item v-else label="修改意见">
        <el-input v-model="feedback" aria-label="修改意见" type="textarea" :rows="4" maxlength="4000" placeholder="例如增加扫码失败后的重试页" />
      </el-form-item>
      <el-form-item label="目标终端">
        <el-select :model-value="target" aria-label="目标终端" class="dlc-form-wide" @change="setTarget">
          <el-option v-for="(label, value) in prototypePlatforms" :key="value" :label="label" :value="value" />
          <el-option v-if="!regenerating" label="小程序 + 企业后台" value="pair" />
        </el-select>
      </el-form-item>
      <PrototypeStyleFields v-model:style="style" :label="target === 'pair' ? '小程序' : ''" :has-references="!!references.length" />
      <PrototypeStyleFields v-if="target === 'pair'" v-model:style="desktopStyle" label="企业后台" :has-references="!!references.length" />
      <el-form-item label="设计参考">
        <div class="dlc-form-wide dlc-stack">
          <input type="file" aria-label="设计参考文件" accept=".html,.htm,.png,.jpg,.jpeg" multiple @change="addReferences" />
          <small class="dlc-muted">最多 4 份，每份 4 MB。HTML 按静态文件解析。标有「识别设计截图」的模型可读取截图画面。</small>
          <div v-for="(item, index) in references" :key="item.key" class="dlc-stack">
            <div class="dlc-card-heading"><strong>{{ item.name }}</strong><el-button link type="danger" @click="removeReference(index)">移除</el-button></div>
            <el-input v-model="item.note" :aria-label="`第 ${index + 1} 份参考用途`" maxlength="500" placeholder="例如参考这份图的导航与按钮样式" />
          </div>
        </div>
      </el-form-item>
      <GenerationOptions v-model:choice="choice" :options="generation" :require-template="!!regenerating || !!references.length" allow-fallback />
      <p v-if="target === 'pair'" class="dlc-muted">使用生成模板提交两个任务，分别保存小程序和企业后台的 HTML。</p>
      <div class="dlc-actions" style="justify-content: flex-end">
        <el-button :disabled="generating" @click="creating = false">取消</el-button>
        <el-button type="primary" native-type="submit" :loading="busy || generating"
          :disabled="!source || !name.trim() || ((!!regenerating || target === 'pair' || !!references.length) && !choice.template)">
          {{ target === 'pair' ? '生成两份 HTML 原型' : choice.template ? '生成 HTML 原型' : '模拟生成原型' }}
        </el-button>
      </div>
    </el-form>
  </el-dialog>
</template>

<script setup lang="ts">
import { Plus } from '@element-plus/icons-vue'
import { ElMessage } from 'element-plus'
import { useRoute, useRouter } from 'vue-router'
import ArtifactVersions from './ArtifactVersions.vue'
import GenerationOptions from './GenerationOptions.vue'
import PrototypeStyleFields from './PrototypeStyleFields.vue'
import { defaultPrototypeStyle, prototypePlatforms } from './prototypeStyle'
import type { DesignReference, PrototypePlatform } from './prototypeStyle'
import { generationRequest, generationOptions, mockChoice } from './ai'
import type { GenerationOptions as Options } from './ai'
import { enqueue, enqueuePrototypePair } from './artifacts'
import type { ArtifactRevision } from './artifacts'
import { latestVersion, requirementLink, sourceKey, sourceLabel, sources, upload } from './workspace'
import type { WorkspaceProps } from './workspace'

const props = defineProps<WorkspaceProps>()
const route = useRoute()
const router = useRouter()
const requirements = computed(() => props.view.workspace.requirements)
const prototypes = computed(() => props.view.workspace.prototypes)
const available = computed(() => sources(requirements.value))
const canEdit = computed(() => props.view.access !== 'viewer')
const active = computed(() => prototypes.value.find(item => item.id === route.query.prototype) ?? prototypes.value[0])
const selectedVersion = computed(() => active.value?.id === route.query.prototype && typeof route.query.revision === 'string'
  ? route.query.revision : undefined)
const outdated = computed(() => active.value && latestVersion(requirements.value, active.value.source) !== active.value.source.number)
const creating = ref(false)
const generating = ref(false)
const generation = ref<Options>()
const choice = ref(mockChoice())
const source = ref('')
const name = ref('')
const regenerating = ref<string>()
const base = ref<ArtifactRevision>()
const feedback = ref('')
const historyKey = ref(0)
const target = ref<PrototypePlatform | 'pair'>('desktop')
const style = ref(defaultPrototypeStyle('desktop'))
const desktopStyle = ref(defaultPrototypeStyle('desktop'))
const references = ref<{ key: string; name: string; attachment?: string; note?: string; file?: File }[]>([])

function addReferences(event: Event) {
  const picker = event.target as HTMLInputElement
  const selected = [...(picker.files ?? [])]
  picker.value = ''
  if (selected.length + references.value.length > 4 || selected.some(file => file.size > 4 * 1024 * 1024)) {
    ElMessage.warning('最多引用 4 份设计文件，单份最大 4 MB。'); return
  }
  for (const file of selected) references.value.push({ key: crypto.randomUUID(), name: file.name, file, note: '' })
}

function removeReference(index: number) {
  references.value.splice(index, 1)
  if (!references.value.length) {
    if (style.value.palette === 'reference') style.value = defaultPrototypeStyle(style.value.platform)
    if (desktopStyle.value.palette === 'reference') desktopStyle.value = defaultPrototypeStyle('desktop')
  }
}

function selectPrototype(id: string, revision?: string) {
  return router.replace({ query: { project: props.project.id, prototype: id, revision } })
}

onMounted(() => {
  if (canEdit.value && typeof route.query.source === 'string' && available.value.some(item => sourceKey(item) === route.query.source)) openCreate(route.query.source)
})

function useSourceName() {
  const item = available.value.find(item => sourceKey(item) === source.value)
  if (item) name.value = `${item.title.slice(0, 114)}原型`
  const requirement = requirements.value.find(entry => entry.id === item?.id)
  const mobile = requirement?.projectType === '移动应用' || /小程序|手机端/.test(`${item?.title ?? ''} ${requirement?.brief ?? ''}`)
  setTarget(mobile ? 'mini-program' : 'desktop')
}

function setTarget(value: PrototypePlatform | 'pair') {
  target.value = value
  style.value = defaultPrototypeStyle(value === 'desktop' ? 'desktop' : 'mini-program')
  desktopStyle.value = defaultPrototypeStyle('desktop')
}

function openCreate(preselected?: string) {
  if (!available.value.length) return
  source.value = preselected ?? sourceKey(available.value[0])
  useSourceName()
  regenerating.value = undefined
  base.value = undefined
  references.value = []
  feedback.value = ''
  openGeneration()
}

function openRegenerate(row?: ArtifactRevision) {
  const item = active.value
  if (!item) return
  source.value = sourceKey(item.source)
  name.value = item.name
  regenerating.value = item.id
  base.value = row
  const previousStyle = row?.style ?? item.style ?? defaultPrototypeStyle('desktop')
  target.value = previousStyle.platform
  style.value = { ...previousStyle }
  references.value = (previousStyle.references ?? []).map(ref => ({ ...ref, key: ref.attachment, name: ref.name ?? '历史设计参考' }))
  feedback.value = ''
  openGeneration()
}

function openGeneration() {
  choice.value = mockChoice(base.value?.skills)
  generation.value = undefined
  void generationOptions(props.project.id, 'prototype').then(value => {
    generation.value = value
    if (value.models.length) choice.value.template = value.templates[0]?.id
    if (value.models.length === 1) choice.value.model = value.models[0].id
  }).catch(() => undefined)
  creating.value = true
}

async function create() {
  const item = available.value.find(item => sourceKey(item) === source.value)
  if (!item || generating.value || !name.value.trim() || ((target.value === 'pair' || references.value.length > 0) && !choice.value.template)) return
  generating.value = true
  try {
    if (choice.value.template) {
      const request = await generationRequest('prototype', generation.value, choice.value,
        { source: item.id, sourceVersion: item.number }, !!regenerating.value, references.value.length ? '本次还将传送设计参考的提取内容，支持识图的模型会收到截图。' : '')
      if (!request) return
      const assets = await Promise.all(references.value.map(async (entry): Promise<DesignReference> => ({
        attachment: entry.attachment ?? (await upload(props.project, entry.file!)).id, name: entry.name, note: entry.note
      })))
      const baseId = base.value?.status === 'succeeded' ? base.value.id : base.value?.baseId
      const command = { kind: 'prototype', artifactId: regenerating.value, baseId,
        name: name.value.trim(), feedback: feedback.value, request: { ...request, style: { ...style.value, references: assets } } }
      const jobs = target.value === 'pair' ? await enqueuePrototypePair(props.project.id, [
        { ...command, name: `${command.name.slice(0, 112)} · 小程序` },
        { ...command, name: `${command.name.slice(0, 112)} · 企业后台`, request: { ...request, style: { ...desktopStyle.value, references: assets } } }
      ]) : [await enqueue(props.project.id, command)]
      await props.refreshWorkspace()
      await selectPrototype(jobs[0].artifactId)
      historyKey.value++
      creating.value = false
      ElMessage.success(jobs.length === 2 ? '两份原型生成任务已提交' : '原型生成任务已提交')
    } else if (!regenerating.value && await props.change('create-prototype', { id: item.id, number: item.number, name: name.value, style: style.value })) {
      if (prototypes.value[0]) await selectPrototype(prototypes.value[0].id)
      creating.value = false
      ElMessage.success('模拟原型已生成')
    }
  } catch { /* The request handler presents the error. */ }
  finally { generating.value = false }
}
</script>
