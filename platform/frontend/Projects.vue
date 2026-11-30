<template>
  <section class="dlc-card" aria-labelledby="dlc-project-list">
    <header class="dlc-card-heading">
      <div><h2 id="dlc-project-list">我的项目</h2><p>打开个人项目或他人共享的项目。</p></div>
      <el-button type="primary" :icon="Plus" @click="openCreate">新建项目</el-button>
    </header>
    <el-table :data="projects" row-key="id">
      <el-table-column label="项目名称" min-width="190">
        <template #default="{ row }">
          <el-button link type="primary" @click="emit('selected', row.id)">{{ row.name }}</el-button>
          <el-tag v-if="row.id === selected" class="ml-8px" size="small" effect="plain">当前</el-tag>
        </template>
      </el-table-column>
      <el-table-column prop="description" label="项目说明" min-width="220" show-overflow-tooltip />
      <el-table-column label="可见范围" width="115">
        <template #default="{ row }"><el-tag effect="plain">{{ row.shared ? '共享项目' : '个人项目' }}</el-tag></template>
      </el-table-column>
      <el-table-column label="我的权限" width="120">
        <template #default="{ row }">{{ roleLabel[row.access as Access] }}</template>
      </el-table-column>
      <template #empty><el-empty description="创建第一个项目，开始管理研发交付。" :image-size="80" /></template>
    </el-table>
  </section>

  <el-dialog v-model="creating" title="新建项目" width="min(460px, 94vw)" :close-on-click-modal="!saving">
    <el-form label-position="top" @submit.prevent="createProject">
      <el-form-item label="项目名称" required :error="nameError">
        <el-input v-model="form.name" aria-label="项目名称" maxlength="120" placeholder="例如：采购审批系统" />
      </el-form-item>
      <el-form-item label="项目说明">
        <el-input v-model="form.description" aria-label="项目说明" type="textarea" :rows="3" maxlength="1000" />
      </el-form-item>
      <div class="dlc-actions" style="justify-content: flex-end">
        <el-button :disabled="saving" @click="creating = false">取消</el-button>
        <el-button type="primary" native-type="submit" :loading="saving">创建项目</el-button>
      </div>
    </el-form>
  </el-dialog>
</template>

<script setup lang="ts">
import { Plus } from '@element-plus/icons-vue'
import { ElMessage } from 'element-plus'
import request from '@/config/axios'
import { endpoint, roleLabel } from './workspace'
import type { Access, Project } from './workspace'

defineProps<{ projects: Project[]; selected?: number }>()
const emit = defineEmits<{ selected: [id: number]; created: [project: Project] }>()
const form = reactive({ name: '', description: '' })
const creating = ref(false)
const saving = ref(false)
const nameError = ref('')

function openCreate() {
  Object.assign(form, { name: '', description: '' })
  nameError.value = ''
  creating.value = true
}

async function createProject() {
  if (saving.value) return
  const name = form.name.trim()
  nameError.value = name ? '' : '请输入项目名称。'
  if (!name) return
  saving.value = true
  try {
    const project = await request.post<Project>({ url: endpoint, data: { name, description: form.description.trim() } })
    creating.value = false
    emit('created', project)
    ElMessage.success('项目已创建')
  } catch {
    // The platform request handler shows the error and the form stays open.
  } finally {
    saving.value = false
  }
}
</script>
