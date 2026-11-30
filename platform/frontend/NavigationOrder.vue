<template>
  <section class="dlc-stack" :aria-label="title">
    <div class="dlc-card-heading"><h3>{{ title }}</h3><p>{{ description }}</p></div>
    <ol class="dlc-nav-order">
      <li v-for="(key, index) in modelValue" :key="key" class="dlc-nav-order-item"
        :class="{ 'is-dragged': dragged === index }" draggable="true" @dragstart="start($event, index)"
        @dragend="dragged = null" @dragover="over" @drop="drop($event, index)">
        <div class="dlc-actions"><el-icon class="dlc-nav-grip" aria-hidden="true"><Rank /></el-icon><span>{{ labels[key] }}</span></div>
        <div class="dlc-actions">
          <el-button text :disabled="index === 0" :aria-label="`上移${labels[key]}`" @click="move(index, index - 1)">上移</el-button>
          <el-button text :disabled="index === modelValue.length - 1" :aria-label="`下移${labels[key]}`" @click="move(index, index + 1)">下移</el-button>
        </div>
      </li>
    </ol>
  </section>
</template>

<script setup lang="ts">
import { Rank } from '@element-plus/icons-vue'

const props = defineProps<{ title: string; description: string; labels: Record<string, string>; modelValue: string[] }>()
const emit = defineEmits<{ 'update:modelValue': [value: string[]] }>()
const dragged = ref<number | null>(null)

function move(from: number, to: number) {
  if (from === to) return
  const updated = [...props.modelValue]
  const [item] = updated.splice(from, 1)
  updated.splice(to, 0, item)
  emit('update:modelValue', updated)
}

function start(event: DragEvent, index: number) {
  dragged.value = index
  if (event.dataTransfer) {
    event.dataTransfer.effectAllowed = 'move'
    event.dataTransfer.setData('text/plain', props.labels[props.modelValue[index]])
  }
}

function over(event: DragEvent) {
  if (dragged.value !== null) event.preventDefault()
}

function drop(event: DragEvent, index: number) {
  if (dragged.value === null) return
  event.preventDefault()
  move(dragged.value, index)
  dragged.value = null
}
</script>

<style scoped>
.dlc-nav-order { list-style: none; margin: 0; padding: 0; border: 1px solid var(--dlc-border); border-radius: 8px; }
.dlc-nav-order-item { display: flex; align-items: center; justify-content: space-between; gap: 8px; padding: 3px 10px; cursor: grab; }
.dlc-nav-order-item + .dlc-nav-order-item { border-top: 1px solid var(--dlc-border); }
.dlc-nav-order-item:hover, .dlc-nav-order-item.is-dragged { background: var(--el-fill-color-light); }
.dlc-nav-grip { color: var(--dlc-muted); }
</style>
