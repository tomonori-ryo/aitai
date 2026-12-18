import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import {
  claimResponse,
  getQuestion,
  isNotFound,
  markResponseViewed,
  submitResponseAnswer,
} from '../api'
import { Celebration } from '../components/Celebration'
import { NoPleadPanel } from '../components/NoPleadPanel'
import { RunawayButton } from '../components/RunawayButton'
import { SharePanel } from '../components/SharePanel'
import { ViralCta } from '../components/ViralCta'
import type { ResponseRecord } from '../types'
import {
  DEFAULT_FIRST_PERSON,
  questionTitle,
} from '../utils/firstPerson'
import {
  getStoredResponseId,
  setStoredResponseId,
} from '../utils/history'
import {
  FINAL_NO_STAGE,
  buildNoPlead,
  pickAcceptLine,
  yesVisualScale,
  type NoPleadContent,
} from '../utils/noPlead'
import { playChime, playSad, playSuccess, vibrate } from '../utils/sound'
import { pickExhaustedLine } from '../utils/fleeTaunts'
import { buildYesTease, type YesTease } from '../utils/yesTease'
import './QuestionPage.css'

type Props = {
  demo?: boolean
}

const PROMPTS = [
  '正直に答えてください。',
  'え、待って…？',
  'お願い、考え直して…',
  'ほんとにNOでいいの…？',
  'YESの方が…ちょうどよくない？',
  'お願いします…お願いします…',
  '最後の確認だよ…',
]

/** この回数で必ず捕まる（根負け）。それまでは luckyRate（0.1%）のみ */
const FLEE_GUARANTEE_AT = 50

