<template>
  <section class="dlc-project-summary dlc-card">
    <div class="dlc-card-heading">
      <div class="dlc-summary-name">
        <span class="dlc-summary-icon"><el-icon><FolderOpened /></el-icon></span>
        <div>
          <div class="dlc-meta"><el-tag size="small" effect="plain">{{ collaborators.length ? '共享项目' : '个人项目' }}</el-tag>
            {{ roleLabel[view.access] }} · 项目 #{{ project.id }}</div>
          <h2>{{ project.name }}</h2>
          <p>{{ project.description || '暂无项目说明' }}</p>
        </div>
      </div>
      <div v-if="view.access === 'owner'" class="dlc-actions">
        <el-button :icon="User" @click="openMembers">共享项目</el-button>
        <el-button @click="usageOpen = true">项目 AI 用量</el-button>
      </div>
    </div>
  </section>

  <section class="dlc-grid" aria-label="项目进展">
    <RouterLink v-for="stat in stats" :key="stat.path" :to="{ path: stat.path, query: { project: project.id } }" class="dlc-card dlc-stat">
      <div class="dlc-stat-label"><el-icon><component :is="stat.icon" /></el-icon>{{ stat.title }}</div>
      <strong>{{ stat.value }}</strong>
      <span class="dlc-muted">{{ stat.detail }}</span>
    </RouterLink>
  </section>

  <section class="dlc-grid" aria-label="售前与运维交付物">
    <div v-for="item in businessStats" :key="item.kind" class="dlc-card dlc-stat">
      <RouterLink class="dlc-stat-label dlc-source-link" :to="businessLink(item.kind)">{{ businessNames[item.kind] }}</RouterLink>
      <strong>{{ item.count ?? '—' }}</strong>
      <RouterLink v-if="item.latest" class="dlc-source-link" :to="businessLink(item.kind, item.latest.id)">
        {{ item.latest.title }}{{ item.latest.number ? ' · v' + item.latest.number : '' }} · {{ officeState(item.latest) }}
      </RouterLink>
      <span v-else class="dlc-muted">{{ item.count === 0 ? '暂无交付物' : '暂无交付数据' }}</span>
    </div>
  </section>

  <div class="dlc-overview-detail">
    <section class="dlc-card dlc-stack" aria-labelledby="dlc-deliverables">
      <header class="dlc-card-heading"><h2 id="dlc-deliverables">交付物</h2></header>
      <ul class="dlc-deliverables">
        <li><span>最新需求版本</span>
          <RouterLink v-if="latestRequirement" class="dlc-source-link" :to="requirementLink(project, latestRequirement)">{{ sourceLabel(latestRequirement) }}</RouterLink>
          <span v-else class="dlc-muted">待定版</span>
        </li>
        <li><span>最近创建的原型</span>
          <RouterLink v-if="latestPrototype" class="dlc-source-link" :to="{ path: '/dlc/prototypes', query: { project: project.id, prototype: latestPrototype.id } }">{{ latestPrototype.name }}</RouterLink>
          <span v-else class="dlc-muted">待生成</span>
        </li>
        <li><span>目标交付日</span><strong v-if="view.workspace.plan?.deadline">{{ view.workspace.plan.deadline }}</strong><span v-else class="dlc-muted">待确定</span></li>
      </ul>
    </section>
    <section class="dlc-card dlc-stack" aria-labelledby="dlc-next">
      <header class="dlc-card-heading"><h2 id="dlc-next">下一项待办</h2></header>
      <div v-if="nextTask" class="dlc-stack">
        <div class="dlc-meta"><el-tag size="small" effect="light">{{ nextTask.milestone }}</el-tag>{{ nextTask.end }} 截止</div>
        <RouterLink class="dlc-source-link" :to="{ path: '/dlc/plan', query: { project: project.id } }">{{ nextTask.name }}</RouterLink>
        <span class="dlc-muted">{{ nextTask.owner }} · {{ nextTask.status }}</span>
      </div>
      <p v-else class="dlc-muted">{{ view.workspace.plan ? '计划任务已全部完成。' : '生成项目计划后，按截止日期显示待办。' }}</p>
    </section>
  </div>

  <section class="dlc-card" aria-labelledby="dlc-members">
    <div class="dlc-card-heading"><h2 id="dlc-members">项目成员</h2><span class="dlc-muted">{{ view.members.length }} 人</span></div>
    <div class="dlc-actions">
      <div v-for="member in view.members" :key="member.username" class="dlc-member">
        <el-avatar :size="34">{{ member.name?.slice(0, 1) || member.username[0] }}</el-avatar>
        <div><strong>{{ member.name || member.username }}</strong><div class="dlc-muted">{{ roleLabel[member.access] }}</div></div>
      </div>
    </div>
  </section>

  <el-dialog v-model="membersOpen" title="共享项目" width="min(530px, 94vw)">
    <el-form label-position="top" @submit.prevent="share">
      <div class="dlc-fields">
        <el-form-item label="企业账号登录名" required>
          <el-input v-model="username" aria-label="企业账号登录名" maxlength="30" placeholder="输入登录名" />
        </el-form-item>
        <el-form-item label="项目权限">
          <el-select v-model="access" aria-label="项目权限" class="dlc-form-wide">
            <el-option label="仅查看" value="viewer" /><el-option label="可编辑" value="editor" />
          </el-select>
        </el-form-item>
      </div>
      <el-button type="primary" native-type="submit" :loading="busy" :disabled="!username.trim()">保存共享设置</el-button>
    </el-form>
    <el-table v-if="collaborators.length" :data="collaborators" class="mt-14px">
      <el-table-column prop="username" label="登录名" />
      <el-table-column label="权限"><template #default="{ row }">{{ roleLabel[row.access as Access] }}</template></el-table-column>
      <el-table-column label="操作" width="155">
        <template #default="{ row }">
          <el-button link type="primary" @click="username = row.username; access = row.access">调整</el-button>
          <el-popconfirm title="移除该成员的项目访问权限？" confirm-button-text="移除" cancel-button-text="取消"
            @confirm="updateMember(row.username, 'remove')">
            <template #reference><el-button link type="danger" :disabled="busy">移除</el-button></template>
          </el-popconfirm>
        </template>
      </el-table-column>
    </el-table>
  </el-dialog>
  <el-dialog v-model="usageOpen" title="项目 AI 用量" width="min(1100px, 95vw)" destroy-on-close><Usage :project="project.id" /></el-dialog>
