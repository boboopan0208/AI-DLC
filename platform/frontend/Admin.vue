<template>
  <main class="dlc-workspace" v-loading="busy">
    <header class="dlc-heading"><div><div class="dlc-eyebrow">系统管理</div><h1>企业 AI 与品牌配置</h1><p>管理模型、路由策略、生成模板、使用预算和企业外观。</p></div>
      <el-button v-if="state" @click="refresh">刷新配置</el-button>
    </header>
    <el-alert v-if="failed" type="warning" title="当前账号无法读取配置。" :closable="false" />
    <section v-if="state" class="dlc-card">
      <el-tabs v-model="tab">
        <el-tab-pane label="模型管理" name="models">
          <ModelSettings :models="state.configuration.models" :busy="busy" :save="save" />
        </el-tab-pane>
        <el-tab-pane label="网关策略" name="rules">
          <header class="dlc-card-heading"><div><h2>路由规则</h2><p>按列表顺序匹配。候选模型按所选顺序调用。未命中规则时使用符合条件的推荐模型和可用模型。</p></div>
            <div class="dlc-actions"><el-button @click="addRule">添加规则</el-button><el-button type="primary" @click="save('rules', { rules })">发布路由规则</el-button></div></header>
          <div class="dlc-stack">
            <div v-for="(rule, index) in rules" :key="rule.id" class="dlc-card">
              <div class="dlc-card-heading"><strong>规则 {{ index + 1 }}</strong><div class="dlc-actions"><el-switch v-model="rule.enabled" aria-label="启用规则" /><el-button text :disabled="index === 0" @click="move(rules, index, -1)">上移</el-button><el-button text type="danger" @click="rules.splice(index, 1)">移除</el-button></div></div>
              <el-form label-position="top" class="dlc-fields">
                <el-form-item label="规则名称"><el-input v-model="rule.name" maxlength="80" /></el-form-item>
                <el-form-item label="业务类型"><el-select v-model="rule.purpose"><el-option v-for="key in rulePurposes" :key="key" :label="purposeLabels[key]" :value="key" /></el-select></el-form-item>
                <el-form-item label="项目编号（可选）"><el-input-number v-model="rule.projectId" :min="1" controls-position="right" /></el-form-item>
                <el-form-item label="候选模型（按添加顺序）"><el-select v-model="rule.models" multiple :multiple-limit="3"><el-option v-for="item in cfg?.models" :key="item.id" :label="item.name" :value="item.id!" /></el-select></el-form-item>
                <el-form-item label="最小输入长度（字符）"><el-input-number v-model="rule.minimumInput" :min="0" /></el-form-item>
                <el-form-item label="每次调用超时（秒）"><el-input-number v-model="rule.timeout" :min="3" :max="rule.purpose === 'prototype' ? 900 : 90" /></el-form-item>
              </el-form>
            </div>
            <el-empty v-if="!rules.length" description="暂无自定义路由规则" :image-size="65" />
            <div class="dlc-actions">
              <el-select v-model="previewPurpose" aria-label="模拟路由场景" style="width:160px"><el-option v-for="key in businessPurposes" :key="key" :value="key" :label="purposeLabels[key]" /></el-select>
              <el-input-number v-model="previewProject" :min="0" aria-label="模拟路由项目编号" />
              <el-checkbox v-model="previewCloud">允许公网</el-checkbox>
              <el-input-number v-model="previewLength" :min="0" aria-label="模拟输入长度" />
              <el-button @click="preview">试跑已发布规则</el-button>
            </div>
            <p v-if="previewText" role="status" class="dlc-muted">{{ previewText }}</p>
            <div class="dlc-actions"><el-select v-model="restoreRevision" aria-label="规则历史版本" style="width:180px" placeholder="选择历史规则"><el-option v-for="item in ruleHistory" :key="item.revision" :label="`配置 #${item.revision}`" :value="item.revision" /></el-select><el-button :disabled="!restoreRevision" @click="restore">回滚规则</el-button></div>
          </div>
        </el-tab-pane>
        <el-tab-pane label="生成模板" name="templates">
          <header class="dlc-card-heading"><div><h2>生成模板</h2><p>编辑后发布新版本。生成模块维持各自的输出字段校验。</p></div><el-button type="primary" @click="editTemplate()">新增模板</el-button></header>
          <el-table :data="latestTemplates">
            <el-table-column prop="name" label="模板名称" min-width="160" />
            <el-table-column label="业务模块"><template #default="{ row }">{{ purposeLabels[row.purpose] }}</template></el-table-column>
            <el-table-column prop="version" label="版本" width="85" />
            <el-table-column label="状态" width="100"><template #default="{ row }">{{ row.enabled ? '已发布' : '已停用' }}</template></el-table-column>
            <el-table-column label="操作" width="190"><template #default="{ row }"><el-button link type="primary" @click="editTemplate(row)">新版本</el-button><el-button link type="primary" @click="openTest(row)">试跑</el-button><el-button link type="primary" @click="showHistory(row.id)">历史</el-button></template></el-table-column>
          </el-table>
          <OfficeSettings />
        </el-tab-pane>
        <el-tab-pane label="技能库（SkillHub）" name="skills" lazy>
          <SkillSettings />
        </el-tab-pane>
        <el-tab-pane label="用量与预算" name="usage">
          <el-form label-position="top" class="dlc-fields" @submit.prevent="save('policy', { policy })">
            <el-form-item label="开放后台公网试跑"><el-switch v-model="policy.cloudTemplateTestEnabled" aria-label="开放后台公网试跑" /></el-form-item>
            <el-form-item label="企业月度硬预算（元）"><el-input-number v-model="policy.monthlyBudget" :min="0" :precision="2" placeholder="不限额" /></el-form-item>
            <el-form-item label="每项目月度硬预算（元）"><el-input-number v-model="policy.projectBudget" :min="0" :precision="2" placeholder="不限额" /></el-form-item>
            <el-form-item><el-button type="primary" native-type="submit">保存预算与试跑设置</el-button></el-form-item>
          </el-form>
          <Usage :key="state.revision" />
        </el-tab-pane>
        <el-tab-pane label="品牌与导航" name="brand">
          <el-form label-position="top" @submit.prevent="save('brand', { brand: branding })">
            <div class="dlc-fields">
              <el-form-item label="系统名称"><el-input v-model="branding.name" aria-label="系统名称" maxlength="45" /></el-form-item>
              <el-form-item label="页面背景色"><div class="dlc-actions"><el-color-picker v-model="branding.background" /><el-input v-model="branding.background" aria-label="页面背景色" placeholder="#F5F7FA" /></div></el-form-item>
            </div>
            <el-form-item label="系统 Logo"><div class="dlc-actions"><input type="file" aria-label="系统 Logo" accept="image/png,image/jpeg,image/webp" @change="logo" /><el-button v-if="branding.logo" @click="branding.logo = undefined">清除 Logo</el-button></div></el-form-item>
            <div class="dlc-card dlc-brand-preview" :style="{ backgroundColor: branding.background }"><img v-if="branding.logo" :src="branding.logo" alt="Logo 预览" /><strong>{{ branding.name || 'AI DLC' }}</strong></div>
            <div class="dlc-brand-navigation">
              <NavigationOrder v-model="branding.navigationOrder" :labels="navigationLabels" title="侧栏一级导航"
                description="拖动或使用上移、下移预览顺序，发布后应用到企业侧栏。" />
              <NavigationOrder v-model="branding.order" :labels="moduleLabels" title="研发交付子菜单"
                description="调整研发交付组内的顺序。" />
            </div>
            <div class="dlc-actions"><el-button @click="resetBrand">恢复默认</el-button><el-button type="primary" native-type="submit">发布品牌设置</el-button></div>
          </el-form>
        </el-tab-pane>
      </el-tabs>
    </section>

    <el-dialog v-model="templateOpen" title="生成模板" width="min(610px, 94vw)">
      <el-form label-position="top" @submit.prevent="saveTemplate">
        <el-form-item label="模板名称" required><el-input v-model="template.name" aria-label="模板名称" maxlength="120" /></el-form-item>
        <el-form-item label="业务模块"><el-select v-model="template.purpose" :disabled="Boolean(template.id)" @change="template.format = undefined"><el-option v-for="key in businessPurposes" :key="key" :value="key" :label="purposeLabels[key]" /></el-select></el-form-item>
        <el-form-item v-if="template.purpose === 'operations'" label="报告格式">
          <el-select v-model="template.format" aria-label="报告格式" clearable placeholder="Word 和 PPT 通用" @change="value => template.format = value || undefined">
            <el-option label="Word" value="docx" /><el-option label="PPT" value="pptx" />
          </el-select>
        </el-form-item>
        <el-form-item label="推荐模型"><el-select v-model="template.modelId" clearable placeholder="由网关策略选择"><el-option v-for="item in cfg?.models.filter(value => value.kind === 'chat')" :key="item.id" :value="item.id!" :label="item.name" /></el-select></el-form-item>
        <div v-if="template.purpose === 'requirement'" class="dlc-fields">
          <el-form-item v-for="option in requirementOptions" :key="option.key" :label="option.label">
            <el-select v-model="template[option.key]" clearable placeholder="不限" class="dlc-form-wide"><el-option v-for="value in option.values" :key="value" :value="value" :label="value" /></el-select>
          </el-form-item>
        </div>
        <el-form-item label="生成提示词" required><el-input v-model="template.prompt" aria-label="生成提示词" type="textarea" :rows="7" maxlength="12000" /></el-form-item>
        <el-form-item label="发布为可用版本"><el-switch v-model="template.enabled" /></el-form-item>
        <div class="dlc-actions"><el-button @click="openTest(template)">试跑当前内容</el-button><el-button type="primary" native-type="submit" :loading="busy">保存模板版本</el-button></div>
      </el-form>
    </el-dialog>
    <el-dialog v-model="testOpen" title="试跑生成" width="min(620px, 94vw)">
      <el-form label-position="top" @submit.prevent="test">
        <el-alert v-if="!testCloudEnabled" title="企业尚未开放后台公网试跑" type="warning" :closable="false" show-icon>
          <el-button link type="primary" :disabled="busy || testing" @click="enableTemplateCloudTest">启用后台公网试跑</el-button>
        </el-alert>
        <el-form-item label="脱敏样例"><el-input v-model="sample" aria-label="脱敏样例" type="textarea" :rows="4" maxlength="4000" /></el-form-item>
        <el-form-item>
          <el-checkbox v-model="testCloud" :disabled="!testCloudEnabled || testing">允许公网试跑</el-checkbox>
          <small v-if="testCloud" class="dlc-muted dlc-test-note">将向公网模型发送模板提示词和脱敏样例，可能产生用量。</small>
        </el-form-item>
        <el-button type="primary" native-type="submit" :disabled="!testReady" :loading="testing">运行测试</el-button>
      </el-form>
      <pre v-if="testResult" class="dlc-prose dlc-test-result">{{ testResult }}</pre>
    </el-dialog>
    <el-dialog v-model="templateHistoryOpen" title="模板历史" width="min(620px, 94vw)">
      <el-collapse><el-collapse-item v-for="item in templateHistory" :key="item.version" :title="`${item.name} · v${item.version} · ${item.enabled ? '曾发布' : '停用'}`"><p class="dlc-prose">{{ item.prompt }}</p></el-collapse-item></el-collapse>
    </el-dialog>
  </main>
