<template>
  <section class="dlc-stack dlc-office-settings">
    <header class="dlc-card-heading">
      <div><h2>Office 文件版式</h2><p>发布新的 Word、PPT 或 Excel 版式版本，供业务表单选择。</p></div>
      <div class="dlc-actions">
        <el-button @click="editLayout({ ...emptyLayout(), purpose: 'proposal', format: 'pptx' })">上传售前 PPT 模板</el-button>
        <el-button type="primary" @click="editLayout()">上传版式</el-button>
      </div>
    </header>
    <el-table :data="options.layouts">
      <el-table-column prop="name" label="名称" />
      <el-table-column label="业务模块"><template #default="{ row }">{{ businessNames[row.purpose as BusinessKind] }}</template></el-table-column>
      <el-table-column label="格式"><template #default="{ row }">{{ officeNames[row.format as OfficeFormat] }}</template></el-table-column>
      <el-table-column prop="version" label="版本" width="80" />
      <el-table-column label="操作" width="100"><template #default="{ row }"><el-button link type="primary" @click="editLayout(row)">新版本</el-button></template></el-table-column>
    </el-table>
    <header class="dlc-card-heading">
      <div><h2>报价价格目录</h2><p>维护产品和服务的不含税单价。调整价格后，已确认的报价仍保存当时的单价。</p></div>
      <el-button type="primary" @click="editPrice()">新增条目</el-button>
    </header>
    <el-table :data="options.prices">
      <el-table-column prop="code" label="货号" />
      <el-table-column prop="name" label="产品或服务" />
      <el-table-column prop="unit" label="单位" />
      <el-table-column prop="price" label="不含税单价（元）" />
      <el-table-column label="操作" width="100"><template #default="{ row }"><el-button link type="primary" @click="editPrice(row)">编辑</el-button></template></el-table-column>
    </el-table>
  </section>

  <el-dialog v-model="layoutOpen" title="Office 文件版式" width="min(560px,94vw)">
    <el-form label-position="top" @submit.prevent="saveLayout">
      <el-form-item label="版式名称" required><el-input v-model="layout.name" aria-label="版式名称" maxlength="120" /></el-form-item>
      <div class="dlc-fields">
        <el-form-item label="适用场景"><el-select v-model="layout.purpose" aria-label="适用场景" :disabled="!!layout.id" @change="changeFormat">
          <el-option v-for="(name, value) in businessNames" :key="value" :label="name" :value="value" />
        </el-select></el-form-item>
        <el-form-item label="文件格式"><el-select v-model="layout.format" aria-label="文件格式" :disabled="!!layout.id" @change="clearFile">
          <el-option v-for="format in officeFormats[layout.purpose]" :key="format" :label="officeNames[format]" :value="format" />
        </el-select></el-form-item>
      </div>
      <el-form-item label="模板文件" required :error="fileError">
        <input :key="fileKey" type="file" :accept="'.' + layout.format" aria-label="Office 模板文件" @change="file = ($event.target as HTMLInputElement).files?.[0]" />
        <p class="dlc-muted">{{ layout.format === 'docx' ? 'Word 沿用模板样式，报告正文追加至模板末尾。'
          : layout.format === 'pptx' ? 'PPT 沿用母版与主题，替换示例幻灯片。' : 'Excel 保留原工作表，新增「报价明细」表。' }}
          <template v-if="sizeLimit">单文件上限 {{ sizeLimit / 1024 / 1024 }} MB。</template></p>
      </el-form-item>
      <el-form-item v-if="layout.format === 'pptx'" label="PPT 样板页映射">
        <el-input v-model="mapping" type="textarea" :rows="5" aria-label="PPT 样板页映射" maxlength="5000" :placeholder="mappingExample" />
        <p class="dlc-muted">留空时沿用母版和主题。若要复用整页，请在 PowerPoint 选择窗格为标题和正文命名，再填写封面与摘要页的映射。</p>
      </el-form-item>
      <el-button type="primary" native-type="submit" :loading="saving" :disabled="!file || !!fileError || !layout.name.trim()">发布版式</el-button>
    </el-form>
  </el-dialog>
  <el-dialog v-model="priceOpen" title="报价目录条目" width="min(480px,94vw)">
    <el-form label-position="top" @submit.prevent="savePrice">
      <el-form-item label="货号" required><el-input v-model="price.code" aria-label="货号" maxlength="50" :disabled="existing" /></el-form-item>
      <el-form-item label="产品或服务名称" required><el-input v-model="price.name" aria-label="产品或服务名称" maxlength="120" /></el-form-item>
      <el-form-item label="单位" required><el-input v-model="price.unit" aria-label="单位" maxlength="24" /></el-form-item>
      <el-form-item label="不含税单价（元）" required><el-input-number v-model="price.price" aria-label="不含税单价" :precision="2" :min="0" /></el-form-item>
      <el-button type="primary" native-type="submit" :loading="saving" :disabled="!price.code.trim() || !price.name.trim() || !price.unit.trim()">保存价格</el-button>
    </el-form>
  </el-dialog>
