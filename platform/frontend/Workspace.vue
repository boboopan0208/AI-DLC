<template>
  <main class="dlc-workspace">
    <header class="dlc-heading">
      <div>
        <div class="dlc-eyebrow">{{ brand.name }} · 研发交付</div>
        <h1>{{ module.title }}</h1>
        <p>{{ descriptions[module.path] }}</p>
      </div>
      <div v-if="projects.length" class="dlc-current-project">
        <span>当前项目</span>
        <el-select :model-value="project?.id" aria-label="当前项目" filterable @change="selectProject">
          <el-option v-for="item in projects" :key="item.id" :label="item.name" :value="item.id" />
        </el-select>
      </div>
    </header>

    <nav v-if="project" class="dlc-tabs" aria-label="项目模块">
      <RouterLink v-for="item in orderedModules" :key="item.path" :to="moduleLink(item.path)"
        :class="{ 'is-current': module.path === item.path }">{{ item.title }}</RouterLink>
    </nav>

    <el-alert v-if="loadError" type="error" title="无法读取工作台。" :closable="false">
      <el-button text type="primary" @click="refresh">重新加载</el-button>
    </el-alert>
    <div v-else-if="initializing || (project && !view)" v-loading="true" class="dlc-loading" />
    <template v-else>
      <Overview v-if="module.path === 'projects' && project && view"
        :key="project.id" v-bind="{ project, view, busy, change, refreshWorkspace }" @shared="loadProjects" />
      <Projects v-if="module.path === 'projects'" :projects="projects" :selected="project?.id"
        @selected="selectProject" @created="projectCreated" />
      <component v-else-if="project && view" :is="screens[module.path]" :key="`${project.id}-${module.path}`"
        v-bind="{ project, view, busy, change, refreshWorkspace }" />
      <el-empty v-else description="创建项目后即可使用此模块。" class="dlc-card">
        <el-button type="primary" @click="router.push('/dlc/projects')">前往项目概览</el-button>
      </el-empty>
    </template>
  </main>
</template>

<script setup lang="ts">
import { ElMessage } from 'element-plus'
import request from '@/config/axios'
import { useRoute, useRouter } from 'vue-router'
import Overview from './Overview.vue'
import Projects from './Projects.vue'
import Requirements from './Requirements.vue'
import Prototypes from './Prototypes.vue'
import Plan from './Plan.vue'
import { modules } from './routes'
import { brand } from './ai'
import { endpoint } from './workspace'
import type { Project, View } from './workspace'
import './workspace.css'

const route = useRoute()
const router = useRouter()
const projects = ref<Project[]>([])
const workspace = ref<{ projectId: number; view: View }>()
const initializing = ref(true)
const loadError = ref(false)
const busy = ref(false)
const module = computed(() => modules.find(item => item.name === route.name) ?? modules[0])
const project = computed(() => projects.value.find(item => String(item.id) === route.query.project)
  ?? projects.value[0])
const view = computed(() => workspace.value?.projectId === project.value?.id ? workspace.value?.view : undefined)
const orderedModules = computed(() => [...modules].sort((a, b) => brand.value.order.indexOf(a.path) - brand.value.order.indexOf(b.path)))
const screens = { requirements: Requirements, prototypes: Prototypes, plan: Plan }
const descriptions = {
  projects: '统览项目进展、交付物和协作成员。',
  requirements: '从需求简述或来源素材生成草稿，评审后确认版本。',
  prototypes: '从定版需求生成可交互的 HTML 文件并管理版本。',
  plan: '生成瀑布或敏捷计划，管理排期版本与任务执行。'
}

const moduleLink = (path: string) => ({ path: `/dlc/${path}`, query: { project: project.value?.id } })

async function loadProjects() {
  projects.value = await request.get<Project[]>({ url: endpoint })
}

let loadId = 0
async function loadWorkspace(id: number | undefined) {
  const run = ++loadId
  if (!id) return
  loadError.value = false
  try {
    const updated = await request.get<View>({ url: `${endpoint}/${id}/workspace` })
    if (run === loadId) workspace.value = { projectId: id, view: updated }
  } catch {
    if (run === loadId) loadError.value = true
  }
}

const refreshWorkspace = () => loadWorkspace(project.value?.id)

async function refresh() {
  initializing.value = true
  loadError.value = false
  try {
    await loadProjects()
    await loadWorkspace(project.value?.id)
  } catch {
    loadError.value = true
  } finally {
    initializing.value = false
  }
}

function selectProject(id: number) {
  return router.push({ path: route.path, query: { project: id } })
}

async function projectCreated(item: Project) {
  projects.value = [item, ...projects.value]
  await selectProject(item.id)
}

async function change(action: string, data: object = {}) {
  const id = project.value?.id
  if (!id || !view.value || busy.value) return false
  busy.value = true
  try {
    const updated = await request.post<View>({ url: `${endpoint}/${id}/workspace`,
      data: { action, data, revision: view.value.workspace.revision } })
    if (project.value?.id !== id) return false
    workspace.value = { projectId: id, view: updated }
    return true
  } catch (error) {
    if (typeof error === 'string' && error.includes('刷新')) ElMessage.warning(error)
    return false
  } finally {
    busy.value = false
  }
}

watch(() => project.value?.id, id => { if (!initializing.value) void loadWorkspace(id) })
onMounted(refresh)
</script>