</template>

<script setup lang="ts">
import { ElMessage, ElMessageBox } from 'element-plus'
import request from '@/config/axios'
import Usage from './Usage.vue'
import NavigationOrder from './NavigationOrder.vue'
import ModelSettings from './ModelSettings.vue'
import SkillSettings from './SkillSettings.vue'
import OfficeSettings from './OfficeSettings.vue'
import { ai, blankBrand, brand, moduleLabels, purposeLabels, requirementOptions } from './ai'
import { navigationLabels } from './brand'
import type { Brand, GenerationResult, Model, Policy, Rule, Settings, Template } from './ai'
import './workspace.css'

const state = ref<Settings>()
const busy = ref(false)
const failed = ref(false)
const tab = ref('models')
const cfg = computed(() => state.value?.configuration)
const templateOpen = ref(false)
const templateHistoryOpen = ref(false)
const templateHistory = ref<Template[]>([])
const testOpen = ref(false)
const testing = ref(false)
const sample = ref('为采购审批系统生成一份示例。')
const testCloud = ref(false)
const testResult = ref('')
const testInput = ref<{ purpose: string; prompt: string; model?: string }>({ purpose: 'requirement', prompt: '为样例编写简明规格。' })
const testCloudEnabled = computed(() => Boolean(cfg.value?.policy.cloudEnabled || cfg.value?.policy.cloudTemplateTestEnabled))
const testUsesCloudModel = computed(() => Boolean(testInput.value.model && cfg.value?.models.find(item => item.id === testInput.value.model)?.cloud))
const testReady = computed(() => !busy.value && Boolean(testInput.value.prompt.trim() && sample.value.trim())
  && (!testUsesCloudModel.value || testCloudEnabled.value && testCloud.value))
