import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import './ViralCta.css'

type Props = {
  /** 表示開始までの遅延 ms */
  delayMs?: number
}

export function ViralCta({ delayMs = 1600 }: Props) {
  const navigate = useNavigate()
  const [visible, setVisible] = useState(false)

  useEffect(() => {
    const timer = window.setTimeout(() => setVisible(true), delayMs)
    return () => window.clearTimeout(timer)
  }, [delayMs])

  // 一人称などを選べるように、いきなり作らず作成フォームへ
  const handleCreate = () => {
    navigate('/')
  }

  return (
    <aside
      className={`viral-cta ${visible ? 'is-visible' : ''}`}
      aria-hidden={!visible}
    >
      <p className="viral-cta-heading">あなたも気になる人に聞いてみる？</p>
      <button
        type="button"
        className="viral-cta-btn"
        onClick={handleCreate}
        disabled={!visible}
      >
        質問をつくってみる
      </button>
    </aside>
  )
}
