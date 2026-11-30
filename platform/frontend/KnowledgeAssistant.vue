<template>
  <Teleport to="body">
    <button v-show="!open" ref="launcher" type="button" class="dlc-assistant-launcher"
      aria-label="打开知识助手" aria-controls="dlc-assistant" :aria-expanded="open" @click="show">
      <el-icon :size="21"><ChatDotRound /></el-icon><span>知识助手</span>
    </button>

    <section v-show="open" id="dlc-assistant" class="dlc-assistant" role="dialog" aria-modal="false"
      aria-labelledby="dlc-assistant-title" @keydown.esc.stop="hide">
      <header class="dlc-assistant-header">
        <div class="dlc-assistant-name">
          <el-icon :size="20"><ChatDotRound /></el-icon>
          <div><h2 id="dlc-assistant-title">知识助手</h2><p v-if="chat" :title="chat.title">{{ chat.title }}</p></div>
        </div>
        <div class="dlc-assistant-toolbar">
          <button type="button" :disabled="sending" @click="newChat"><el-icon><Plus /></el-icon><span>新建对话</span></button>
          <button type="button" :aria-pressed="historyOpen" @click="toggleHistory"><el-icon><Clock /></el-icon><span>历史对话</span></button>
          <button type="button" aria-label="收起知识助手" @click="hide"><el-icon><Minus /></el-icon></button>
        </div>
      </header>

      <div v-if="historyOpen" class="dlc-assistant-history">
        <p v-if="historyBusy && !history.length" role="status">正在读取历史对话…</p>
        <p v-else-if="!history.length && !historyError">暂无历史对话</p>
        <p v-if="historyError" role="alert">暂时无法读取历史。 <el-button link type="primary" @click="loadHistory()">重试</el-button></p>
        <ul>
          <li v-for="item in history" :key="item.id">
            <button type="button" class="dlc-assistant-history-title" :aria-current="item.id === chat?.id ? 'true' : undefined"
              :disabled="sending || opening" @click="openChat(item.id)">
              <strong>{{ item.title }}</strong><small>{{ timeLabel(item.updatedAt) }}</small>
            </button>
            <el-button link :disabled="sending" :aria-label="'重命名 ' + item.title" @click="rename(item)"><el-icon><EditPen /></el-icon></el-button>
            <el-button link type="danger" :disabled="sending" :aria-label="'删除 ' + item.title" @click="remove(item)"><el-icon><Delete /></el-icon></el-button>
          </li>
        </ul>
        <el-button v-if="more" text :loading="historyBusy" @click="loadHistory(true)">显示更多</el-button>
      </div>

      <div v-else class="dlc-assistant-conversation">
        <div ref="messages" class="dlc-assistant-messages" role="log" aria-label="对话消息" aria-live="polite">
          <div v-if="opening" class="dlc-assistant-empty" role="status">正在读取对话…</div>
          <div v-else-if="!turns.length && !pending" class="dlc-assistant-empty">
            <el-icon :size="28"><ChatDotRound /></el-icon>
            <h3>想了解什么？</h3>
            <p>直接询问项目记录、交付文档或企业共享资料。</p>
          </div>
          <template v-for="turn in turns" :key="turn.number">
            <p class="dlc-assistant-question">{{ turn.question }}</p>
            <article class="dlc-assistant-answer">
              <p class="dlc-assistant-text">{{ turn.answer }}</p>
              <div v-if="turn.citations.length" class="dlc-assistant-citations" aria-label="引用资料">
                <details v-for="(source, index) in turn.citations" :key="index">
                  <summary>[{{ index + 1 }}] {{ source.document }} · {{ source.version }} · {{ source.location }}</summary>
                  <small>{{ source.project }}</small>
                  <p class="dlc-assistant-text">{{ source.excerpt }}</p>
                </details>
              </div>
              <div v-if="turn.suggestions.length" class="dlc-assistant-suggestions" aria-label="继续提问">
                <button v-for="(label, index) in turn.suggestions" :key="index" type="button"
                  :disabled="sending || opening" @click="choose(turn.number, index, label)">{{ label }}</button>
              </div>
            </article>
          </template>
          <template v-if="pending">
            <p class="dlc-assistant-question">{{ pending }}</p>
            <p class="dlc-assistant-thinking" role="status">正在查找和整理资料…</p>
          </template>
        </div>
        <div v-if="failed" class="dlc-assistant-failed">
          <span role="status">这条消息还未完成。可重试，或从历史中打开最新对话。</span>
          <el-button link type="primary" :disabled="sending || opening" @click="perform(failed)">重试发送</el-button>
        </div>
        <form class="dlc-assistant-composer" @submit.prevent="submit">
          <textarea ref="composer" v-model="draft" aria-label="输入问题" placeholder="问问企业知识库…" maxlength="1500"
            rows="2" @keydown="shortcut" />
          <el-button type="primary" native-type="submit" :loading="sending" :disabled="opening || !draft.trim()">发送</el-button>
        </form>
      </div>
    </section>
  </Teleport>