export function QuestionPage({ demo = false }: Props) {
  const { id: questionId } = useParams()
  const [response, setResponse] = useState<ResponseRecord | null>(null)
  const [firstPerson, setFirstPerson] = useState(DEFAULT_FIRST_PERSON)
  const [loading, setLoading] = useState(!demo)
  const [error, setError] = useState('')
  const [done, setDone] = useState(false)
  const [finalAnswer, setFinalAnswer] = useState<'yes' | 'no'>('yes')
  const [submitting, setSubmitting] = useState(false)
  const [fleeCount, setFleeCount] = useState(0)
  const [catchable, setCatchable] = useState(false)
  const [noStage, setNoStage] = useState(0)
  const [pleadOpen, setPleadOpen] = useState(false)
  const [plead, setPlead] = useState<NoPleadContent | null>(null)
  const [countdownLeft, setCountdownLeft] = useState<number | null>(null)
  const [acceptLine, setAcceptLine] = useState('')
  const [tease, setTease] = useState<YesTease | null>(null)
  const [fakeNoMsg, setFakeNoMsg] = useState('')
  const [caughtMsg, setCaughtMsg] = useState('')

  const shownAtRef = useRef<number | null>(null)
  const touchedNoRef = useRef(false)
  const countdownTimerRef = useRef<number | null>(null)

  const yesScale = useMemo(() => {
    if (noStage >= 4) return Math.max(yesVisualScale(noStage), 1.4)
    // 最初は等倍。NOのたびに強めに主張（拡大）
    if (fleeCount <= 0) return 1
    return Math.min(2.75, 1 + fleeCount * 0.32)
  }, [fleeCount, noStage])

  const [yesBump, setYesBump] = useState(0)

  useEffect(() => {
    if (fleeCount <= 0) return
    setYesBump((n) => n + 1)
  }, [fleeCount])

  const prompt =
    PROMPTS[Math.min(Math.max(noStage, fleeCount > 0 ? 1 : 0), PROMPTS.length - 1)] ??
    PROMPTS[0]
  const title = questionTitle(firstPerson)

  const clearCountdown = useCallback(() => {
    if (countdownTimerRef.current != null) {
      window.clearInterval(countdownTimerRef.current)
      countdownTimerRef.current = null
    }
    setCountdownLeft(null)
  }, [])

  useEffect(() => {
    return () => clearCountdown()
  }, [clearCountdown])

  useEffect(() => {
    if (demo) {
      shownAtRef.current = performance.now()
      setLoading(false)
      return
    }
    if (!questionId) {
      setLoading(false)
      return
    }

    let cancelled = false
    ;(async () => {
      try {
        const [question, claimed] = await Promise.all([
          getQuestion(questionId),
          claimResponse(questionId, getStoredResponseId(questionId)),
        ])
        if (cancelled) return
        setFirstPerson(question.firstPerson || DEFAULT_FIRST_PERSON)
        setStoredResponseId(questionId, claimed.id)
        setResponse(claimed)

        if (claimed.status === 'answered') {
          setDone(true)
          setFinalAnswer(claimed.answer === 'no' ? 'no' : 'yes')
          if (claimed.answer === 'yes') {
            setTease(
              buildYesTease({
                elapsedMs: claimed.responseMs ?? 5000,
                touchedNo: false,
              }),
            )
          }
        } else {
          const viewed = await markResponseViewed(questionId, claimed.id)
          if (!cancelled) {
            setResponse(viewed)
            shownAtRef.current = performance.now()
          }
        }
      } catch (err) {
        if (!cancelled) {
          setError(
            isNotFound(err)
              ? 'このリンクは期限切れか、存在しないみたい…'
              : '読み込みに失敗しました。電波のいい所でもう一度開いてね。',
          )
        }
      } finally {
        if (!cancelled) setLoading(false)
      }
    })()

    return () => {
      cancelled = true
    }
  }, [demo, questionId])

  const applyYesTease = useCallback((elapsedMs: number) => {
    setTease(
      buildYesTease({
        elapsedMs,
        touchedNo: touchedNoRef.current || fleeCount > 0 || noStage > 0,
      }),
    )
    setFakeNoMsg('')
  }, [fleeCount, noStage])

  const sendAnswer = useCallback(
    async (answer: 'yes' | 'no', presses = Math.max(fleeCount, noStage)) => {
      if (submitting) return

      const elapsed =
        shownAtRef.current != null
          ? performance.now() - shownAtRef.current
          : 5000

      clearCountdown()
      setPleadOpen(false)

      if (demo) {
        setFinalAnswer(answer)
        setDone(true)
        if (answer === 'yes') {
          applyYesTease(elapsed)
          playSuccess()
          vibrate([30, 40, 30])
        } else {
          playSad()
          vibrate([80, 40, 80])
        }
        return
      }
      if (!questionId || !response) return
      setSubmitting(true)
      try {
        const data = await submitResponseAnswer(
          questionId,
          response.id,
          answer,
          presses,
        )
        setResponse(data)
        setFinalAnswer(answer)
        setDone(true)
        if (answer === 'yes') {
          applyYesTease(elapsed)
          playSuccess()
          vibrate([30, 40, 30])
        } else {
          playSad()
          vibrate([80, 40, 80])
        }
      } catch {
        setError('送信に失敗しました。もう一度押してみてね。')
      } finally {
        setSubmitting(false)
      }
    },
    [
      demo,
      questionId,
      fleeCount,
      noStage,
      response,
      submitting,
      applyYesTease,
      clearCountdown,
    ],
  )

  const startCountdown = useCallback((seconds: number) => {
    clearCountdown()
    setCountdownLeft(seconds)
    countdownTimerRef.current = window.setInterval(() => {
      setCountdownLeft((prev) => {
        if (prev == null) return null
        if (prev <= 1) {
          if (countdownTimerRef.current != null) {
            window.clearInterval(countdownTimerRef.current)
            countdownTimerRef.current = null
          }
          return 0
        }
        return prev - 1
      })
    }, 1000)
  }, [clearCountdown])

  const openStage = useCallback(
    (stage: number) => {
      const content = buildNoPlead(stage)
      if (!content) return
      setNoStage(stage)
      setPlead(content)
      setPleadOpen(true)
      vibrate(22)
      if (content.countdownSec) {
        startCountdown(content.countdownSec)
      } else {
        clearCountdown()
      }
    },
    [clearCountdown, startCountdown],
  )

  const confirmNoFinally = useCallback(() => {
    const line = pickAcceptLine()
    setAcceptLine(line)
    setPleadOpen(false)
    clearCountdown()
    vibrate([40, 30, 40])
    window.setTimeout(() => {
      void sendAnswer('no', Math.max(noStage, FINAL_NO_STAGE))
    }, 700)
  }, [clearCountdown, noStage, sendAnswer])

  const advanceNo = useCallback(() => {
    if (submitting || acceptLine) return
    touchedNoRef.current = true

    const next = noStage + 1
    if (next >= FINAL_NO_STAGE) {
      setNoStage(FINAL_NO_STAGE)
      confirmNoFinally()
      return
    }
    openStage(next)
  }, [acceptLine, confirmNoFinally, noStage, openStage, submitting])

  const handleFleeAttempt = useCallback(() => {
    touchedNoRef.current = true
    setFleeCount((n) => {
      const next = n + 1
      vibrate(25)
      return next
    })
  }, [])

  const handleFleeContact = useCallback(() => {
    touchedNoRef.current = true
  }, [])

  /** 0.1%の稀キャッチ、または100回目の保証キャッチ → 懇願演出へ */
  const handleFleeCaught = useCallback(() => {
    touchedNoRef.current = true
    setCatchable(true)
    if (noStage <= 0) {
      openStage(1)
      return
    }
    advanceNo()
  }, [advanceNo, noStage, openStage])

  useEffect(() => {
    if (fleeCount < FLEE_GUARANTEE_AT) return
    if (catchable || pleadOpen || acceptLine || done) return
    handleFleeCaught()
  }, [
    fleeCount,
    catchable,
    pleadOpen,
    acceptLine,
    done,
    handleFleeCaught,
  ])

  // 規定回数で根負けしたときのセリフ
  useEffect(() => {
    if (fleeCount === FLEE_GUARANTEE_AT) setCaughtMsg(pickExhaustedLine())
  }, [fleeCount])

  const handleYes = () => {
    if (submitting || acceptLine) return
    playChime()
    clearCountdown()
    setPleadOpen(false)
    void sendAnswer('yes')
  }

  const handleSoft = () => {
    if (!plead || submitting) return
    if (plead.softAction === 'yes') {
      handleYes()
      return
    }
    // pause: パネルを閉じて未回答のまま戻す（段階は維持）
    clearCountdown()
    setPleadOpen(false)
  }

  if (loading) {
    return (
      <main className="page question">
        <p className="status-msg">読み込み中…</p>
      </main>
    )
  }

  if (error && !response && !demo) {
    return (
      <main className="page question">
        <p className="status-msg">{error}</p>
        <Link className="back-link" to="/">
          トップへ
        </Link>
      </main>
    )
  }

  if (done) {
    const yes = finalAnswer === 'yes'

    return (
      <main className={`page question ${yes ? '' : 'is-sad'}`}>
        <Celebration mode={yes ? 'yes' : null} />
        <div className="atmosphere" aria-hidden="true">
          <span className="blob blob-a" />
          <span className="blob blob-b" />
        </div>
        <section className="question-stage result-stage">
          <p className="brand">{title}</p>
          <p className="thanks-label">回答ありがとうございました</p>
          <h1
            className={`result-title ${yes ? '' : 'is-no'} ${
              yes && tease ? 'is-tease' : ''
            }`}
          >
            {yes ? tease?.headline || 'YES！' : 'NO…'}
          </h1>
          <p className="result-copy">
            {demo
              ? 'デモなので送信はしていません。本番はリンク作成からどうぞ。'
              : yes
                ? '気持ち、ちゃんと届いたよ。相手にも通知されます。'
                : 'わかった…気持ちは届いたよ。'}
          </p>

          {yes && tease?.showFakeNo && (
            <div className="fake-no">
              {fakeNoMsg ? (
                <p className="fake-no-reply">{fakeNoMsg}</p>
              ) : (
                <button
                  type="button"
                  className="fake-no-btn"
                  onClick={() => setFakeNoMsg(tease.fakeNoReply)}
                >
                  やっぱりNOにする？
                </button>
              )}
            </div>
          )}

          <p className="result-policy">※ 同じ端末では二重回答できません</p>

          {!demo && questionId && response && (
            <SharePanel
              answer={finalAnswer}
              questionId={questionId}
              responseId={response.id}
              firstPerson={firstPerson}
              compact
            />
          )}

          {demo ? (
            <Link className="btn-primary inline" to="/">
              本物のリンクをつくる
            </Link>
          ) : (
            <ViralCta delayMs={1800} />
          )}
        </section>
      </main>
    )
  }

  return (
    <main className="page question">
      <div className="atmosphere" aria-hidden="true">
        <span className="blob blob-a" />
        <span className="blob blob-b" />
        <span className="heart heart-1">♡</span>
        <span className="heart heart-2">♡</span>
      </div>

      <section className="question-stage">
        <p className="brand pulse">{title}</p>
        <p className={`prompt ${fleeCount > 0 || noStage > 0 ? 'is-pressing' : ''}`}>
          {caughtMsg && noStage <= 1 ? caughtMsg : prompt}
        </p>

        {acceptLine ? (
          <p className="no-accept">{acceptLine}</p>
        ) : (
          <>
            <div
              className={`answer-area ${pleadOpen ? 'is-pleading' : ''}`}
              style={{
                // YES ボタン（高さ約52px）が拡大で上に伸びる分
                ['--yes-grow' as string]: `${Math.round((yesScale - 1) * 52)}px`,
              }}
            >
              <div className="yes-slot">
                <button
                  type="button"
                  key={yesBump > 0 ? `yes-bump-${yesBump}` : 'yes'}
                  className={`yes-btn ${fleeCount > 0 ? 'is-assertive' : ''} ${
                    yesBump > 0 ? 'is-bump' : ''
                  }`}
                  style={{
                    ['--yes-scale' as string]: String(yesScale),
                    transform: `scale(${yesScale})`,
                  }}
                  onClick={handleYes}
                  disabled={submitting}
                >
                  {submitting ? '送信中…' : 'はい'}
                </button>
              </div>

              {!pleadOpen && (
                <RunawayButton
                  label="いいえ"
                  onAttempt={handleFleeAttempt}
                  onContact={handleFleeContact}
                  catchable={catchable}
                  onCaught={handleFleeCaught}
                  luckyRate={0.001}
                  fleeCount={fleeCount}
                />
              )}

              {pleadOpen && plead && (
                <NoPleadPanel
                  key={plead.stage}
                  content={plead}
                  onDodge={() => {
                    touchedNoRef.current = true
                    vibrate(18)
                  }}
                  onTrapped={() => {
                    playChime()
                    vibrate([30, 30, 30])
                  }}
                  countdownLeft={countdownLeft}
                  busy={submitting}
                  onPersistNo={advanceNo}
                  onSoft={handleSoft}
                />
              )}
            </div>

            {fleeCount > 0 && !pleadOpen && !catchable && (
              <p className="no-hint">
                NOチャレンジ {fleeCount}回目（0.1%／{FLEE_GUARANTEE_AT}回で確定）
              </p>
            )}
            {noStage > 0 && !pleadOpen && (
              <p className="no-hint">
                懇願レベル {noStage}/{FINAL_NO_STAGE - 1}
              </p>
            )}
          </>
        )}

        {error && <p className="error">{error}</p>}
      </section>
    </main>
  )
}
