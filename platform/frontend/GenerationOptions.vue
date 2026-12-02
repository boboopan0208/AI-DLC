<template>
  <el-alert v-if="options?.templates.length && !options.models?.length" class="dlc-generation-warning"
    title="暂无已启用且同步的文本生成模型，可使用模拟生成。" type="warning"
    :closable="false" show-icon />
  <el-form-item label="生成模板">
    <el-select :model-value="choice.template ?? ''" :empty-values="[null, undefined]" aria-label="生成模板" class="dlc-form-wide"
      @change="value => emit('update:choice', { ...choice, template: value || undefined })">
      <el-option v-if="!requireTemplate" label="模拟生成" value="" />
      <el-option v-for="item in options?.templates" :key="item.id" :label="`${item.name} · v${item.version}`" :value="item.id!"
        :disabled="!options?.models?.length" />
    </el-select>
  </el-form-item>
  <template v-if="choice.template">
    <ModelPicker :models="options?.models ?? []" :selection="choice"
      @update:selection="selectModel" />
    <el-form-item v-if="allowFallback && choice.model && backupModels.length" label="备用模型">
      <div class="dlc-form-wide">
        <el-select :model-value="choice.fallbackModel" aria-label="备用模型" placeholder="可选" clearable class="dlc-form-wide"
          @change="value => emit('update:choice', { ...choice, fallbackModel: value || undefined })">
          <el-option v-for="model in backupModels" :key="model.id" :value="model.id" :label="`${model.name} · ${model.cloud ? '公网' : '内网'}`" />
        </el-select>
        <small class="dlc-muted">首选模型过载或暂不可用时，使用所选备用模型继续生成。</small>
      </div>
    </el-form-item>
    <el-form-item label="参考项目资料">
      <el-select :model-value="choice.documents" aria-label="参考项目资料" multiple filterable collapse-tags :multiple-limit="10" class="dlc-form-wide"
        placeholder="选取已经授权的资料" @change="value => emit('update:choice', { ...choice, documents: value })">
        <el-option v-for="item in options?.documents" :key="item.id" :label="`${item.projectName} / ${item.title} · ${item.version}`" :value="item.id" />
      </el-select>
    </el-form-item>
    <el-form-item v-if="skills.length" label="应用技能">
      <div class="dlc-form-wide">
        <el-select :model-value="choice.skills.map(skillKey)" aria-label="应用技能" multiple filterable
          :multiple-limit="8" class="dlc-form-wide" placeholder="选取已发布技能" @change="selectSkills">
          <el-option v-for="skill in skills" :key="skillKey(skill)" :value="skillKey(skill)" :label="skillLabel(skill)" />
        </el-select>
        <el-button v-if="canUpdate" link type="primary" @click="useLatest">改用最新版</el-button>
        <p v-if="selectedDescriptions.length" class="dlc-muted">{{ selectedDescriptions.join('；') }}</p>
        <p v-if="defaultSkill" class="dlc-muted">模板默认应用 {{ defaultSkill.name }} · v{{ defaultSkill.version }}</p>
      </div>
    </el-form-item>
  </template>
</template>

<script setup lang="ts">
import type { GenerationChoice, GenerationOptions, ModelSelection, SkillChoice, SkillRef } from './ai'
import ModelPicker from './ModelPicker.vue'
const props = defineProps<{ choice: GenerationChoice; options?: GenerationOptions; requireTemplate?: boolean; allowFallback?: boolean }>()
const emit = defineEmits<{ 'update:choice': [value: GenerationChoice] }>()
const skillKey = (skill: SkillRef) => `${skill.id}@${skill.version}`
const skillLabel = (skill: SkillChoice) => `${skill.name} · v${skill.version}${skill.latest ? '（最新）' : ''}`
const skills = computed(() => props.options?.skills ?? [])
const latest = computed(() => new Map(skills.value.filter(skill => skill.latest).map(skill => [skill.id, skill])))
const defaultSkill = computed(() => {
  const id = props.options?.templates.find(template => template.id === props.choice.template)?.defaultSkill
  return id && !props.choice.skills.some(skill => skill.id === id) ? latest.value.get(id) : undefined
})
const canUpdate = computed(() => props.choice.skills.some(skill => (latest.value.get(skill.id)?.version ?? 0) > skill.version))
const selectedDescriptions = computed(() => props.choice.skills.map(ref => skills.value.find(skill => skillKey(skill) === skillKey(ref)))
  .filter(skill => !!skill?.description).map(skill => skill!.description))
const backupModels = computed(() => props.options?.models.filter(model => model.id !== props.choice.model) ?? [])

function selectModel({ model, cloud }: ModelSelection) {
  const fallbackModel = model && model !== props.choice.fallbackModel ? props.choice.fallbackModel : undefined
  emit('update:choice', { ...props.choice, model, cloud, fallbackModel })
}

function selectSkills(keys: string[]) {
  const selected = new Map<string, SkillRef>()
  for (const key of keys) {
    const skill = skills.value.find(item => skillKey(item) === key)
    if (skill) selected.set(skill.id, { id: skill.id, version: skill.version })
  }
  emit('update:choice', { ...props.choice, skills: [...selected.values()] })
}

function useLatest() {
  selectSkills(props.choice.skills.map(skill => skillKey(latest.value.get(skill.id) ?? skill)))
}
</script>

<style scoped>
.dlc-generation-warning { margin-bottom: 12px; }
</style>