const blankTemplate = (): Template => ({ version: 0, purpose: 'requirement', name: '', prompt: '', enabled: true })
const template = ref<Template>(blankTemplate())
const rules = ref<Rule[]>([])
const policy = ref<Policy>({ cloudEnabled: false })
const branding = ref<Brand>(blankBrand())
const previewPurpose = ref('requirement')
const previewProject = ref(0)
const previewLength = ref(0)
const previewCloud = ref(false)
const previewText = ref('')
const restoreRevision = ref<number>()
const ruleHistory = ref<{ revision: number; action: string }[]>([])
const businessPurposes = ['requirement', 'prototype', 'plan', 'quote', 'proposal', 'operations']
const rulePurposes = ['all', ...businessPurposes, 'knowledge', 'polish', 'embedding']
const latestTemplates = computed(() => Array.from(new Map([...(cfg.value?.templates ?? [])].sort((a, b) => a.version - b.version)
  .map(item => [item.id, item])).values()))

function sync(result: Settings) {
  state.value = result
  rules.value = result.configuration.rules.map(item => ({ ...item, models: [...item.models] }))
  policy.value = { ...result.configuration.policy, cloudEnabled: false,
    cloudTemplateTestEnabled: Boolean(result.configuration.policy.cloudEnabled || result.configuration.policy.cloudTemplateTestEnabled) }
  const current = result.configuration.brand
  branding.value = { ...current, order: [...current.order],
    navigationOrder: [...(current.navigationOrder ?? Object.keys(navigationLabels))] }
}

