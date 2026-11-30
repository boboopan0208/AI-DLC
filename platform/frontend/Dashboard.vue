<template>
  <main v-loading="loading" class="dlc-workspace">
    <header class="dlc-heading">
      <div><div class="dlc-eyebrow">{{ brand.name }} · 首页</div><h1>项目总览</h1>
        <p>{{ dashboard?.enterprise ? '查看本企业的交付汇总，以及你有权访问的项目。' : '查看你负责或参与的项目及交付进展。' }}</p>
      </div>
      <el-button :icon="Refresh" @click="load">刷新数据</el-button>
    </header>

    <el-alert v-if="failed" title="暂时无法读取项目总览。" type="error" :closable="false" />
    <template v-if="dashboard && !failed">
      <section class="dlc-grid" :aria-label="dashboard.enterprise ? '企业项目汇总' : '我的项目汇总'">
        <div v-for="metric in metrics" :key="metric.label" class="dlc-card dlc-home-stat">
          <span class="dlc-actions"><el-icon><component :is="metric.icon" /></el-icon>{{ metric.label }}</span>
          <strong>{{ metric.value }}</strong><span class="dlc-muted">{{ metric.detail }}</span>
        </div>
      </section>

      <section v-if="upcoming.length" class="dlc-card" aria-labelledby="home-milestones">
        <header class="dlc-card-heading"><div><h2 id="home-milestones">近期里程碑</h2><p>显示你可访问项目中即将到期的未完成里程碑。</p></div></header>
        <ul class="dlc-home-milestones">
          <li v-for="item in upcoming" :key="item.id">
            <div><span class="dlc-muted">{{ item.name }}</span><RouterLink class="dlc-source-link" :to="destination(item, 'plan')">{{ item.milestone }}</RouterLink></div>
            <el-tag effect="plain" size="small">{{ item.due }} 截止</el-tag>
          </li>
        </ul>
      </section>

      <section class="dlc-card dlc-stack" aria-labelledby="home-projects">
        <header class="dlc-card-heading">
          <div><h2 id="home-projects">我可访问的项目</h2><p>{{ dashboard.projects.length }} 个项目</p></div>
          <el-radio-group v-model="filter" aria-label="项目筛选">
            <el-radio-button value="all">全部</el-radio-button>
            <el-radio-button value="owned">我负责的</el-radio-button>
            <el-radio-button value="shared">共享给我的</el-radio-button>
          </el-radio-group>
        </header>
        <el-table :data="pageProjects" row-key="id">
          <el-table-column label="项目" min-width="215">
            <template #default="{ row }">
              <RouterLink class="dlc-source-link dlc-home-project" :to="destination(row)">{{ row.name }}</RouterLink>
              <div v-if="row.description" class="dlc-muted dlc-home-description">{{ row.description }}</div>
            </template>
          </el-table-column>
          <el-table-column label="我的权限" width="110">
            <template #default="{ row }"><el-tag :type="row.access === 'owner' ? 'primary' : row.access === 'editor' ? 'success' : 'info'" effect="plain">{{ roleLabel[row.access as Access] }}</el-tag></template>
          </el-table-column>
          <el-table-column label="交付物" min-width="140">
            <template #default="{ row }">{{ row.confirmed }} 项需求已定版 · {{ row.prototypes }} 份原型</template>
          </el-table-column>
          <el-table-column label="计划进度" min-width="135">
            <template #default="{ row }">
              <template v-if="row.hasPlan">
                <el-progress :percentage="percentage(row.completed, row.tasks)" :stroke-width="7" />
                <span class="dlc-muted">{{ row.published ? '已发布' : '草案' }}</span>
              </template>
              <span v-else class="dlc-muted">{{ row.access === 'viewer' ? '暂无已发布计划' : '待生成' }}</span>
            </template>
          </el-table-column>
          <el-table-column label="工作入口" min-width="210">
            <template #default="{ row }">
              <div class="dlc-actions">
                <template v-if="row.access === 'owner'">
                  <RouterLink v-if="row.drafts" class="dlc-source-link" :to="destination(row, 'requirements')">{{ row.drafts }} 项待定版</RouterLink>
                  <RouterLink v-if="row.hasPlan && !row.published" class="dlc-source-link" :to="destination(row, 'plan')">计划待发布</RouterLink>
                  <RouterLink v-if="!row.drafts && (!row.hasPlan || row.published)" class="dlc-source-link" :to="destination(row)">打开项目</RouterLink>
                </template>
                <template v-else-if="row.access === 'editor'">
                  <RouterLink class="dlc-source-link" :to="destination(row, 'requirements')">{{ row.drafts ? `${row.drafts} 项草稿待编辑` : '编辑需求' }}</RouterLink>
                  <RouterLink class="dlc-source-link" :to="destination(row, 'prototypes')">原型</RouterLink>
                  <RouterLink class="dlc-source-link" :to="destination(row, 'plan')">计划</RouterLink>
                </template>
                <RouterLink v-else class="dlc-source-link" :to="destination(row)">查看交付进度</RouterLink>
              </div>
            </template>
          </el-table-column>
          <template #empty><el-empty :image-size="76" :description="dashboard.projects.length ? '此筛选下暂无项目' : '当前账号暂无可访问项目。'">
            <RouterLink v-if="!dashboard.projects.length" class="dlc-source-link" to="/dlc/projects">前往研发交付</RouterLink>
          </el-empty></template>
        </el-table>
        <el-pagination v-if="filtered.length > pageSize" v-model:current-page="page" :page-size="pageSize"
          :total="filtered.length" layout="prev, pager, next" class="dlc-home-pagination" />
      </section>
    </template>
  </main>