</template>

<script setup lang="ts">
import { ChatDotRound, Clock, Delete, EditPen, Minus, Plus } from '@element-plus/icons-vue'
import { ElMessageBox } from 'element-plus'
import { useRoute } from 'vue-router'
import request from '@/config/axios'
import { ai, confirmCloudUsage } from './ai'
import type { Citation } from './ai'

interface Summary { id: string; title: string; lastTurn: number; updatedAt: string }
interface Turn { number: number; question: string; answer: string; suggestions: string[]; citations: Citation[] }
interface Detail { chat: Summary; turns: Turn[] }
interface Outgoing {
  requestId: string; expectedTurn: number; display: string; text?: string
  suggestion?: { turn: number; index: number }; pageProject?: number; pageWorkspace: boolean; allowCloud?: boolean
}

const base = ai + '/knowledge/chats'
const route = useRoute()
const open = ref(false)
const historyOpen = ref(false)
const history = ref<Summary[]>([])
const historyBusy = ref(false)
const historyError = ref(false)
const more = ref(false)
const chat = ref<Summary>()
const turns = ref<Turn[]>([])
const opening = ref(false)
const draft = ref('')
const sending = ref(false)
const pending = ref('')
const failed = ref<Outgoing>()
const messages = ref<HTMLElement>()
const composer = ref<HTMLTextAreaElement>()
const launcher = ref<HTMLButtonElement>()
let creationKey = ''
let mounted = true
onUnmounted(() => { mounted = false })