async function loadHistory() {
  const records = await request.get<{ revision: number; action: string }[]>({ url: `${ai}/admin/history` })
  ruleHistory.value = records.filter(item => item.action.endsWith('rules'))
}

async function refresh() {
  busy.value = true
  failed.value = false
  try { sync(await request.get<Settings>({ url: `${ai}/admin` })); await loadHistory() }
  catch { failed.value = true }
  finally { busy.value = false }
}

async function save(action: string, data: object = {}, secret?: string) {
  if (!state.value || busy.value) return false
  busy.value = true
  try {
    const result = await request.post<Settings>({ url: `${ai}/admin`, data: { revision: state.value.revision, action, ...data },
      headers: secret ? { 'X-Dlc-Provider-Key': secret } : undefined })
    sync(result)
    if (action.includes('brand')) brand.value = result.configuration.brand
    if (action.includes('rules')) await loadHistory()
    ElMessage.success('配置已保存')
    return true
  } catch { return false }
  finally { busy.value = false }
}

function editTemplate(row?: Template) { template.value = row ? { ...row } : blankTemplate(); templateOpen.value = true }
async function saveTemplate() { if (await save('template', { template: template.value })) templateOpen.value = false }
function showHistory(id: string) {
  templateHistory.value = (cfg.value?.templates ?? []).filter(entry => entry.id === id).toReversed()
  templateHistoryOpen.value = true
}
function addRule() { rules.value.push({ id: crypto.randomUUID(), name: '', purpose: 'all', minimumInput: 0, timeout: 30, enabled: true, models: [] }) }
function move<T>(items: T[], index: number, direction: number) { const [item] = items.splice(index, 1); items.splice(index + direction, 0, item) }