</template>

<script setup lang="ts">
import { Calendar, DocumentChecked, FolderOpened, Monitor, Refresh } from '@element-plus/icons-vue'
import request from '@/config/axios'
import { brand } from './brand'
import { endpoint, roleLabel } from './workspace'
import type { Access } from './workspace'
import './workspace.css'

defineOptions({ name: 'Index' })

interface ProjectCard {
  id: number
  name: string
  description: string
  access: Access
  confirmed: number
  drafts: number
  prototypes: number
  hasPlan: boolean
  published: boolean
  tasks: number
  completed: number
  milestone?: string
  due?: string
}

interface Dashboard {
  enterprise: boolean
  totals: { projects: number; confirmed: number; prototypes: number; tasks: number; completed: number }
  projects: ProjectCard[]
}

const dashboard = ref<Dashboard>()
const loading = ref(false)
const failed = ref(false)
const filter = ref<'all' | 'owned' | 'shared'>('all')
const page = ref(1)
const pageSize = 8
const filtered = computed(() => (dashboard.value?.projects ?? []).filter(item => filter.value === 'all'
  || (filter.value === 'owned' ? item.access === 'owner' : item.access !== 'owner')))
const pageProjects = computed(() => filtered.value.slice((page.value - 1) * pageSize, page.value * pageSize))
const upcoming = computed(() => (dashboard.value?.projects ?? []).filter(item => item.milestone && item.due)
  .sort((a, b) => Number(b.access === 'owner') - Number(a.access === 'owner') || (a.due ?? '').localeCompare(b.due ?? '')).slice(0, 5))
const percentage = (completed: number, tasks: number) => tasks ? Math.round(completed * 100 / tasks) : 0
const metrics = computed(() => {
  const data = dashboard.value
  if (!data) return []
  const total = data.totals
  const scope = data.enterprise ? '本企业汇总' : '可访问项目'
  return [
    { label: '项目数量', value: total.projects, detail: scope, icon: FolderOpened },
    { label: '已定版需求', value: total.confirmed, detail: '至少确认一个版本', icon: DocumentChecked },
    { label: '交互原型', value: total.prototypes, detail: '已创建原型', icon: Monitor },
    { label: '计划进度', value: `${percentage(total.completed, total.tasks)}%`, detail: `${total.completed} / ${total.tasks} 项任务完成`, icon: Calendar }
  ]
})

const destination = (item: ProjectCard, module = 'projects') => ({ path: `/dlc/${module}`, query: { project: item.id } })

async function load() {
  if (loading.value) return
  loading.value = true
  failed.value = false
  try {
    dashboard.value = await request.get<Dashboard>({ url: `${endpoint}/dashboard` })
    page.value = Math.min(page.value, Math.max(1, Math.ceil(filtered.value.length / pageSize)))
  } catch { failed.value = true }
  finally { loading.value = false }
}

watch(filter, () => { page.value = 1 })
onMounted(load)
onActivated(load)
</script>

<style scoped>
.dlc-home-stat { display: grid; gap: 8px; }
.dlc-home-stat .el-icon { color: var(--el-color-primary); }
.dlc-home-stat strong { font-size: 26px; line-height: 1.2; }
.dlc-home-milestones { list-style: none; margin: 15px 0 0; padding: 0; display: grid; grid-template-columns: repeat(auto-fit, minmax(min(245px, 100%), 1fr)); gap: 8px; }
.dlc-home-milestones li { border: 1px solid var(--dlc-border); border-radius: 8px; padding: 10px; display: flex; flex-wrap: wrap; gap: 8px; align-items: center; justify-content: space-between; }
.dlc-home-milestones li div { display: grid; min-width: 0; gap: 4px; overflow-wrap: anywhere; }
.dlc-home-project { font-weight: 650; }
.dlc-home-description { max-width: 100%; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.dlc-home-pagination { justify-content: flex-end; }
</style>
