<template>
  <main class="dlc-workspace" v-loading="loading">
    <header class="dlc-heading">
      <div><div class="dlc-eyebrow">{{ brand.name }}</div><h1>知识库</h1><p>管理项目资料和企业共享资料。</p></div>
      <el-select v-if="!enterprise && projects.length" :model-value="project?.id" aria-label="当前项目" filterable
        class="dlc-current-project" @change="selectProject">
        <el-option v-for="item in projects" :key="item.id" :label="item.name" :value="item.id" />
      </el-select>
    </header>
    <el-radio-group :model-value="enterprise ? 'enterprise' : 'project'" aria-label="资料库" @change="selectScope">
      <el-radio-button value="project">项目资料</el-radio-button>
      <el-radio-button value="enterprise">企业共享</el-radio-button>
    </el-radio-group>
    <section v-if="enterprise" class="dlc-card">
      <el-table :data="shared" :row-class-name="({ row }) => row.id === route.query.document ? 'current-row' : ''">
        <el-table-column prop="title" label="资料名称" />
        <el-table-column prop="projectName" label="来源项目" />
        <el-table-column prop="version" label="版本" width="110" />
        <template #empty><el-empty description="暂无企业共享资料" /></template>
      </el-table>
    </section>
    <Knowledge v-else-if="project && view" :key="project.id"
      v-bind="{ project, view, busy: false, change: async () => false, refreshWorkspace: load }" />
    <el-empty v-else-if="!loading" class="dlc-card" description="暂无可访问的项目资料" />
  </main>
</template>

<script setup lang="ts">
import request from '@/config/axios'
import { useRoute, useRouter } from 'vue-router'
import Knowledge from './Knowledge.vue'
import { ai, brand } from './ai'
import type { KnowledgeDocument } from './ai'
import { endpoint } from './workspace'
import type { Project, View } from './workspace'
import './workspace.css'

const route = useRoute()
const router = useRouter()
const projects = ref<Project[]>([])
const shared = ref<KnowledgeDocument[]>([])
const view = ref<View>()
const loading = ref(false)
const enterprise = computed(() => route.query.scope === 'enterprise')
const project = computed(() => projects.value.find(item => String(item.id) === route.query.project) ?? projects.value[0])
let version = 0

async function load() {
  const current = ++version
  loading.value = true
  view.value = undefined
  try {
    if (enterprise.value) {
      const items = await request.get<KnowledgeDocument[]>({ url: `${ai}/knowledge/enterprise` })
      if (current === version) shared.value = items
    } else if (project.value) {
      const value = await request.get<View>({ url: `${endpoint}/${project.value.id}/workspace` })
      if (current === version) view.value = value
    }
  } catch { /* The request handler presents the error. */ }
  finally { if (current === version) loading.value = false }
}

function selectProject(id: number) { void router.replace({ query: { project: id } }) }
function selectScope(scope: string | number | boolean | undefined) {
  void router.replace({ query: scope === 'enterprise' ? { scope } : { project: project.value?.id } })
}

watch([enterprise, () => project.value?.id], load)
onMounted(async () => {
  if (enterprise.value) void load()
  projects.value = await request.get<Project[]>({ url: endpoint }).catch(() => [])
})
</script>