async function restore() {
  const confirmed = await ElMessageBox.confirm('历史规则将作为新的活动版本发布。', '恢复路由规则', { type: 'warning' }).then(() => true, () => false)
  if (confirmed) await save('restore-rules', { restoreRevision: restoreRevision.value })
}

async function preview() {
  const result = await request.post<{ models: Model[] }>({ url: `${ai}/admin/preview`, data: {
    purpose: previewPurpose.value, project: previewProject.value, cloud: previewCloud.value, inputLength: previewLength.value
  } }).catch(() => undefined)
  previewText.value = result?.models.map(item => item.name).join(' → ') || '没有符合已发布策略的模型'
}

function openTest(row: Template) {
  testInput.value = { purpose: row.purpose, prompt: row.prompt, model: row.modelId }
  testResult.value = ''; testCloud.value = false; testOpen.value = true
}

async function enableTemplateCloudTest() {
  const savedPolicy = cfg.value?.policy
  if (!savedPolicy || testCloudEnabled.value) return
  const confirmed = await ElMessageBox.confirm('此设置仅用于后台模板试跑。管理员勾选允许公网试跑后，模板提示词和脱敏样例可能产生公网模型用量。',
    '启用后台公网试跑', { type: 'warning', confirmButtonText: '启用', cancelButtonText: '取消' }).then(() => true, () => false)
  if (confirmed) await save('policy', { policy: { ...savedPolicy, cloudTemplateTestEnabled: true } })
}

async function test() {
  if (!testReady.value || testing.value) return
  testing.value = true
  try {
    const result = await request.post<GenerationResult>({ url: `${ai}/admin/test`, timeout: 290000,
      data: { ...testInput.value, sample: sample.value, allowCloud: testCloudEnabled.value && testCloud.value } })
    testResult.value = `${result.model}\n${JSON.stringify(result.value, null, 2)}`
  } catch { testResult.value = '' }
  finally { testing.value = false }
}

function logo(event: Event) {
  const input = event.target as HTMLInputElement
  const file = input.files?.[0]
  if (!file) return
  if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type) || file.size > 256 * 1024) {
    ElMessage.warning('请选择 256 KB 内的 PNG、JPEG 或 WebP。'); input.value = ''; return
  }
  const reader = new FileReader()
  reader.onload = () => { if (typeof reader.result === 'string') branding.value.logo = reader.result }
  reader.readAsDataURL(file)
  input.value = ''
}

async function resetBrand() {
  if (await ElMessageBox.confirm('恢复系统默认品牌和导航顺序？', '恢复默认').then(() => true, () => false)) await save('reset-brand')
}

onMounted(refresh)
</script>

<style scoped>
.dlc-brand-preview { display: flex; align-items: center; gap: 14px; color: #263142; }
.dlc-brand-preview img { width: 42px; height: 42px; object-fit: contain; }
.dlc-brand-navigation { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(330px, 100%), 1fr)); gap: 18px; margin: 18px 0; }
.dlc-test-result { max-height: 290px; overflow: auto; }
.dlc-test-note { width: 100%; }
</style>
