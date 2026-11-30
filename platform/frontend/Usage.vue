<template>
  <section v-loading="loading" class="dlc-stack" aria-label="模型用量报表">
    <header class="dlc-card-heading"><div><h2>模型用量</h2><p>统计生成、试跑和向量任务，按实际模型记录每次上游调用。</p></div>
      <div class="dlc-actions"><el-select v-model="days" aria-label="统计时段" style="width:120px" @change="load"><el-option :value="7" label="最近 7 天" /><el-option :value="30" label="最近 30 天" /><el-option :value="90" label="最近 90 天" /></el-select><el-button @click="load">刷新</el-button></div>
    </header>
    <el-alert v-if="report?.nearBudget" type="warning" title="当月已使用至少 80% 的预算。" show-icon :closable="false" />
    <el-alert v-if="failed" type="error" title="无法读取用量，请刷新重试。" :closable="false" />
    <div v-if="report" class="dlc-grid">
      <div class="dlc-card dlc-usage-stat"><span>业务生成次数</span><strong>{{ report.summary.runs }}</strong><small>成功 {{ report.summary.successes }} · 采纳 {{ report.summary.adopted }}</small></div>
      <div class="dlc-card dlc-usage-stat"><span>上游模型调用</span><strong>{{ calls }}</strong><small>重试和备用模型分别计量</small></div>
      <div class="dlc-card dlc-usage-stat"><span>知识库检索命中率</span><strong>{{ ratio(report.summary.hits, report.summary.searches) }}</strong><small>{{ report.summary.hits }} / {{ report.summary.searches }} 次检索</small></div>
      <div class="dlc-card dlc-usage-stat"><span>当月已知费用</span><strong>{{ money(report.monthSpend) }}</strong><small>预算 {{ report.budget == null ? '不限' : money(report.budget) }} · 结果缓存关闭</small></div>
    </div>
    <el-tabs v-if="report" v-model="tab">
      <el-tab-pane label="用量趋势" name="trend">
        <div v-if="report.trend?.length" class="dlc-usage-trend" aria-label="每日模型调用">
          <div v-for="day in report.trend" :key="day.day" class="dlc-usage-day">
            <span>{{ day.day }}</span><el-progress :percentage="day.calls * 100 / peak" :show-text="false" :stroke-width="8" />
            <span>{{ day.calls }} 次</span><span>{{ money(day.cost) }}</span>
          </div>
        </div><el-empty v-else description="所选时间内暂无调用" :image-size="70" />
      </el-tab-pane>
      <el-tab-pane label="模型对比" name="models">
        <div class="dlc-actions mb-12px"><el-select v-model="purpose" aria-label="对比任务" style="width:160px" clearable placeholder="全部任务"><el-option v-for="key in Object.keys(purposeLabels).filter(key => key !== 'all')" :key="key" :label="purposeLabels[key]" :value="key" /></el-select></div>
        <el-table :data="shownModels">
          <el-table-column prop="model" label="实际模型" min-width="160" />
          <el-table-column label="业务类型" min-width="105"><template #default="{ row }">{{ purposeLabels[row.purpose] }}</template></el-table-column>
          <el-table-column prop="calls" label="调用" width="70" />
          <el-table-column label="输入 / 输出 Token" min-width="150"><template #default="{ row }">{{ number(row.input) }} / {{ number(row.output) }}</template></el-table-column>
          <el-table-column label="供应商缓存命中" width="135"><template #default="{ row }">{{ ratio(row.cached, row.cacheInput) }}</template></el-table-column>
          <el-table-column label="成功 / 采纳" min-width="120"><template #default="{ row }">{{ ratio(row.successes, row.calls) }} / {{ ratio(row.adopted, row.successes) }}</template></el-table-column>
          <el-table-column label="P95" width="90"><template #default="{ row }">{{ row.p95 }} ms</template></el-table-column>
          <el-table-column label="已知费用" min-width="155"><template #default="{ row }">{{ money(row.cost) }} <span class="dlc-muted">{{ basis[row.basis] || '' }}{{ row.unknownCost ? ` · ${row.unknownCost} 次费用缺失` : '' }}</span></template></el-table-column>
          <el-table-column label="每份采纳成本" min-width="120"><template #default="{ row }">{{ row.cost != null && row.adopted ? money(row.cost / row.adopted) : '—' }}</template></el-table-column>
        </el-table>
      </el-tab-pane>
      <el-tab-pane label="调用明细" name="details">
        <div class="dlc-card-heading mb-12px"><span class="dlc-muted">每次生成用同一请求编号串联。最多显示最近 500 条明细。</span><el-button @click="exportCsv">导出 CSV</el-button></div>
        <el-table :data="report.details" max-height="530">
          <el-table-column label="请求 / 时间" min-width="185"><template #default="{ row }"><div>{{ row.id.slice(0, 8) }} · {{ row.projectId ? `项目 #${row.projectId}` : '后台试跑' }}</div><small class="dlc-muted">{{ new Date(row.createdAt).toLocaleString('zh-CN') }}</small></template></el-table-column>
          <el-table-column label="业务类型" width="106"><template #default="{ row }">{{ purposeLabels[row.purpose] }}</template></el-table-column>
          <el-table-column label="版本" width="102"><template #default="{ row }">路由 #{{ row.routeRevision }}<br />模板 {{ row.templateVersion ?? '—' }}</template></el-table-column>
          <el-table-column label="模型 / 结果" min-width="170"><template #default="{ row }"><div>{{ row.model || '—' }}</div><small>{{ failureLabels[row.failure] || row.failure || status[row.status] || row.status }}</small></template></el-table-column>
          <el-table-column label="输入 / 输出 / 缓存" min-width="165"><template #default="{ row }">{{ number(row.inputTokens) }} / {{ number(row.outputTokens) }} / {{ number(row.cachedTokens) }}</template></el-table-column>
          <el-table-column label="费用" min-width="110"><template #default="{ row }">{{ money(row.cost) }}<br /><small>{{ basis[row.costBasis] || '' }}</small></template></el-table-column>
        </el-table>
      </el-tab-pane>
    </el-tabs>
  </section>