function timeLabel(value: string) {
  return new Date(value).toLocaleString('zh-CN', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' })
}

function focusComposer() {
  void nextTick(() => { if (open.value && !historyOpen.value) composer.value?.focus() })
}

function scrollToLatest() {
  void nextTick(() => { if (messages.value) messages.value.scrollTop = messages.value.scrollHeight })
}

function setDetail(detail: Detail) {
  chat.value = detail.chat
  turns.value = detail.turns
  scrollToLatest()
}

function show() {
  open.value = true
  if (historyOpen.value) void loadHistory()
  else if (chat.value && !sending.value) void openChat(chat.value.id, false)
  else focusComposer()
}

function hide() {
  open.value = false
  void nextTick(() => launcher.value?.focus())
}

function newChat() {
  if (sending.value || opening.value) return
  chat.value = undefined
  turns.value = []
  draft.value = ''
  failed.value = undefined
  creationKey = ''
  historyOpen.value = false
  focusComposer()
}

function toggleHistory() {
  historyOpen.value = !historyOpen.value
  if (historyOpen.value) void loadHistory()
  else { focusComposer(); scrollToLatest() }
}

async function loadHistory(append = false) {
  if (historyBusy.value) return
  historyBusy.value = true
  historyError.value = false
  try {
    const data = await request.get<{ items: Summary[]; more: boolean }>({ url: base, params: { offset: append ? history.value.length : 0 } })
    if (append) history.value = [...history.value, ...data.items.filter(item => !history.value.some(old => item.id === old.id))]
    else history.value = data.items
    more.value = data.more
  } catch { historyError.value = true }
  finally { historyBusy.value = false }
}

async function openChat(id: string, select = true) {
  if (opening.value || sending.value) return
  opening.value = true
  if (!select) turns.value = []
  try {
    const detail = await request.get<Detail>({ url: base + '/' + id })
    if (select && id !== chat.value?.id) draft.value = ''
    if (id !== chat.value?.id || (failed.value && failed.value.expectedTurn !== detail.chat.lastTurn)) failed.value = undefined
    historyOpen.value = false
    setDetail(detail)
  } catch { /* The request handler presents the error. */ }
  finally { opening.value = false; focusComposer() }
}

async function rename(item: Summary) {
  const edit = await ElMessageBox.prompt('输入对话标题', '重命名对话', {
    inputValue: item.title, confirmButtonText: '保存', cancelButtonText: '取消',
    inputValidator: (text) => (text?.trim().length > 0 && text.trim().length <= 100) || '请输入 1 至 100 字的标题'
  }).catch(() => null)
  if (!edit) return
  try {
    const updated = await request.put<Summary>({ url: base + '/' + item.id, data: { title: edit.value.trim() } })
    history.value = history.value.map(entry => entry.id === updated.id ? updated : entry)
    if (chat.value?.id === updated.id) chat.value = updated
  } catch { /* The request handler presents the error. */ }
}

async function remove(item: Summary) {
  const approved = await ElMessageBox.confirm('将删除「' + item.title + '」及其所有消息。', '删除对话', {
    type: 'warning', confirmButtonText: '删除', cancelButtonText: '取消'
  }).then(() => true, () => false)
  if (!approved) return
  try {
    await request.delete({ url: base + '/' + item.id })
    if (chat.value?.id === item.id) { newChat(); historyOpen.value = true }
    await loadHistory()
  } catch { /* The request handler presents the error. */ }
}

function projectContext() {
  const value = route.query.project
  return typeof value === 'string' && /^[1-9]\d*$/.test(value) && Number.isSafeInteger(Number(value)) ? Number(value) : undefined
}

function outgoing(display: string): Outgoing {
  return { requestId: crypto.randomUUID(), expectedTurn: chat.value?.lastTurn ?? 0, display, pageProject: projectContext(),
    pageWorkspace: /^\/dlc\/(projects|requirements|prototypes|plan)$|^\/dlc-(sales|operations)\//.test(route.path) }
}

function submit() {
  const text = draft.value.trim()
  if (!text || sending.value || opening.value) return
  const previous = failed.value
  void perform(previous?.text === text ? previous : { ...outgoing(text), text })
}

function choose(turn: number, index: number, label: string) {
  void perform({ ...outgoing(label), suggestion: { turn, index } })
}

function shortcut(event: KeyboardEvent) {
  if (event.key !== 'Enter' || event.shiftKey || event.isComposing) return
  event.preventDefault()
  submit()
}

async function perform(message: Outgoing) {
  if (sending.value || opening.value) return
  sending.value = true
  pending.value = message.display
  failed.value = undefined
  scrollToLatest()
  let payload = message
  try {
    if (!chat.value) {
      creationKey ||= crypto.randomUUID()
      chat.value = await request.post<Summary>({ url: base, data: { id: creationKey } })
    }
    if (!mounted) return
    const url = base + '/' + chat.value.id + '/turns'
    const send = (value: Outgoing) => {
      const data = { requestId: value.requestId, expectedTurn: value.expectedTurn, text: value.text, suggestion: value.suggestion,
        pageProject: value.pageProject, pageWorkspace: value.pageWorkspace, allowCloud: value.allowCloud ?? false }
      return request.post<{ cloudRequired: boolean; detail: Detail }>({ url, data, timeout: 290000 })
    }
    let result = await send(payload)
    if (!mounted) return
    if (result.cloudRequired) {
      if (!await confirmCloudUsage('本次问题、相关历史内容和匹配的资料片段')) return
      if (!mounted) return
      payload = { ...payload, allowCloud: true }
      result = await send(payload)
    }
    if (!mounted) return
    setDetail(result.detail)
    if (draft.value.trim() === message.text) draft.value = ''
    if (historyOpen.value) void loadHistory()
  } catch {
    // A retry keeps the request ID so a completed turn is never saved twice.
    failed.value = payload
  } finally {
    pending.value = ''
    sending.value = false
    focusComposer()
    scrollToLatest()
  }
}
</script>

<style scoped>
.dlc-assistant-launcher, .dlc-assistant {
  position: fixed; right: 24px; bottom: 24px; z-index: 1990;
}
.dlc-assistant-launcher {
  display: inline-flex; align-items: center; gap: 8px; height: 46px; padding: 0 16px; color: #fff;
  border: 0; border-radius: 24px; background: var(--el-color-primary-dark-2, #1266bf);
  box-shadow: 0 7px 24px #0f396540; font: inherit; font-weight: 600; cursor: pointer;
}
.dlc-assistant {
  display: flex; flex-direction: column; width: min(445px, calc(100vw - 32px)); height: min(660px, calc(100dvh - 52px));
  color: var(--el-text-color-primary); background: var(--el-bg-color); border: 1px solid var(--el-border-color);
  border-radius: 16px; box-shadow: 0 16px 55px #16365a30; overflow: hidden;
}
.dlc-assistant-header, .dlc-assistant-name, .dlc-assistant-toolbar {
  display: flex; align-items: center; gap: 8px;
}
.dlc-assistant-header {
  justify-content: space-between; padding: 13px 12px; gap: 6px; border-bottom: 1px solid var(--el-border-color-lighter);
}
.dlc-assistant-header h2 { margin: 0; font-size: 16px; white-space: nowrap; }
.dlc-assistant-name { min-width: 0; }
.dlc-assistant-name > div { min-width: 0; }
.dlc-assistant-name > .el-icon { color: var(--el-color-primary); flex: none; }
.dlc-assistant-name p {
  max-width: 160px; margin: 3px 0 0; color: var(--el-text-color-secondary); font-size: 11px;
  white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
}
.dlc-assistant-toolbar { gap: 1px; flex: none; }
.dlc-assistant-toolbar button, .dlc-assistant-suggestions button, .dlc-assistant-history-title {
  border: 0; background: none; color: inherit; cursor: pointer; font: inherit; text-align: left;
}
.dlc-assistant-toolbar button {
  display: flex; align-items: center; gap: 3px; padding: 7px 5px; border-radius: 6px; font-size: 12px;
}
.dlc-assistant-toolbar button:hover, .dlc-assistant-toolbar button[aria-pressed=true], .dlc-assistant-history li:hover {
  background: var(--el-fill-color-light);
}
.dlc-assistant button:disabled { opacity: .55; cursor: default; }
.dlc-assistant-conversation { display: flex; flex-direction: column; flex: 1; min-height: 0; }
.dlc-assistant-messages, .dlc-assistant-history { flex: 1; overflow-y: auto; overscroll-behavior: contain; padding: 14px; }
.dlc-assistant-empty {
  display: grid; min-height: 100%; align-content: center; justify-items: center; gap: 8px; text-align: center;
}
.dlc-assistant-empty h3, .dlc-assistant-empty p { margin: 0; }
.dlc-assistant-empty p, .dlc-assistant-thinking, .dlc-assistant-citations small { color: var(--el-text-color-secondary); }
.dlc-assistant-empty .el-icon { color: var(--el-color-primary); }
.dlc-assistant-question {
  margin: 0 0 11px auto; max-width: 88%; width: fit-content; border-radius: 13px 13px 3px 13px;
  background: var(--el-color-primary-light-9); padding: 9px 12px; white-space: pre-wrap; overflow-wrap: anywhere; font-size: 14px;
}
.dlc-assistant-answer { margin-bottom: 17px; padding: 10px 11px; border: 1px solid var(--el-border-color-lighter); border-radius: 3px 13px 13px 13px; }
.dlc-assistant-text { white-space: pre-wrap; overflow-wrap: anywhere; font-size: 14px; line-height: 1.65; margin: 0; }
.dlc-assistant-citations { margin-top: 10px; }
.dlc-assistant-citations details { font-size: 12px; color: var(--el-text-color-regular); padding: 4px 0; overflow-wrap: anywhere; }
.dlc-assistant-citations summary { color: var(--el-color-primary-dark-2); cursor: pointer; }
.dlc-assistant-citations details .dlc-assistant-text { margin: 5px 0; font-size: 12px; }
.dlc-assistant-suggestions { display: flex; flex-wrap: wrap; gap: 6px; margin-top: 11px; }
.dlc-assistant-suggestions button {
  border: 1px solid var(--el-color-primary-light-5); border-radius: 15px; padding: 5px 9px;
  color: var(--el-color-primary-dark-2); font-size: 12px; overflow-wrap: anywhere;
}
.dlc-assistant-suggestions button:hover { background: var(--el-color-primary-light-9); }
.dlc-assistant-thinking, .dlc-assistant-failed { font-size: 12px; }
.dlc-assistant-failed { padding: 3px 14px; color: var(--el-text-color-secondary); }
.dlc-assistant-composer {
  display: flex; align-items: flex-end; gap: 8px; padding: 12px; border-top: 1px solid var(--el-border-color-lighter);
}
.dlc-assistant-composer textarea {
  flex: 1; min-width: 0; max-height: 120px; resize: vertical; font: inherit; font-size: 14px; padding: 8px;
  color: var(--el-text-color-primary); background: var(--el-fill-color-blank); border: 1px solid var(--el-border-color); border-radius: 8px;
}
.dlc-assistant-composer textarea:focus { outline: 1px solid var(--el-color-primary); border-color: var(--el-color-primary); }
.dlc-assistant-history ul { list-style: none; margin: 0 0 8px; padding: 0; }
.dlc-assistant-history li { display: flex; align-items: center; gap: 7px; padding: 3px 7px; border-bottom: 1px solid var(--el-border-color-lighter); }
.dlc-assistant-history-title { display: grid; gap: 4px; flex: 1; min-width: 0; padding: 8px 4px; }
.dlc-assistant-history-title strong { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: 13px; }
.dlc-assistant-history-title small { color: var(--el-text-color-secondary); }
.dlc-assistant-history-title[aria-current=true] strong { color: var(--el-color-primary-dark-2); }
@media (max-width: 560px) {
  .dlc-assistant-launcher, .dlc-assistant { right: 12px; bottom: 12px; }
  .dlc-assistant { width: calc(100vw - 24px); height: min(660px, calc(100dvh - 32px)); }
  .dlc-assistant-name p { max-width: 110px; }
}
</style>