</template>

<script setup lang="ts">
import { Calendar, Document, FolderOpened, Monitor, User } from '@element-plus/icons-vue'
import { ElMessage } from 'element-plus'
import Usage from './Usage.vue'
import { versionsOf } from './artifacts'
import type { ArtifactRevision } from './artifacts'
import { businessNames, businessPaths, businessRouteNames, officeState } from './office'
import type { BusinessKind } from './office'
import { requirementLink, roleLabel, sourceLabel, taskProgress } from './workspace'
import type { Access, WorkspaceProps } from './workspace'

const props = defineProps<WorkspaceProps>()
const router = useRouter()
const kinds = (Object.keys(businessNames) as BusinessKind[]).filter(kind => router.hasRoute(businessRouteNames[kind]))
const businessRevisions = ref<Partial<Record<BusinessKind, ArtifactRevision[]>>>({})
const businessStats = computed(() => kinds.map(kind => {
  const rows = businessRevisions.value[kind]
  return { kind, count: rows && new Set(rows.filter(row => row.status === 'succeeded').map(row => row.artifactId)).size,
    latest: rows?.find(row => row.status === 'succeeded') ?? rows?.[0] }
}))
const businessLink = (kind: BusinessKind, artifact?: string) => ({ path: businessPaths[kind], query: { project: props.project.id, artifact } })
onMounted(async () => {
  const project = props.project.id
  const results = await Promise.allSettled(kinds.map(kind => versionsOf(project, kind)))
  if (props.project.id !== project) return
  results.forEach((result, index) => {
    if (result.status === 'fulfilled') businessRevisions.value[kinds[index]] = result.value
  })
})
const emit = defineEmits<{ shared: [] }>()
const membersOpen = ref(false)
const usageOpen = ref(false)
const username = ref('')
const access = ref<'editor' | 'viewer'>('viewer')
const collaborators = computed(() => props.view.members.filter(member => member.access !== 'owner'))
const latestRequirement = computed(() => props.view.workspace.requirements.flatMap(item => item.versions.slice(0, 1)
  .map(version => ({ id: item.id, title: item.title, number: version.number, date: version.date })))
  .sort((left, right) => right.date.localeCompare(left.date))[0])
const latestPrototype = computed(() => props.view.workspace.prototypes[0])
const nextTask = computed(() => props.view.workspace.plan?.tasks.filter(item => item.status !== '已完成' && item.end)
  .sort((left, right) => left.end!.localeCompare(right.end!))[0])
const stats = computed(() => {
  const { requirements, prototypes, plan } = props.view.workspace
  return [
    { title: '需求', value: requirements.length, detail: `${requirements.filter(item => item.versions.length).length} 项已定版`, path: '/dlc/requirements', icon: Document },
    { title: '原型', value: prototypes.length, detail: '可点击的页面流程', path: '/dlc/prototypes', icon: Monitor },
    { title: '计划进度', value: `${taskProgress(plan?.tasks)}%`, detail: plan ? `${plan.tasks.length} 项任务 · ${plan.publishedAt ? '已发布' : '草案'}` : '尚未生成计划', path: '/dlc/plan', icon: Calendar }
  ]
})

function openMembers() {
  username.value = ''
  access.value = 'viewer'
  membersOpen.value = true
}

async function updateMember(name: string, role: 'editor' | 'viewer' | 'remove') {
  if (await props.change('share', { username: name, access: role })) {
    username.value = ''
    emit('shared')
    ElMessage.success(role === 'remove' ? '成员已移除' : '共享设置已保存')
  }
}

function share() {
  return updateMember(username.value.trim(), access.value)
}

</script>

<style scoped>
.dlc-project-summary { background: linear-gradient(115deg, var(--el-color-primary-light-9), var(--dlc-card) 62%); }
.dlc-summary-name { display: flex; align-items: center; gap: 14px; min-width: 0; }
.dlc-summary-name h2 { margin-top: 5px; font-size: 22px; overflow-wrap: anywhere; }
.dlc-summary-icon { display: grid; place-items: center; width: 48px; height: 48px; flex: 0 0 48px; border-radius: 12px; color: var(--el-color-primary); background: var(--el-color-primary-light-8); font-size: 24px; }
.dlc-stat { display: grid; gap: 7px; color: inherit; text-decoration: none; }
.dlc-stat:hover { border-color: var(--el-color-primary-light-5); }
.dlc-stat-label { display: flex; align-items: center; gap: 7px; font-size: 13px; }
.dlc-stat-label .el-icon { color: var(--el-color-primary); }
.dlc-stat strong { font-size: 26px; line-height: 1.15; }
.dlc-member { display: flex; gap: 8px; align-items: center; padding: 4px 16px 4px 0; font-size: 14px; }
.dlc-overview-detail { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(300px, 100%), 1fr)); gap: 12px; }
.dlc-deliverables { display: grid; gap: 10px; margin: 0; padding: 0; list-style: none; }
.dlc-deliverables li { display: flex; justify-content: space-between; align-items: baseline; flex-wrap: wrap; gap: 6px; font-size: 14px; }
</style>