</template>

<script setup lang="ts">
import { ElMessage } from 'element-plus'
import request from '@/config/axios'
import { businessNames, loadOffice, officeFormats, officeNames } from './office'
import type { BusinessKind, OfficeFormat, OfficeLayout, OfficeOptions, Price } from './office'

const options = ref<OfficeOptions>({ layouts: [], prices: [] })
const emptyLayout = (): OfficeLayout => ({ id: '', version: 0, purpose: 'quote', format: 'xlsx', name: '' })
const layout = ref(emptyLayout())
const price = ref<Price>({ code: '', name: '', unit: '', price: 0 })
const file = ref<File>()
const mapping = ref('')
const mappingExample = JSON.stringify([
  { layout: 'cover', slide: 1, title: 'dlc_title', body: 'dlc_body' },
  { layout: 'summary', slide: 2, title: 'dlc_title', body: 'dlc_body' }
], null, 2)
const fileKey = ref(0)
const existing = ref(false)
const layoutOpen = ref(false)
const priceOpen = ref(false)
const saving = ref(false)
const sizeLimit = computed(() => options.value.uploadLimits?.[layout.value.format])
const fileError = computed(() => {
  const selected = file.value
  if (!selected) return ''
  if (!selected.size || !selected.name.toLowerCase().endsWith('.' + layout.value.format)) return `请选择非空的 .${layout.value.format} 文件。`
  if (sizeLimit.value && selected.size > sizeLimit.value) return `此版式文件最大支持 ${sizeLimit.value / 1024 / 1024} MB。`
  return ''
})

async function load() { options.value = await loadOffice() }
function clearFile() { file.value = undefined; mapping.value = ''; fileKey.value++ }
function changeFormat() { layout.value.format = officeFormats[layout.value.purpose][0]; clearFile() }
function editLayout(row?: OfficeLayout) { layout.value = row ? { ...row } : emptyLayout(); clearFile(); layoutOpen.value = true }
function editPrice(row?: Price) {
  existing.value = !!row
  price.value = row ? { ...row } : { code: '', name: '', unit: '', price: 0 }
  priceOpen.value = true
}
async function saveLayout() {
  if (!file.value || fileError.value || saving.value) return
  const data = new FormData()
  const { id, purpose, format, name } = layout.value
  for (const [key, value] of Object.entries({ id, purpose, format, name })) if (value) data.append(key, value)
  data.append('file', file.value)
  if (format === 'pptx' && mapping.value.trim()) data.append('mapping', mapping.value.trim())
  saving.value = true
  try {
    await request.post({ url: '/dlc/office/layouts', headersType: 'multipart/form-data', data, timeout: 240000 })
    layoutOpen.value = false
    await load()
    ElMessage.success('版式已发布')
  } catch { /* The request handler presents the error. */ }
  finally { saving.value = false }
}
async function savePrice() {
  saving.value = true
  try {
    await request.post({ url: '/dlc/office/prices', data: price.value })
    priceOpen.value = false
    await load()
    ElMessage.success('价格已保存')
  } catch { /* The request handler presents the error. */ }
  finally { saving.value = false }
}
onMounted(() => { void load().catch(() => undefined) })
</script>

<style scoped>
.dlc-office-settings { margin-top: 24px; }
</style>
