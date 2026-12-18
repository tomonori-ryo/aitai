/**
 * 質問データの保存先。
 * - Firebase の認証情報があれば Firestore（本番）
 * - なければ data/questions/*.json（ローカル開発用）
 *
 * どちらも「1質問 = 1ドキュメント」。回答は question.responses[responseId] に追記する。
 * 更新はトランザクション（Firestore）／直列キュー（ファイル）で行い、同時回答でも上書きしない。
 */
import fs from 'fs'
import path from 'path'

/** 最後に動きがあってからこの期間で期限切れ */
export const TTL_DAYS = 7
export const TTL_MS = TTL_DAYS * 24 * 60 * 60 * 1000

const COLLECTION = 'questions'

export function isValidId(id) {
  return typeof id === 'string' && /^[a-zA-Z0-9_-]{1,64}$/.test(id)
}

function notFound() {
  const err = new Error('not_found')
  err.code = 'not_found'
  return err
}

function isExpired(question) {
  const anchor = new Date(question.updatedAt || question.createdAt || 0).getTime()
  return Date.now() - anchor > TTL_MS
}

/** 保存直前に updatedAt / expireAt を更新 */
function stamp(question) {
  const now = Date.now()
  question.updatedAt = new Date(now).toISOString()
  question.expireAt = new Date(now + TTL_MS)
  return question
}

/* ------------------------------------------------------------------ */
/* Firestore                                                           */
/* ------------------------------------------------------------------ */

function readServiceAccount() {
  const raw = process.env.FIREBASE_SERVICE_ACCOUNT
  if (!raw) return null
  const text = raw.trim().startsWith('{')
    ? raw
    : Buffer.from(raw, 'base64').toString('utf-8')
  return JSON.parse(text)
}

async function createFirestoreStore() {
  const { initializeApp, cert, applicationDefault } = await import('firebase-admin/app')
  const { getFirestore, Timestamp } = await import('firebase-admin/firestore')

  const serviceAccount = readServiceAccount()
  const projectId =
    process.env.FIREBASE_PROJECT_ID || serviceAccount?.project_id || undefined

  if (serviceAccount) {
    initializeApp({ credential: cert(serviceAccount), projectId })
  } else if (process.env.FIRESTORE_EMULATOR_HOST) {
    initializeApp({ projectId: projectId || 'demo-aitai' })
  } else {
    initializeApp({ credential: applicationDefault(), projectId })
  }

  const db = getFirestore()
  db.settings({ ignoreUndefinedProperties: true })
  const col = db.collection(COLLECTION)

  const toPlain = (data) => {
    if (!data) return null
    const q = { ...data }
    if (q.expireAt instanceof Timestamp) q.expireAt = q.expireAt.toDate()
    if (!q.responses) q.responses = {}
    return q
  }

  return {
    kind: 'firestore',
    async get(id) {
      if (!isValidId(id)) return null
      const snap = await col.doc(id).get()
      const q = toPlain(snap.data())
      if (!q || isExpired(q)) return null
      return q
    },
    async create(question) {
      await col.doc(question.id).create(stamp(question))
      return question
    },
    async update(id, mutator) {
      if (!isValidId(id)) throw notFound()
      const ref = col.doc(id)
      return db.runTransaction(async (tx) => {
        const snap = await tx.get(ref)
        const q = toPlain(snap.data())
        if (!q || isExpired(q)) throw notFound()
        const result = mutator(q)
        tx.set(ref, stamp(q))
        return result === undefined ? q : result
      })
    },
  }
}

/* ------------------------------------------------------------------ */
/* ファイル（ローカル開発用）                                           */
/* ------------------------------------------------------------------ */

function createFileStore(dataDir) {
  const dir = path.join(dataDir, 'questions')
  fs.mkdirSync(dir, { recursive: true })
  const queues = new Map()

  const file = (id) => path.join(dir, `${id}.json`)

  const read = (id) => {
    if (!isValidId(id)) return null
    try {
      const q = JSON.parse(fs.readFileSync(file(id), 'utf-8'))
      if (!q.responses) q.responses = {}
      return q
    } catch {
      return null
    }
  }

  const write = (q) => {
    const tmp = `${file(q.id)}.tmp`
    fs.writeFileSync(tmp, JSON.stringify(q, null, 2), 'utf-8')
    fs.renameSync(tmp, file(q.id))
  }

  const enqueue = (id, task) => {
    const prev = queues.get(id) || Promise.resolve()
    const next = prev
      .catch(() => undefined)
      .then(task)
      .finally(() => {
        if (queues.get(id) === next) queues.delete(id)
      })
    queues.set(id, next)
    return next
  }

  return {
    kind: 'file',
    async get(id) {
      const q = read(id)
      if (!q || isExpired(q)) return null
      return q
    },
    async create(question) {
      write(stamp(question))
      return question
    },
    update(id, mutator) {
      return enqueue(id, async () => {
        const q = read(id)
        if (!q || isExpired(q)) throw notFound()
        const result = mutator(q)
        write(stamp(q))
        return result === undefined ? q : result
      })
    },
  }
}

export async function createStore({ dataDir }) {
  const useFirestore =
    Boolean(process.env.FIREBASE_SERVICE_ACCOUNT) ||
    Boolean(process.env.FIRESTORE_EMULATOR_HOST) ||
    Boolean(process.env.GOOGLE_APPLICATION_CREDENTIALS)

  if (useFirestore) {
    const store = await createFirestoreStore()
    console.log('[store] Firestore を使用します')
    return store
  }

  if (process.env.NODE_ENV === 'production') {
    console.warn(
      '[store] FIREBASE_SERVICE_ACCOUNT が未設定です。ファイル保存で起動しますが、再起動でデータが消えます。',
    )
  } else {
    console.log('[store] ローカルのファイル保存（data/questions）を使用します')
  }
  return createFileStore(dataDir)
}
