import type {
  CreatedQuestion,
  PublicQuestion,
  QuestionDetail,
  QuestionSummary,
  ResponseRecord,
  ShareInfo,
} from './types'
import { addQuestionToHistory, updateHistoryLabel } from './utils/history'

/** API エラー（status で「期限切れ」「権限なし」を見分ける） */
export class ApiError extends Error {
  status: number
  constructor(message: string, status: number) {
    super(message)
    this.status = status
  }
}

export function isNotFound(err: unknown): boolean {
  return err instanceof ApiError && err.status === 404
}

export function isForbidden(err: unknown): boolean {
  return err instanceof ApiError && err.status === 403
}

async function request<T>(
  url: string,
  init: RequestInit & { json?: unknown; ownerKey?: string } = {},
  failMessage = '通信に失敗しました',
): Promise<T> {
  const { json, ownerKey, headers, ...rest } = init
  const res = await fetch(url, {
    ...rest,
    headers: {
      ...(json !== undefined ? { 'Content-Type': 'application/json' } : {}),
      ...(ownerKey ? { 'X-Owner-Key': ownerKey } : {}),
      ...headers,
    },
    body: json !== undefined ? JSON.stringify(json) : rest.body,
  })
  if (!res.ok) throw new ApiError(failMessage, res.status)
  return res.json() as Promise<T>
}

export async function createQuestion(
  label = '',
  firstPerson = '俺',
): Promise<CreatedQuestion> {
  const question = await request<CreatedQuestion>(
    '/api/questions',
    { method: 'POST', json: { label, firstPerson } },
    '作成に失敗しました',
  )
  addQuestionToHistory({
    id: question.id,
    label: question.label,
    createdAt: question.createdAt,
    key: question.ownerKey,
  })
  return question
}

/** 回答者向け（一人称だけ） */
export function getQuestion(id: string): Promise<PublicQuestion> {
  return request<PublicQuestion>(`/api/questions/${id}`, {}, '見つかりませんでした')
}

/** 作成者向け（集計つき・キー必須） */
export function getQuestionDetail(
  id: string,
  ownerKey?: string | null,
): Promise<QuestionDetail> {
  return request<QuestionDetail>(
    `/api/questions/${id}/detail`,
    { ownerKey: ownerKey || undefined },
    '見つかりませんでした',
  )
}

export async function updateQuestionLabel(
  id: string,
  label: string,
  ownerKey?: string | null,
): Promise<QuestionDetail> {
  const question = await request<QuestionDetail>(
    `/api/questions/${id}/label`,
    { method: 'POST', json: { label }, ownerKey: ownerKey || undefined },
    'ラベルの保存に失敗しました',
  )
  updateHistoryLabel(id, question.label || '')
  return question
}

export async function getQuestionsBatch(
  items: { id: string; key?: string }[],
): Promise<QuestionSummary[]> {
  const data = await request<{ items: QuestionSummary[] }>(
    '/api/questions/batch',
    { method: 'POST', json: { items } },
    '履歴の取得に失敗しました',
  )
  return data.items
}

export function claimResponse(
  questionId: string,
  responseId?: string | null,
): Promise<ResponseRecord> {
  return request<ResponseRecord>(
    `/api/questions/${questionId}/responses/claim`,
    { method: 'POST', json: { responseId: responseId || undefined } },
    '回答枠の取得に失敗しました',
  )
}

export function markResponseViewed(
  questionId: string,
  responseId: string,
): Promise<ResponseRecord> {
  return request<ResponseRecord>(
    `/api/questions/${questionId}/responses/${responseId}/view`,
    { method: 'POST' },
    '既読に失敗しました',
  )
}

export function submitResponseAnswer(
  questionId: string,
  responseId: string,
  answer: 'yes' | 'no',
  noPressCount = 0,
): Promise<ResponseRecord> {
  return request<ResponseRecord>(
    `/api/questions/${questionId}/responses/${responseId}/answer`,
    { method: 'POST', json: { answer, noPressCount } },
    '回答の送信に失敗しました',
  )
}

export function getShareInfo(
  questionId: string,
  responseId?: string,
): Promise<ShareInfo> {
  const qs = responseId ? `?responseId=${encodeURIComponent(responseId)}` : ''
  return request<ShareInfo>(`/api/share/${questionId}${qs}`, {}, 'シェア情報が見つかりません')
}
