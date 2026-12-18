import { useEffect, useMemo, useRef, useState } from 'react'
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom'
import {
  createQuestion,
  getQuestionDetail,
  isForbidden,
  isNotFound,
  updateQuestionLabel,
} from '../api'
import { Celebration } from '../components/Celebration'
import { SharePanel } from '../components/SharePanel'
import type { QuestionDetail } from '../types'
import { formatSpeedLabel, questionStatusLabel } from '../types'
import { questionTitle } from '../utils/firstPerson'
import { addQuestionToHistory, getOwnerKey } from '../utils/history'
import {
  copyText,
  getOwnerUrl,
  getQuestionUrl,
  lineInviteUrl,
  lineSelfNoteUrl,
  openShareTarget,
} from '../utils/share'
import { playSad, playSuccess, vibrate } from '../utils/sound'
import './WatchPage.css'

export function WatchPage() {
  const { id } = useParams()
  const navigate = useNavigate()
  const [searchParams] = useSearchParams()
  const urlKey = searchParams.get('k')
  const isNew = searchParams.get('new') === '1'
  const [ownerKey, setOwnerKey] = useState<string | null>(
    () => urlKey || (id ? getOwnerKey(id) : null),
  )
  const [question, setQuestion] = useState<QuestionDetail | null>(null)
  const [error, setError] = useState('')
  const [gone, setGone] = useState<'expired' | 'forbidden' | null>(null)
  const [copied, setCopied] = useState(false)
  const [ownerCopied, setOwnerCopied] = useState(false)
  const [labelDraft, setLabelDraft] = useState('')
  const [labelNote, setLabelNote] = useState('')
  const [labelSaving, setLabelSaving] = useState(false)
  const [askBusy, setAskBusy] = useState(false)
  const [newLink, setNewLink] = useState('')
  const [celebrated, setCelebrated] = useState(false)
  const [phase, setPhase] = useState<'idle' | 'suspense' | 'ready'>('idle')
  const labelFocusedRef = useRef(false)
  const labelDirtyRef = useRef(false)
  const labelSavingRef = useRef(false)

  const questionUrl = useMemo(() => {
    if (!id) return ''
    return getQuestionUrl(id)
  }, [id])

  const ownerUrl = useMemo(() => {
    if (!id) return ''
    return getOwnerUrl(id, ownerKey)
  }, [id, ownerKey])

  // 自分用リンク（?k=）で開いたら、この端末の履歴にも登録して URL から合言葉を消す
  useEffect(() => {
    if (!id || !urlKey) return
    setOwnerKey(urlKey)
    navigate(`/watch/${id}${isNew ? '?new=1' : ''}`, { replace: true })
  }, [id, urlKey, isNew, navigate])

  const load = async () => {
    if (!id) return
    const key = ownerKey || urlKey
    try {
      const data = await getQuestionDetail(id, key)
      setQuestion(data)
      setGone(null)
      if (key && getOwnerKey(id) !== key) {
        addQuestionToHistory({
          id: data.id,
          label: data.label,
          createdAt: data.createdAt,
          key,
        })
      }
      // 入力中・未保存・保存中はポーリングで上書きしない
      if (
        !labelFocusedRef.current &&
        !labelDirtyRef.current &&
        !labelSavingRef.current
      ) {
        setLabelDraft(data.label || '')
      }
      setError('')
    } catch (err) {
      if (isNotFound(err)) {
        setGone('expired')
        setQuestion(null)
      } else if (isForbidden(err)) {
        setGone('forbidden')
        setQuestion(null)
      } else {
        setError('通信に失敗しました。電波のいい所でもう一度開いてね。')
      }
    }
  }

  useEffect(() => {
    setCelebrated(false)
    setPhase('idle')
    setNewLink('')
    setError('')
    setGone(null)
    setOwnerKey(
      new URLSearchParams(window.location.search).get('k') ||
        (id ? getOwnerKey(id) : null),
    )
    setLabelDraft('')
    setLabelNote('')
    labelFocusedRef.current = false
    labelDirtyRef.current = false
    labelSavingRef.current = false
  }, [id])

  useEffect(() => {
    if (gone) return
    void load()
    // 画面を見ていない間は問い合わせない（DBの読み取り回数の節約）
    const timer = window.setInterval(() => {
      if (document.visibilityState === 'visible') void load()
    }, 5000)
    const onVisible = () => {
      if (document.visibilityState === 'visible') void load()
    }
    document.addEventListener('visibilitychange', onVisible)
    return () => {
      window.clearInterval(timer)
      document.removeEventListener('visibilitychange', onVisible)
    }
  }, [id, ownerKey, gone])

  useEffect(() => {
    if (!question) return
    if (question.answeredCount === 0) {
      setPhase('idle')
      return
    }
    if (celebrated) {
      setPhase('ready')
      return
    }

    setPhase('suspense')
    vibrate([20, 60, 20])
    const timer = window.setTimeout(() => {
      setCelebrated(true)
      setPhase('ready')
      if (question.yesCount >= question.noCount) {
        playSuccess()
        vibrate([40, 50, 40])
      } else {
        playSad()
        vibrate([80, 40, 80])
      }
    }, 2400)
    return () => window.clearTimeout(timer)
  }, [question?.id, question?.answeredCount, celebrated])

  const saveLabel = async () => {
    if (!id || labelSavingRef.current) return
    const next = labelDraft.trim().slice(0, 40)
    labelSavingRef.current = true
    setLabelSaving(true)
    setLabelNote('')
    try {
      const updated = await updateQuestionLabel(id, next, ownerKey)
      setQuestion(updated)
      setLabelDraft(updated.label || '')
      labelDirtyRef.current = false
      setLabelNote(updated.label ? 'ラベルを保存しました' : 'ラベルをクリアしました')
      window.setTimeout(() => setLabelNote(''), 1800)
    } catch {
      setLabelNote('保存に失敗しました。もう一度保存を押してね')
      labelDirtyRef.current = true
    } finally {
      labelSavingRef.current = false
      setLabelSaving(false)
    }
  }

  const handleCopyLink = async () => {
    const ok = await copyText(questionUrl)
    if (ok) {
      setCopied(true)
      window.setTimeout(() => setCopied(false), 1800)
    }
  }

  const handleAskAgain = async () => {
    if (!question || askBusy) return
    setAskBusy(true)
    try {
      const base = question.label?.trim() || '再質問'
      const label = base.includes('再') ? base : `${base}（もう一度）`
      const created = await createQuestion(label, question.firstPerson || '俺')
      const link = getQuestionUrl(created.id)
      setNewLink(link)
      await copyText(link)
    } catch {
      setError('新しい質問の作成に失敗しました')
    } finally {
      setAskBusy(false)
    }
  }

  const handleCopyOwner = async () => {
    const ok = await copyText(ownerUrl)
    if (ok) {
      setOwnerCopied(true)
      window.setTimeout(() => setOwnerCopied(false), 1800)
    }
  }

  if (gone) {
    return (
      <main className="page watch">
        <section className="watch-stage watch-gone">
          <p className="brand">俺に会いたい？</p>
          <h1 className="watch-title">
            {gone === 'expired' ? 'このリンクは期限切れです' : 'ここは作成者専用のページです'}
          </h1>
          <p className="watch-copy">
            {gone === 'expired'
              ? '7日間動きがなかった質問は自動で消えます。新しく作ってみる？'
              : '結果は質問を作った人だけが見られます。作った人は、作成した端末の「送信履歴」か、保存しておいた「自分用リンク」から開いてね。'}
          </p>
          <div className="watch-nav">
            <Link to="/">新しくつくる</Link>
            <Link to="/history">送信履歴</Link>
          </div>
        </section>
      </main>
    )
  }

  if (error && !question) {
    return (
      <main className="page watch">
        <p className="status-msg">{error}</p>
        <Link className="back-link" to="/history">
          送信履歴へ
        </Link>
      </main>
    )
  }

  const showResults = phase === 'ready' && (question?.answeredCount ?? 0) > 0
  const inSuspense = phase === 'suspense'
  const hasAnswers = (question?.answeredCount ?? 0) > 0
  const majority: 'yes' | 'no' | null = question
    ? question.answeredCount === 0
      ? null
      : question.yesCount >= question.noCount
        ? 'yes'
        : 'no'
    : null

  const resultsBlock = (
    <>
        {question && (
          <div className="status-chip status-answered">
            <span className="status-dot" />
            {questionStatusLabel(question)}
            {question.answeredCount > 0
              ? ` · ${question.answeredCount}件`
              : ''}
          </div>
        )}

        <div className="answer-panel" aria-live="polite">
          {inSuspense ? (
            <div className="suspense">
              <div className="suspense-dots">
                <span />
                <span />
                <span />
              </div>
              <p>集計してる…</p>
            </div>
          ) : showResults && question ? (
            <div className="aggregate">
              <div className="aggregate-summary">
                <div className="agg-pill is-yes">
                  <span>YES</span>
                  <strong>{question.yesCount}</strong>
                </div>
                <div className="agg-pill is-no">
                  <span>NO</span>
                  <strong>{question.noCount}</strong>
                </div>
              </div>
              <p className="agg-total">回答者 {question.answeredCount} 人</p>

              <ul className="response-list">
                {question.responses
                  .filter((r) => r.status === 'answered')
                  .map((r) => (
                    <li key={r.id}>
                      <div className="response-row">
                        <span className="response-who">{r.label}</span>
                        <strong
                          className={
                            r.answer === 'yes' ? 'ans-yes' : 'ans-no'
                          }
                        >
                          {r.answer === 'yes' ? 'YES' : 'NO'}
                        </strong>
                      </div>
                      <div className="response-meta">
                        {r.answeredAt && (
                          <time dateTime={r.answeredAt}>
                            {new Date(r.answeredAt).toLocaleString('ja-JP')}
                          </time>
                        )}
                        <span>{formatSpeedLabel(r.responseMs)}</span>
                      </div>
                    </li>
                  ))}
              </ul>
            </div>
          ) : (
            <div className="waiting">
              <span className="dot" />
              <span className="dot" />
              <span className="dot" />
              <p>まだ回答なし…リンクを送ってみよう</p>
            </div>
          )}
        </div>

        {showResults && majority && id && (
          <SharePanel
            answer={majority}
            questionId={id}
            firstPerson={question?.firstPerson || '俺'}
          />
        )}

    </>
  )

  return (
    <main className="page watch">
      <Celebration mode={showResults && majority === 'yes' ? 'yes' : null} />
      <div className="atmosphere" aria-hidden="true">
        <span className="blob blob-a" />
        <span className="blob blob-b" />
      </div>

      <section className="watch-stage">
        <p className="brand">
          {questionTitle(question?.firstPerson || '俺')}
        </p>
        <h1 className="watch-title">
          {showResults ? '回答が集まっています' : 'リンクを送って待とう'}
        </h1>
        <p className="watch-copy">
          同じリンクを複数人に送れます。回答は上書きされず、それぞれ別々に集計されます。
        </p>

        {hasAnswers && resultsBlock}

        <div className={`share-block ${isNew ? 'is-new' : ''}`}>
          <label htmlFor="question-url">相手に送るリンク（人数制限なし）</label>
          <div className="url-row">
            <input id="question-url" readOnly value={questionUrl} />
            <button type="button" onClick={handleCopyLink}>
              {copied ? 'コピー済み' : 'コピー'}
            </button>
          </div>
          <button
            type="button"
            className="line-send-btn"
            onClick={() =>
              openShareTarget(lineInviteUrl(questionUrl, question?.firstPerson || '俺'))
            }
          >
            LINEで送る
          </button>
        </div>

        {ownerKey && (
          <div className="owner-block">
            <p className="owner-title">自分用リンク（人に送らないでね）</p>
            <p className="owner-note">
              結果はこのリンクを知っている人だけが見られます。保存しておけば、別の端末やブラウザからでも見られます。
            </p>
            <div className="url-row">
              <input readOnly value={ownerUrl} aria-label="自分用リンク" />
              <button type="button" onClick={handleCopyOwner}>
                {ownerCopied ? 'コピー済み' : 'コピー'}
              </button>
            </div>
            <button
              type="button"
              className="owner-line-btn"
              onClick={() =>
                openShareTarget(lineSelfNoteUrl(ownerUrl, question?.firstPerson || '俺'))
              }
            >
              自分のLINEに送っておく
            </button>
          </div>
        )}

        <div className="label-edit">
          <label htmlFor="q-label">相手向けラベル（任意）</label>
          <div className="url-row">
            <input
              id="q-label"
              value={labelDraft}
              placeholder="例: Aさん宛"
              maxLength={40}
              onChange={(e) => {
                labelDirtyRef.current = true
                setLabelDraft(e.target.value)
              }}
              onFocus={() => {
                labelFocusedRef.current = true
              }}
              onBlur={() => {
                labelFocusedRef.current = false
                if (labelDirtyRef.current) void saveLabel()
              }}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault()
                  ;(e.target as HTMLInputElement).blur()
                }
              }}
            />
            <button
              type="button"
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => void saveLabel()}
              disabled={labelSaving}
            >
              {labelSaving ? '…' : '保存'}
            </button>
          </div>
          {labelNote && <p className="label-note">{labelNote}</p>}
        </div>

        {!hasAnswers && resultsBlock}

        <div className="ask-again">
          <button
            type="button"
            className="ask-again-btn"
            onClick={handleAskAgain}
            disabled={askBusy}
          >
            {askBusy ? '作成中…' : 'もう一度聞いてみる'}
          </button>
          <p className="ask-again-note">
            新しい質問リンクが作られます（今の集計はそのまま残ります）
          </p>
          {newLink && (
            <div className="new-link-box">
              <p>新しいリンクをコピーしました</p>
              <div className="url-row">
                <input readOnly value={newLink} />
                <button
                  type="button"
                  onClick={() => void copyText(newLink)}
                >
                  再コピー
                </button>
              </div>
              <Link to={`/watch/${newLink.split('/').pop()}`}>
                新しい確認ページを開く
              </Link>
            </div>
          )}
        </div>

        <div className="watch-nav">
          <Link to="/history">送信履歴</Link>
          <Link to="/">新しくつくる</Link>
        </div>
      </section>
    </main>
  )
}
