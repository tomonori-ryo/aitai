import { useEffect, useRef, useState } from 'react'
import './NoPleadPanel.css'
import {
  pickDodgeQuip,
  pickTrapLine,
  type NoPleadContent,
} from '../utils/noPlead'

type Props = {
  content: NoPleadContent
  countdownLeft: number | null
  busy?: boolean
  onPersistNo: () => void
  onSoft: () => void
  /** NOがパネル内で逃げたとき */
  onDodge?: () => void
  /** 入れ替えの罠に引っかかったとき */
  onTrapped?: () => void
}

/** 罠が発動する（色と場所がこっそり入れ替わる）までの時間 */
const TRAP_ARM_MS = 900

function rand(min: number, max: number) {
  return min + Math.random() * (max - min)
}

export function NoPleadPanel({
  content,
  countdownLeft,
  busy = false,
  onPersistNo,
  onSoft,
  onDodge,
  onTrapped,
}: Props) {
  const counting =
    content.countdownSec != null &&
    countdownLeft != null &&
    countdownLeft > 0
  const noDisabled = busy || counting

  /* ---- NOがパネル内で逃げる ---- */
  const dodgesLeftRef = useRef(content.dodges ?? 0)
  const lastDodgeAt = useRef(0)
  const [offset, setOffset] = useState({ x: 0, y: 0 })
  const [quip, setQuip] = useState('')

  /* ---- 色と場所の入れ替えの罠 ---- */
  const [trapArmed, setTrapArmed] = useState(false)
  const [trapped, setTrapped] = useState(false)

  useEffect(() => {
    if (!content.trap) return
    const timer = window.setTimeout(() => setTrapArmed(true), TRAP_ARM_MS)
    return () => window.clearTimeout(timer)
  }, [content.trap])

  const trapActive = Boolean(content.trap) && trapArmed && !trapped

  /** 逃げられたら true */
  const tryDodge = () => {
    if (noDisabled || dodgesLeftRef.current <= 0) return false
    dodgesLeftRef.current -= 1
    lastDodgeAt.current = performance.now()
    setOffset((prev) => {
      // 前の位置から十分離れた場所へ
      for (let i = 0; i < 8; i++) {
        const next = { x: rand(-70, 70), y: rand(-40, 24) }
        if (Math.hypot(next.x - prev.x, next.y - prev.y) > 60) return next
      }
      return { x: -prev.x || 80, y: -prev.y }
    })
    setQuip(
      dodgesLeftRef.current === 0 ? 'もう…逃げる体力ない…' : pickDodgeQuip(),
    )
    onDodge?.()
    return true
  }

  const handleNoPointerEnter = (e: React.PointerEvent) => {
    if (e.pointerType === 'touch') return
    tryDodge()
  }

  const handleNoPointerDown = (e: React.PointerEvent) => {
    if (tryDodge()) e.preventDefault()
  }

  const handleNoClick = () => {
    // 逃げた直後に発火した click は無視
    if (performance.now() - lastDodgeAt.current < 400) return
    if (tryDodge()) return
    onPersistNo()
  }

  const handleTrap = () => {
    setTrapped(true)
    setQuip(pickTrapLine())
    onTrapped?.()
  }

  const noStyle: React.CSSProperties = {}
  const transforms: string[] = []
  if (offset.x || offset.y) transforms.push(`translate(${offset.x}px, ${offset.y}px)`)
  if (content.shrinkNo && !trapActive) {
    transforms.push(`scale(${Math.max(0.7, 1 - (content.stage - 3) * 0.08)})`)
  }
  if (transforms.length) noStyle.transform = transforms.join(' ')

  return (
    <div
      className={`no-plead ${content.dogeza ? 'is-dogeza' : ''} ${
        counting ? 'is-counting' : ''
      }`}
      role="dialog"
      aria-live="polite"
      aria-label="NOの確認"
    >
      <p key={content.line} className="no-plead-line">
        {content.line}
      </p>

      {counting && (
        <p className="no-plead-count" aria-live="assertive">
          {countdownLeft}
        </p>
      )}

      {content.dogeza && (
        <p className="no-plead-dogeza" aria-hidden="true">
          🙇 お願いします… お願いします…
        </p>
      )}

      {trapActive ? (
        // 罠: いつもの位置・色（下・濃い色）に「やっぱりやめる」を置き、本物のNOは上で白くなる
        <div className="no-plead-actions">
          <button
            type="button"
            className="no-plead-soft is-real-no"
            onClick={onPersistNo}
            disabled={noDisabled}
          >
            {content.noLabel}
          </button>
          <button
            type="button"
            className="no-plead-no is-decoy"
            onClick={handleTrap}
            disabled={busy}
          >
            やっぱりやめる
          </button>
        </div>
      ) : (
        <div className="no-plead-actions">
          <button
            type="button"
            className="no-plead-soft"
            onClick={onSoft}
            disabled={busy}
          >
            {content.softLabel}
          </button>
          <button
            type="button"
            className={`no-plead-no ${offset.x || offset.y ? 'is-dodging' : ''}`}
            onPointerEnter={handleNoPointerEnter}
            onPointerDown={handleNoPointerDown}
            onClick={handleNoClick}
            disabled={noDisabled}
            style={noStyle}
          >
            {counting ? `あと${countdownLeft}秒…` : content.noLabel}
          </button>
        </div>
      )}

      {quip && (
        <p key={quip} className={`no-plead-quip ${trapped ? 'is-trapped' : ''}`}>
          {quip}
        </p>
      )}
    </div>
  )
}
