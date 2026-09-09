// FindChat 的会话持久化：多个对话，存到 localStorage，重启/切视图都在。
// 每个对话独立保存消息、已发现的线索、进行中的任务 id。account 切换时 clearFindChat 清空。

export interface FindChatLead {
  readonly id: string
  readonly name: string
  readonly domain?: string
  readonly email?: string
  readonly phone?: string
}

export type FindChatMessage =
  | Readonly<{ id: string; role: 'user'; text: string }>
  | Readonly<{ id: string; role: 'assistant'; text: string; tone?: 'notice' | 'analysis' }>

export interface FindChatConversation {
  readonly id: string
  readonly title: string
  readonly messages: readonly FindChatMessage[]
  readonly leads: readonly FindChatLead[]
  readonly activeTaskId?: string
  // 已完成、可供生成/重试 AI 总结的任务 id（完成后保留，新搜索时清空）。
  readonly reportTaskId?: string
  readonly updatedAt: number
}

interface Persisted {
  conversations: FindChatConversation[]
  currentId: string
}

const KEY = 'aivoya.findChat.v2'

function blank(): FindChatConversation {
  return { id: crypto.randomUUID(), title: '', messages: [], leads: [], updatedAt: Date.now() }
}

function fresh(): Persisted {
  const conversation = blank()
  return { conversations: [conversation], currentId: conversation.id }
}

let state: Persisted = (() => {
  try {
    const raw = window.localStorage?.getItem(KEY)
    const parsed = raw ? JSON.parse(raw) as Persisted : null
    if (parsed?.conversations?.length && parsed.conversations.some((c) => c.id === parsed.currentId)) return parsed
  } catch { /* 读失败就从空开始 */ }
  return fresh()
})()

function persist(): void {
  try { window.localStorage?.setItem(KEY, JSON.stringify(state)) } catch { /* 存不了就只在内存里保留本次会话 */ }
}

function deriveTitle(messages: readonly FindChatMessage[]): string {
  const firstUser = messages.find((message) => message.role === 'user')
  return firstUser ? firstUser.text.replace(/\s+/gu, ' ').trim().slice(0, 30) : ''
}

/** 所有对话，按最近更新排序。 */
export function listConversations(): FindChatConversation[] {
  return [...state.conversations].sort((a, b) => b.updatedAt - a.updatedAt)
}

export function currentConversation(): FindChatConversation {
  return state.conversations.find((c) => c.id === state.currentId) ?? state.conversations[0]!
}

export function currentConversationId(): string {
  return currentConversation().id
}

/** 把当前对话的内容写回（消息/线索/进行中任务）；标题从首条用户消息推导。 */
export function updateCurrent(patch: {
  messages: readonly FindChatMessage[]
  leads: readonly FindChatLead[]
  activeTaskId?: string
  reportTaskId?: string
}): void {
  const index = state.conversations.findIndex((c) => c.id === state.currentId)
  if (index < 0) return
  const current = state.conversations[index]!
  state.conversations[index] = {
    ...current,
    messages: patch.messages,
    leads: patch.leads,
    ...(patch.activeTaskId ? { activeTaskId: patch.activeTaskId } : {}),
    ...(patch.reportTaskId ? { reportTaskId: patch.reportTaskId } : {}),
    title: deriveTitle(patch.messages),
    updatedAt: Date.now(),
  }
  if (!patch.activeTaskId) delete (state.conversations[index] as { activeTaskId?: string }).activeTaskId
  if (!patch.reportTaskId) delete (state.conversations[index] as { reportTaskId?: string }).reportTaskId
  persist()
}

/** 开一个新对话；如果当前对话还是空的就直接复用它，避免堆一串空会话。 */
export function newConversation(): string {
  const current = currentConversation()
  if (current.messages.length === 0) return current.id
  const conversation = blank()
  state.conversations.unshift(conversation)
  state.currentId = conversation.id
  persist()
  return conversation.id
}

export function switchConversation(id: string): void {
  if (state.conversations.some((c) => c.id === id)) {
    state.currentId = id
    persist()
  }
}

export function deleteConversation(id: string): void {
  state.conversations = state.conversations.filter((c) => c.id !== id)
  if (state.conversations.length === 0) state = fresh()
  else if (!state.conversations.some((c) => c.id === state.currentId)) state.currentId = state.conversations[0]!.id
  persist()
}

export function clearFindChat(): void {
  state = fresh()
  persist()
}
