<template>
  <section class="dlc-stack">
    <header class="dlc-card-heading">
      <div><h2>企业技能库</h2><p>发布适用于生成任务的规则和示例，任务会记录引用的技能版本。</p></div>
      <div class="dlc-actions">
        <el-button :disabled="busy" @click="load">刷新技能</el-button>
        <el-button type="primary" :disabled="busy" @click="edit()">新建技能</el-button>
      </div>
    </header>
    <el-table v-loading="busy" :data="current" row-key="id">
      <el-table-column label="技能" min-width="190">
        <template #default="{ row }"><strong>{{ row.name }}</strong><p class="dlc-muted">{{ row.description }}</p></template>
      </el-table-column>
      <el-table-column label="适用模块" min-width="190">
        <template #default="{ row }">{{ moduleNames(row.modules) }}</template>
      </el-table-column>
      <el-table-column label="版本" width="90"><template #default="{ row }">v{{ row.version }}</template></el-table-column>
      <el-table-column label="状态" width="100">
        <template #default="{ row }"><el-tag :type="row.enabled ? 'success' : 'info'">{{ row.enabled ? '已发布' : '已停用' }}</el-tag></template>
      </el-table-column>
      <el-table-column label="操作" width="205">
        <template #default="{ row }">
          <el-button link type="primary" @click="edit(row)">编辑并发布新版</el-button>
          <el-button link type="primary" @click="historyId = row.id">历史</el-button>
          <el-button link :disabled="busy" @click="toggle(row)">{{ row.enabled ? '停用' : '启用' }}</el-button>
        </template>
      </el-table-column>
    </el-table>
  </section>

  <el-dialog v-model="visible" :title="draft.id ? '发布技能新版' : '新建技能'" width="min(680px, 94vw)" :close-on-click-modal="!saving">
    <el-form label-position="top" @submit.prevent="publish">
      <el-form-item label="导入 SKILL.md">
        <input type="file" :key="fileKey" aria-label="导入 SKILL.md" accept=".md,text/markdown" @change="importMarkdown" />
      </el-form-item>
      <el-form-item label="技能名称" required><el-input v-model="draft.name" aria-label="技能名称" maxlength="100" /></el-form-item>
      <el-form-item label="说明"><el-input v-model="draft.description" aria-label="技能说明" maxlength="500" /></el-form-item>
      <el-form-item label="适用模块" required>
        <el-select v-model="draft.modules" aria-label="适用模块" multiple class="dlc-form-wide">
          <el-option v-for="key in modules" :key="key" :label="purposeLabels[key]" :value="key" />
        </el-select>
      </el-form-item>
      <el-form-item label="规则" required><el-input v-model="draft.rules" aria-label="技能规则" type="textarea" :rows="6" maxlength="24000" /></el-form-item>
      <el-form-item label="示例与参考资料"><el-input v-model="draft.examples" aria-label="示例与参考资料" type="textarea" :rows="4" maxlength="24000" /></el-form-item>
      <div class="dlc-actions" style="justify-content: flex-end">
        <el-button :disabled="saving" @click="visible = false">取消</el-button>
        <el-button type="primary" native-type="submit" :loading="saving" :disabled="!valid">发布技能</el-button>
      </div>
    </el-form>
  </el-dialog>

  <el-dialog :model-value="!!historyId" title="技能版本历史" width="min(680px, 94vw)" @close="historyId = undefined">
    <el-collapse>
      <el-collapse-item v-for="row in history" :key="row.version" :title="`v${row.version} · ${row.name}`">
        <p class="dlc-muted">{{ moduleNames(row.modules) }} · {{ new Date(row.publishedAt).toLocaleString('zh-CN') }}</p>
        <p class="dlc-skill-content">{{ row.rules }}</p>
        <p v-if="row.examples" class="dlc-skill-content">{{ row.examples }}</p>
      </el-collapse-item>
    </el-collapse>
  </el-dialog>
