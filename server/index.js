import { Resvg } from '@resvg/resvg-js'
import cors from 'cors'
import express from 'express'
import path from 'path'
import { fileURLToPath } from 'url'
import { createHash, randomBytes, randomUUID, timingSafeEqual } from 'crypto'
import fs from 'fs'
import { createStore, isValidId } from './store.js'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const dataDir = path.join(__dirname, '..', 'data')
const PORT = process.env.PORT || 3001

const store = await createStore({ dataDir })

/* ---------- 作成者キー（登録なしで「自分の質問」を守る合言葉） ---------- */

function newOwnerKey() {
  return randomBytes(18).toString('base64url')
}

function hashKey(key) {
  return createHash('sha256').update(String(key)).digest('hex')
}

function ownerKeyFrom(req) {
  const fromHeader = req.get('x-owner-key')
  if (typeof fromHeader === 'string' && fromHeader) return fromHeader
  if (typeof req.body?.key === 'string') return req.body.key
  return ''
}

/** キーが一致するか。キー導入前に作られた古い質問は誰でも可（後方互換） */
function isOwner(question, key) {
  if (!question.ownerKeyHash) return true
  if (!key) return false
  const a = Buffer.from(question.ownerKeyHash, 'hex')
  const b = Buffer.from(hashKey(key), 'hex')
  return a.length === b.length && timingSafeEqual(a, b)
}

function httpError(code) {
  const err = new Error(code)
  err.code = code
  return err
}

function sendError(res, err) {
  if (err?.code === 'not_found') return res.status(404).json({ error: 'not_found' })
  if (err?.code === 'forbidden') return res.status(403).json({ error: 'forbidden' })
  if (err?.code === 'invalid_id') return res.status(400).json({ error: 'invalid_id' })
  console.error(err)
  return res.status(500).json({ error: 'server_error' })
}

function summaryFirstPerson(question) {
  return typeof question.firstPerson === 'string' && question.firstPerson.trim()
    ? question.firstPerson.trim().slice(0, 10)
    : '俺'
}

function questionTitle(question) {
  return `${summaryFirstPerson(question)}に会いたい？`
}

function listResponses(question) {
  const responses = question.responses || {}
  return Object.values(responses).sort((a, b) => {
    const ta = new Date(a.answeredAt || a.viewedAt || a.createdAt || 0).getTime()
    const tb = new Date(b.answeredAt || b.viewedAt || b.createdAt || 0).getTime()
    return ta - tb
  })
}

function summarize(question) {
  const responses = listResponses(question)
  const answered = responses.filter((r) => r.status === 'answered')
  const yesCount = answered.filter((r) => r.answer === 'yes').length
  const noCount = answered.filter((r) => r.answer === 'no').length
  const pendingCount = responses.filter((r) => r.status !== 'answered').length
  const firstPerson =
    typeof question.firstPerson === 'string' && question.firstPerson.trim()
      ? question.firstPerson.trim().slice(0, 10)
      : '俺'

  return {
    id: question.id,
    label: question.label || '',
    firstPerson,
    createdAt: question.createdAt,
    updatedAt: question.updatedAt || question.createdAt,
    yesCount,
    noCount,
    answeredCount: answered.length,
    pendingCount,
    responseCount: responses.length,
    status: answered.length > 0 ? 'answered' : 'pending',
  }
}

function publicQuestion(question) {
  const summary = summarize(question)
  const responses = listResponses(question).map((r, index) => ({
    id: r.id,
    index: index + 1,
    label: `回答者${index + 1}`,
    status: r.status,
    answer: r.answer,
    viewedAt: r.viewedAt,
    answeredAt: r.answeredAt,
    noPressCount: r.noPressCount ?? 0,
    responseMs: r.responseMs ?? null,
  }))
  return { ...summary, responses }
}

/**  freshest な状態で質問を更新（追記のみ・他人の response を消さない） */

function getBaseUrl(req) {
  const proto = req.headers['x-forwarded-proto'] || req.protocol || 'http'
  const host = req.headers['x-forwarded-host'] || req.headers.host
  return `${proto}://${host}`
}

