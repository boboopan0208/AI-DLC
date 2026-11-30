<template>
  <div v-if="trace" class="dlc-stack">
    <div class="dlc-meta"><el-tag effect="plain" size="small">AI 草稿来源</el-tag>{{ trace.model }} · 模板 v{{ trace.templateVersion }} · 路由 #{{ trace.routeRevision }}</div>
    <div v-if="trace.skills?.length" class="dlc-meta" aria-label="引用技能">
      <el-tag v-for="skill in trace.skills" :key="skill.id" effect="plain" size="small">{{ skill.name }} · v{{ skill.version }}</el-tag>
    </div>
    <ul v-if="trace.citations.length" class="dlc-muted" aria-label="引用资料">
      <li v-for="entry in trace.citations" :key="`${entry.documentId}:${entry.location}`">{{ entry.project }} / {{ entry.document }} · {{ entry.version }} · {{ entry.location }}</li>
    </ul>
  </div>
</template>

<script setup lang="ts">
import { artifactInfo } from './ai'
import type { ArtifactInfo } from './ai'

const props = defineProps<{ project: number; kind: string; id: string; versionId?: string; refreshKey?: number }>()
const trace = ref<ArtifactInfo>()
watch(() => [props.project, props.kind, props.id, props.versionId, props.refreshKey] as const, async ([project, kind, id, versionId], _, cleanup) => {
  let active = true
  cleanup(() => { active = false })
  trace.value = undefined
  const value = await artifactInfo(project, kind, id, versionId).catch(() => undefined)
  if (active) trace.value = value ?? undefined
}, { immediate: true })
</script>
