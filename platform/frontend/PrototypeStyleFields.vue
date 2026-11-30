<template>
  <div class="dlc-fields">
    <el-form-item :label="`${label}样式模板`">
      <el-select :model-value="style.preset" :aria-label="`${label}样式模板`" class="dlc-form-wide"
        @change="preset => emit('update:style', { ...style, preset })">
        <el-option v-for="(name, key) in prototypePresets[style.platform]" :key="key" :label="name" :value="key" />
      </el-select>
    </el-form-item>
    <el-form-item :label="`${label}配色`">
      <el-select :model-value="style.palette" :aria-label="`${label}配色`" class="dlc-form-wide"
        @change="setPalette">
        <el-option v-for="(name, key) in prototypePalettes" :key="key" :label="name" :value="key"
          :disabled="key === 'reference' && !hasReferences">
          <span v-if="paletteColors[key]" class="dlc-palette-swatch" :style="{ backgroundColor: paletteColors[key].primary }"></span>{{ name }}
        </el-option>
      </el-select>
    </el-form-item>
  </div>
  <div v-if="style.palette === 'custom'" class="dlc-custom-colors">
    <label v-for="(name, key) in colorLabels" :key="key">
      {{ name }} <input type="color" :aria-label="label + name" :value="preview[key]"
        @input="setColor(key, ($event.target as HTMLInputElement).value)" />
    </label>
  </div>
  <div v-if="style.palette !== 'reference' || style.colors" class="dlc-palette-preview" :style="{ backgroundColor: preview.background }" aria-label="配色预览">
    <span v-for="(name, key) in colorLabels" :key="key">
      <i class="dlc-palette-swatch" :style="{ backgroundColor: preview[key] }" />{{ name }} {{ preview[key] }}
    </span>
  </div>
</template>

<script setup lang="ts">
import { paletteColors, prototypePalettes, prototypePresets } from './prototypeStyle'
import type { PrototypeStyle, PrototypeColors } from './prototypeStyle'
const props = defineProps<{ style: PrototypeStyle; label: string; hasReferences?: boolean }>()
const emit = defineEmits<{ 'update:style': [style: PrototypeStyle] }>()
const colorLabels = { primary: '主色', secondary: '辅助色', background: '背景色' } as const
const preview = computed(() => props.style.colors ?? paletteColors[props.style.palette] ?? paletteColors.blue)
function setPalette(palette: string) {
  emit('update:style', { ...props.style, palette, colors: palette === 'custom' ? { ...preview.value } : undefined })
}
function setColor(key: keyof PrototypeColors, value: string) {
  emit('update:style', { ...props.style, colors: { ...preview.value, [key]: value } })
}
</script>

<style scoped>
.dlc-palette-swatch { display: inline-block; width: 12px; height: 12px; margin-right: 8px; border-radius: 50%; vertical-align: -1px; }
.dlc-custom-colors, .dlc-palette-preview { display: flex; flex-wrap: wrap; gap: 8px; margin-bottom: 16px; }
.dlc-custom-colors label, .dlc-palette-preview span { display: inline-flex; align-items: center; }
.dlc-custom-colors input { margin-left: 6px; }
.dlc-palette-preview { border: 1px solid var(--dlc-border); border-radius: 8px; padding: 8px; }
.dlc-palette-preview span { background: var(--el-bg-color); border-radius: 5px; padding: 3px 7px; font-size: 12px; }
</style>