function buildOgSvg(payload) {
  const { title, subtitle, result, resultColor, tagline } = payload
  const bg1 = result === 'NO' ? '#ece7ea' : '#ffe3ea'
  const bg2 = result === 'NO' ? '#e0d8dc' : '#ffd9c8'
  const blob = result === 'NO' ? '#c4b4ba' : '#ff8fa3'

  return `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="630" viewBox="0 0 1200 630">
  <defs>
    <linearGradient id="bg" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0%" stop-color="${bg1}"/>
      <stop offset="100%" stop-color="${bg2}"/>
    </linearGradient>
  </defs>
  <rect width="1200" height="630" fill="url(#bg)"/>
  <circle cx="1040" cy="90" r="220" fill="${blob}" opacity="0.45"/>
  <circle cx="120" cy="560" r="200" fill="${result === 'NO' ? '#d2c8cc' : '#ffd6a5'}" opacity="0.5"/>
  <text x="600" y="140" text-anchor="middle" font-size="48" font-family="sans-serif" font-weight="700" fill="#1f1216">${title}</text>
  <text x="600" y="200" text-anchor="middle" font-size="22" font-family="sans-serif" letter-spacing="6" fill="#8a5a64">${subtitle}</text>
  <text x="600" y="390" text-anchor="middle" font-size="180" font-family="sans-serif" font-weight="700" fill="${resultColor}">${result}</text>
  <text x="600" y="500" text-anchor="middle" font-size="28" font-family="sans-serif" fill="#6b4a52">${tagline}</text>
  <text x="600" y="560" text-anchor="middle" font-size="22" font-family="sans-serif" fill="#9a6b74">あなたも気になる人に聞いてみる？</text>
</svg>`
}

function renderOgPng(payload) {
  const svg = buildOgSvg(payload)
  const resvg = new Resvg(svg, { fitTo: { mode: 'width', value: 1200 } })
  return resvg.render().asPng()
}

function escapeHtml(value) {
  return String(value)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
}

function buildShareHtml({ pageUrl, ogImage, title, description, result, resultColor, baseUrl, brandTitle }) {
  const brand = brandTitle || '俺に会いたい？'
  return `<!doctype html>
<html lang="ja">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0, viewport-fit=cover" />
  <title>${escapeHtml(title)}</title>
  <meta name="description" content="${escapeHtml(description)}" />
  <meta property="og:type" content="website" />
  <meta property="og:site_name" content="${escapeHtml(brand)}" />
  <meta property="og:title" content="${escapeHtml(title)}" />
  <meta property="og:description" content="${escapeHtml(description)}" />
  <meta property="og:url" content="${escapeHtml(pageUrl)}" />
  <meta property="og:image" content="${escapeHtml(ogImage)}" />
  <meta property="og:image:width" content="1200" />
  <meta property="og:image:height" content="630" />
  <meta name="twitter:card" content="summary_large_image" />
  <meta name="twitter:title" content="${escapeHtml(title)}" />
  <meta name="twitter:description" content="${escapeHtml(description)}" />
  <meta name="twitter:image" content="${escapeHtml(ogImage)}" />
  <style>
    body{margin:0;min-height:100vh;display:grid;place-items:center;font-family:sans-serif;
      background:linear-gradient(165deg,#ffe3ea,#fff0e8,#ffd9c8);color:#1f1216;text-align:center;padding:24px}
    h1{font-size:clamp(3rem,14vw,5rem);color:${resultColor};margin:8px 0}
    a{color:#be123c}
  </style>
</head>
<body>
  <main>
    <p>${escapeHtml(brand)}</p>
    <h1>${escapeHtml(result)}</h1>
    <p>${escapeHtml(description)}</p>
    <p><a href="${escapeHtml(baseUrl)}/?create=1">あなたも質問をつくってみる</a></p>
  </main>
</body>
</html>`
}


const app = express()
app.set('trust proxy', true)
app.use(cors())
app.use(express.json())

app.post('/api/questions', async (req, res) => {
  try {
    const id = randomUUID().replaceAll('-', '').slice(0, 10)
    const ownerKey = newOwnerKey()
    const label =
      typeof req.body?.label === 'string' ? req.body.label.trim().slice(0, 40) : ''
    const firstPersonRaw =
      typeof req.body?.firstPerson === 'string' ? req.body.firstPerson.trim().slice(0, 10) : ''
    const now = new Date().toISOString()
    const question = {
      id,
      label,
      firstPerson: firstPersonRaw || '俺',
      ownerKeyHash: hashKey(ownerKey),
      createdAt: now,
      updatedAt: now,
      responses: {},
    }
    await store.create(question)
    // ownerKey を返すのはこの1回だけ（サーバーにはハッシュしか残さない）
    res.json({ ...publicQuestion(question), ownerKey })
  } catch (err) {
    sendError(res, err)
  }
})

/** 送信履歴: [{ id, key }] を受け取り、キーが合うものだけ要約を返す */
app.post('/api/questions/batch', async (req, res) => {
  try {
    const raw = Array.isArray(req.body?.items) ? req.body.items.slice(0, 50) : []
    const items = await Promise.all(
      raw.map(async (item) => {
        const id = typeof item?.id === 'string' ? item.id : ''
        if (!isValidId(id)) return null
        const question = await store.get(id)
        if (!question || !isOwner(question, item?.key)) return null
        return summarize(question)
      }),
    )
    res.json({ items: items.filter(Boolean) })
  } catch (err) {
    sendError(res, err)
  }
})