</template>

<script setup lang="ts">
import { ElMessage } from 'element-plus'
import request from '@/config/axios'
import { ai, purposeLabels } from './ai'
import type { SkillRef } from './ai'

interface SkillEdit { id?: string; expectedVersion: number; name: string; description: string; modules: string[]; rules: string; examples: string }
interface SkillVersion extends SkillRef { latest: number; name: string; description: string; modules: string[]; rules: string;
  examples: string; publishedAt: string; enabled: boolean }
const url = `${ai}/admin/skills`
const modules = ['requirement', 'prototype', 'plan', 'quote', 'proposal', 'operations']
const blank = (): SkillEdit => ({ expectedVersion: 0, name: '', description: '', modules: [], rules: '', examples: '' })
const draft = ref(blank())
const rows = ref<SkillVersion[]>([])
const busy = ref(false)
const saving = ref(false)
const visible = ref(false)
const fileKey = ref(0)
const historyId = ref<string>()
const current = computed(() => rows.value.filter(row => row.version === row.latest))
const history = computed(() => rows.value.filter(row => row.id === historyId.value).sort((a, b) => b.version - a.version))
const valid = computed(() => draft.value.name.trim() && draft.value.rules.trim() && draft.value.modules.length)
const moduleNames = (values: string[]) => values.map(key => purposeLabels[key]).join('、')

async function load() {
  if (busy.value) return
  busy.value = true
  try { rows.value = await request.get<SkillVersion[]>({ url }) }
  catch { /* The request handler presents the error. */ }
  finally { busy.value = false }
}
onMounted(load)

function edit(row?: SkillVersion) {
  draft.value = row ? { id: row.id, expectedVersion: row.version, name: row.name, description: row.description,
    modules: [...row.modules], rules: row.rules, examples: row.examples } : blank()
  fileKey.value++
  visible.value = true
}

async function importMarkdown(event: Event) {
  const input = event.target as HTMLInputElement
  const file = input.files?.[0]
  if (!file) return
  const editing = draft.value
  try {
    if (!/\.md$/i.test(file.name) || file.size > 100000) throw new Error('请选择 100 KB 以内的 Markdown 文件。')
    const raw = (await file.text()).replace(/\r\n/g, '\n').trim()
    if (!visible.value || draft.value !== editing) return
    const front = raw.match(/^---\n([\s\S]*?)\n---(?:\n|$)/)
    const read = (key: string) => front?.[1].match(new RegExp(`^${key}:[ \\t]*(.+)$`, 'm'))?.[1].trim().replace(/^(["'])(.*)\1$/, '$2')
    const rules = raw.slice(front?.[0].length ?? 0).trim()
    if (!rules || rules.length > 24000 || rules.includes('\0')) throw new Error('技能规则需为 1 至 24,000 字的正文。')
    draft.value.rules = rules
    const name = read('name') || rules.match(/^#\s+(.+)$/m)?.[1] || file.name.replace(/\.md$/i, '')
    draft.value.name ||= name.slice(0, 100)
    draft.value.description ||= (read('description') || '').slice(0, 500)
  } catch (error) { ElMessage.warning(error instanceof Error ? error.message : '无法读取技能文件。') }
  finally { input.value = '' }
}

async function publish() {
  if (saving.value || !valid.value) return
  saving.value = true
  try {
    await request.post<SkillVersion>({ url, data: draft.value })
    visible.value = false
    await load()
    ElMessage.success('技能已发布')
  } catch { /* The request handler presents the error. */ }
  finally { saving.value = false }
}

async function toggle(row: SkillVersion) {
  try {
    await request.post({ url: `${url}/${row.id}/status`, data: { version: row.version, enabled: !row.enabled } })
    await load()
  } catch { /* The request handler presents the error. */ }
}
</script>

<style scoped>
.dlc-skill-content { white-space: pre-wrap; overflow-wrap: anywhere; }
</style>