</template>

<script setup lang="ts">
import request from '@/config/axios'
import { ai, purposeLabels } from './ai'
import type { UsageReport } from './ai'

const props = defineProps<{ project?: number }>()
const days = ref(30)
const tab = ref('models')
const purpose = ref('')
const report = ref<UsageReport>()
const peak = computed(() => Math.max(1, ...(report.value?.trend ?? []).map(day => day.calls)))
const failed = ref(false)
const loading = ref(false)
const calls = computed(() => (report.value?.models ?? []).reduce((sum, row) => sum + row.calls, 0))
const shownModels = computed(() => report.value?.models.filter(row => !purpose.value || row.purpose === purpose.value) ?? [])
const basis: Record<string, string> = { reported: '供应商返回', estimated: '按单价估算', internal: '内网核算' }
const failureLabels: Record<string, string> = {
  'output-truncated': '输出达到长度上限', 'empty-output': '模型返回空正文', 'invalid-json': '模型返回的 JSON 无效',
  'invalid-output': '缺少字段或不符合文件结构', 'output-filtered': '模型服务拦截输出',
  'model-context-limit': '超出模型服务上下文上限', 'gateway-timeout': '模型调用超时'
}
const status: Record<string, string> = { success: '成功', failed: '失败', running: '进行中', blocked: '因预算拦截' }
const ratio = (part?: number, total?: number) => part == null || !total ? '—' : `${(part * 100 / total).toFixed(1)}%`
const money = (value?: number) => value == null ? '未获取' : `¥${value.toLocaleString('zh-CN', { maximumFractionDigits: 6 })}`
const number = (value?: number) => value == null ? '—' : value.toLocaleString('zh-CN')

async function load() {
  loading.value = true
  failed.value = false
  try {
    report.value = await request.get<UsageReport>({ url: props.project ? `${ai}/projects/${props.project}/usage` : `${ai}/usage`, params: { days: days.value } })
  } catch { failed.value = true }
  finally { loading.value = false }
}

function exportCsv() {
  if (!report.value) return
  const field = (value: unknown) => {
    const raw = String(value ?? '')
    return '"' + (/^\s*[=+\-@]/.test(raw) ? "'" + raw : raw).replaceAll('"', '""') + '"'
  }
  const rows = [['请求编号', '项目', '业务', '时间', '模型', '输入', '输出', '缓存', '费用', '费用口径', '原因'],
    ...report.value.details.map(row => [row.id, row.projectId, purposeLabels[row.purpose], row.createdAt, row.model,
      row.inputTokens, row.outputTokens, row.cachedTokens, row.cost, row.costBasis ? basis[row.costBasis] : '', row.failure])]
  const url = URL.createObjectURL(new Blob(['\uFEFF' + rows.map(row => row.map(field).join(',')).join('\r\n')], { type: 'text/csv;charset=utf-8' }))
  const anchor = document.createElement('a'); anchor.href = url; anchor.download = 'AI-模型用量.csv'; anchor.click()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

onMounted(load)
</script>

<style scoped>
.dlc-usage-stat { display: grid; gap: 6px; }
.dlc-usage-stat strong { font-size: 20px; }
.dlc-usage-stat small { color: var(--dlc-muted); }
.dlc-usage-trend { display: grid; gap: 9px; max-height: 380px; overflow-y: auto; }
.dlc-usage-day { display: grid; align-items: center; grid-template-columns: 95px minmax(70px, 1fr) 65px minmax(75px, auto); gap: 10px; font-size: 13px; }
</style>