/** 回答者向け: 質問文に必要な情報だけ（集計は返さない） */
app.get('/api/questions/:id', async (req, res) => {
  try {
    if (!isValidId(req.params.id)) throw httpError('invalid_id')
    const question = await store.get(req.params.id)
    if (!question) throw httpError('not_found')
    res.json({ id: question.id, firstPerson: summaryFirstPerson(question) })
  } catch (err) {
    sendError(res, err)
  }
})

/** 作成者向け: 集計・回答一覧（キー必須） */
app.get('/api/questions/:id/detail', async (req, res) => {
  try {
    if (!isValidId(req.params.id)) throw httpError('invalid_id')
    const question = await store.get(req.params.id)
    if (!question) throw httpError('not_found')
    if (!isOwner(question, ownerKeyFrom(req))) throw httpError('forbidden')
    res.json(publicQuestion(question))
  } catch (err) {
    sendError(res, err)
  }
})

/** 作成者向け: ラベル更新（キー必須） */
app.post('/api/questions/:id/label', async (req, res) => {
  try {
    if (!isValidId(req.params.id)) throw httpError('invalid_id')
    const key = ownerKeyFrom(req)
    const label =
      typeof req.body?.label === 'string' ? req.body.label.trim().slice(0, 40) : ''
    const question = await store.update(req.params.id, (q) => {
      if (!isOwner(q, key)) throw httpError('forbidden')
      q.label = label
      return q
    })
    res.json(publicQuestion(question))
  } catch (err) {
    sendError(res, err)
  }
})

/** 回答者用: 既存 responseId があれば返し、なければ新規発行（追記のみ） */
app.post('/api/questions/:id/responses/claim', async (req, res) => {
  try {
    if (!isValidId(req.params.id)) throw httpError('invalid_id')
    const requested =
      typeof req.body?.responseId === 'string' ? req.body.responseId.trim() : ''

    const result = await store.update(req.params.id, (question) => {
      if (requested && question.responses[requested]) {
        return question.responses[requested]
      }
      if (Object.keys(question.responses).length >= 500) throw httpError('forbidden')
      const responseId = randomUUID().replaceAll('-', '').slice(0, 12)
      const response = {
        id: responseId,
        status: 'pending',
        answer: null,
        createdAt: new Date().toISOString(),
        viewedAt: null,
        answeredAt: null,
        noPressCount: 0,
        responseMs: null,
      }
      question.responses[responseId] = response
      return response
    })
    res.json(result)
  } catch (err) {
    sendError(res, err)
  }
})

app.post('/api/questions/:id/responses/:responseId/view', async (req, res) => {
  try {
    if (!isValidId(req.params.id)) throw httpError('invalid_id')
    const result = await store.update(req.params.id, (question) => {
      const response = question.responses[req.params.responseId]
      if (!response) throw httpError('not_found')
      if (!response.viewedAt && response.status !== 'answered') {
        response.viewedAt = new Date().toISOString()
      }
      return response
    })
    res.json(result)
  } catch (err) {
    sendError(res, err)
  }
})

app.post('/api/questions/:id/responses/:responseId/answer', async (req, res) => {
  try {
    if (!isValidId(req.params.id)) throw httpError('invalid_id')
    const answer = req.body?.answer
    if (answer !== 'yes' && answer !== 'no') {
      return res.status(400).json({ error: 'invalid_answer' })
    }

    const result = await store.update(req.params.id, (question) => {
      const response = question.responses[req.params.responseId]
      if (!response) throw httpError('not_found')
      // 二重回答は上書きせず既存を返す
      if (response.status === 'answered') return response

      const now = new Date()
      const start = response.viewedAt
        ? new Date(response.viewedAt)
        : new Date(response.createdAt)

      response.status = 'answered'
      response.answer = answer
      response.answeredAt = now.toISOString()
      response.noPressCount = Math.min(100000, Math.max(0, Number(req.body?.noPressCount) || 0))
      response.responseMs = Math.max(0, now.getTime() - start.getTime())
      if (!response.viewedAt) response.viewedAt = response.answeredAt
      return response
    })
    res.json(result)
  } catch (err) {
    sendError(res, err)
  }
})

app.get('/api/share/:questionId', async (req, res) => {
  try {
    const question = await store.get(req.params.questionId)
    if (!question) return res.status(404).json({ error: 'not_found' })

    const responseId = req.query.responseId
    if (typeof responseId === 'string' && question.responses?.[responseId]) {
      const response = question.responses[responseId]
      if (response.status !== 'answered' || !response.answer) {
        return res.status(404).json({ error: 'not_found' })
      }
      return res.json({
        questionId: question.id,
        responseId: response.id,
        mode: 'single',
        answer: response.answer,
        firstPerson: summaryFirstPerson(question),
      })
    }

    const summary = summarize(question)
    if (summary.answeredCount === 0) {
      return res.status(404).json({ error: 'not_found' })
    }
    res.json({
      questionId: question.id,
      mode: 'aggregate',
      yesCount: summary.yesCount,
      noCount: summary.noCount,
      answeredCount: summary.answeredCount,
      answer: summary.yesCount >= summary.noCount ? 'yes' : 'no',
      firstPerson: summary.firstPerson,
    })
  } catch {
    res.status(400).json({ error: 'invalid_id' })
  }
})

