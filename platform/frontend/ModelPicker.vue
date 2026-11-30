<template>
  <el-form-item label="使用模型">
    <el-select :model-value="selection.model ?? ''" :empty-values="[null, undefined]" aria-label="使用模型" class="dlc-form-wide"
      @change="value => emit('update:selection', { model: value || undefined, cloud: false })">
      <el-option label="按网关规则选择" value="" />
      <el-option v-for="model in models" :key="model.id" :label="`${model.name} · ${model.cloud ? '公网' : '内网'}`" :value="model.id">
        <span>{{ model.name }} · {{ model.cloud ? '公网' : '内网' }}</span>
        <el-tag v-if="model.recommended" size="small" class="dlc-model-recommended">推荐</el-tag>
      </el-option>
    </el-select>
  </el-form-item>
  <el-form-item v-if="!selection.model && models.some(model => model.cloud)">
    <el-checkbox :model-value="selection.cloud" @change="value => emit('update:selection', { cloud: Boolean(value) })">
      自动路由可使用公网模型
    </el-checkbox>
  </el-form-item>
</template>

<script setup lang="ts">
import type { ModelChoice, ModelSelection } from './ai'
defineProps<{ models: ModelChoice[]; selection: ModelSelection }>()
const emit = defineEmits<{ 'update:selection': [value: ModelSelection] }>()
</script>

<style scoped>
.dlc-model-recommended { margin-left: 8px; }
</style>