app.get('/api/og/:questionId.png', async (req, res) => {
  try {
    const question = await store.get(req.params.questionId)
    if (!question) return res.status(404).json({ error: 'not_found' })

    const responseId = req.query.responseId
    let payload

    if (typeof responseId === 'string' && question.responses?.[responseId]) {
      const response = question.responses[responseId]
      if (response.status !== 'answered' || !response.answer) {
        return res.status(404).json({ error: 'not_found' })
      }
      const yes = response.answer === 'yes'
      payload = {
        title: questionTitle(question),
        subtitle: 'RESULT',
        result: yes ? 'YES' : 'NO',
        resultColor: yes ? '#e11d48' : '#5a3a42',
        tagline: yes ? '会いたい気持ち、届いた。' : '今回は残念…また今度？',
      }
    } else {
      const summary = summarize(question)
      if (summary.answeredCount === 0) {
        return res.status(404).json({ error: 'not_found' })
      }
      const yes = summary.yesCount >= summary.noCount
      payload = {
        title: questionTitle(question),
        subtitle: `YES ${summary.yesCount} / NO ${summary.noCount}`,
        result: yes ? 'YES' : 'NO',
        resultColor: yes ? '#e11d48' : '#5a3a42',
        tagline: `${summary.answeredCount}人が回答`,
      }
    }

    const png = renderOgPng(payload)
    res.setHeader('Content-Type', 'image/png')
    res.setHeader('Cache-Control', 'public, max-age=60')
    res.send(Buffer.from(png))
  } catch (err) {
    console.error(err)
    res.status(500).json({ error: 'og_render_failed' })
  }
})

app.get('/s/:questionId', async (req, res, next) => {
  const ua = String(req.headers['user-agent'] || '')
  const isBot =
    /bot|crawl|spider|slurp|facebookexternalhit|Twitterbot|linkedinbot|embedly|quora|pinterest|redditbot|Applebot|Discordbot|TelegramBot|WhatsApp|Line\//i.test(
      ua,
    )
  if (!isBot) return next()

  let question
  try {
    question = await store.get(req.params.questionId)
  } catch {
    return next()
  }
  if (!question) return next()

  const responseId =
    typeof req.query.r === 'string' ? req.query.r : undefined
  const baseUrl = getBaseUrl(req)
  let title
  let description
  let result
  let resultColor
  let ogImage = `${baseUrl}/api/og/${question.id}.png`

  if (responseId && question.responses?.[responseId]?.status === 'answered') {
    const answer = question.responses[responseId].answer
    const yes = answer === 'yes'
    const titleBase = questionTitle(question)
    title = yes ? `${titleBase} → YES` : `${titleBase} → NO`
    description = yes
      ? '答えは YES でした。あなたも気になる人に聞いてみる？'
      : '答えは NO でした。あなたも気になる人に聞いてみる？'
    result = yes ? 'YES' : 'NO'
    resultColor = yes ? '#e11d48' : '#5a3a42'
    ogImage += `?responseId=${encodeURIComponent(responseId)}`
  } else {
    const summary = summarize(question)
    if (summary.answeredCount === 0) return next()
    const titleBase = questionTitle(question)
    title = `${titleBase} YES ${summary.yesCount} / NO ${summary.noCount}`
    description = `${summary.answeredCount}人が回答。あなたも気になる人に聞いてみる？`
    result = summary.yesCount >= summary.noCount ? 'YES' : 'NO'
    resultColor = result === 'YES' ? '#e11d48' : '#5a3a42'
  }

  const pageUrl = responseId
    ? `${baseUrl}/s/${question.id}?r=${encodeURIComponent(responseId)}`
    : `${baseUrl}/s/${question.id}`

  res.type('html').send(
    buildShareHtml({
      pageUrl,
      ogImage,
      title,
      description,
      result,
      resultColor,
      baseUrl,
      brandTitle: questionTitle(question),
    }),
  )
})

const distPath = path.join(__dirname, '..', 'dist')
if (fs.existsSync(distPath)) {
  app.use(express.static(distPath))
  app.get('/{*path}', (_req, res) => {
    res.sendFile(path.join(distPath, 'index.html'))
  })
} else {
  app.use((req, res, next) => {
    if (req.path.startsWith('/s/')) return res.status(204).end()
    next()
  })
}

app.listen(PORT, () => {
  console.log(`Server running on http://localhost:${PORT}`)
})
