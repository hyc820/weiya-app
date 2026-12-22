import { useEffect, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { useAuth } from '../context/AuthContext'
import { db } from '../lib/supabase'

const DEMO_DURATION = 30
const NOTE_STYLES = {
  1: { bg: 'linear-gradient(135deg,#7ED957,#3FA34D)', color: '#0B3D1C' },
  5: { bg: 'linear-gradient(135deg,#C9A6FF,#8E5CF7)', color: '#2B1259' },
  10: { bg: 'linear-gradient(135deg,#8FD3FF,#3B82F6)', color: '#0B2A5B' },
  20: { bg: 'linear-gradient(135deg,#FFD79A,#D97706)', color: '#4A2503' },
  50: { bg: 'linear-gradient(135deg,#9BE7C4,#0E9F6E)', color: '#063D2A' },
  100: { bg: 'linear-gradient(135deg,#FFF3B0,#FFB703)', color: '#5A3200' }
}

function formatMoney(n) {
  return n.toLocaleString('zh-CN')
}

export default function MoneyGame({ live = false }) {
  const { employee } = useAuth()
  const [phase, setPhase] = useState(live ? 'loading' : 'idle')
  const [countdown, setCountdown] = useState(3)
  const [score, setScore] = useState(0)
  const [combo, setCombo] = useState(0)
  const [maxCombo, setMaxCombo] = useState(0)
  const [duration, setDuration] = useState(DEMO_DURATION)
  const [remaining, setRemaining] = useState(DEMO_DURATION)
  const [bills, setBills] = useState([])
  const [floats, setFloats] = useState([])
  const [milestone, setMilestone] = useState(null)
  const [muted, setMuted] = useState(() => localStorage.getItem('mg_muted') === '1')
  const [best, setBest] = useState(() => Number(localStorage.getItem('mg_best') || 0))

  // ===== 正式对局状态 =====
  const [session, setSession] = useState(null)
  const [myResult, setMyResult] = useState(null)
  const [submitting, setSubmitting] = useState(false)
  const [submitError, setSubmitError] = useState('')
  const [lobbyCount, setLobbyCount] = useState(0)

  const idRef = useRef(1)
  const startAtRef = useRef(0)
  const scoreRef = useRef(0)
  const comboRef = useRef(0)
  const maxComboRef = useRef(0)
  const tapsRef = useRef(0)
  const lastTapRef = useRef(0)
  const audioRef = useRef(null)
  const spawnTimerRef = useRef(null)
  const milestoneTimerRef = useRef(null)
  const phaseRef = useRef(phase)
  const sessionRef = useRef(null)
  const deadlineRef = useRef(0) // 本机时间戳：本局结束时刻
  const playStartRef = useRef(0) // 本机时间戳：统一开赛时刻
  const submittedRef = useRef(false)
  const playedRef = useRef(false)

  useEffect(() => {
    phaseRef.current = phase
  }, [phase])

  // ===== 音效 =====
  const ensureAudio = () => {
    try {
      if (!audioRef.current) {
        const Ctx = window.AudioContext || window.webkitAudioContext
        if (!Ctx) return null
        audioRef.current = new Ctx()
      }
      if (audioRef.current.state === 'suspended') audioRef.current.resume()
      return audioRef.current
    } catch {
      return null
    }
  }

  const tone = (freq, duration = 0.07, type = 'sine', volume = 0.06, delay = 0, glideTo = 0) => {
    if (muted) return
    const ctx = ensureAudio()
    if (!ctx) return
    try {
      const t0 = ctx.currentTime + delay
      const osc = ctx.createOscillator()
      const gain = ctx.createGain()
      osc.type = type
      osc.frequency.setValueAtTime(freq, t0)
      if (glideTo > 0) {
        osc.frequency.exponentialRampToValueAtTime(glideTo, t0 + duration)
      }
      gain.gain.setValueAtTime(0.0001, t0)
      gain.gain.exponentialRampToValueAtTime(volume, t0 + 0.012)
      gain.gain.exponentialRampToValueAtTime(0.0001, t0 + duration)
      osc.connect(gain)
      gain.connect(ctx.destination)
      osc.start(t0)
      osc.stop(t0 + duration + 0.03)
    } catch {
      // 忽略音频异常
    }
  }

  const noiseBurst = (duration = 0.25, volume = 0.04, delay = 0, cutoff = 3200) => {
    if (muted) return
    const ctx = ensureAudio()
    if (!ctx) return
    try {
      const length = Math.floor(ctx.sampleRate * duration)
      const buffer = ctx.createBuffer(1, length, ctx.sampleRate)
      const data = buffer.getChannelData(0)
      for (let i = 0; i < length; i++) {
        data[i] = (Math.random() * 2 - 1) * (1 - i / length)
      }
      const source = ctx.createBufferSource()
      source.buffer = buffer
      const filter = ctx.createBiquadFilter()
      filter.type = 'highpass'
      filter.frequency.value = cutoff
      const gain = ctx.createGain()
      const t0 = ctx.currentTime + delay
      gain.gain.setValueAtTime(volume, t0)
      gain.gain.exponentialRampToValueAtTime(0.0001, t0 + duration)
      source.connect(filter)
      filter.connect(gain)
      gain.connect(ctx.destination)
      source.start(t0)
    } catch {
      // 忽略噪声异常
    }
  }

  const boing = (delay = 0) => {
    if (muted) return
    const ctx = ensureAudio()
    if (!ctx) return
    try {
      const t0 = ctx.currentTime + delay
      const osc = ctx.createOscillator()
      const gain = ctx.createGain()
      const lfo = ctx.createOscillator()
      const lfoGain = ctx.createGain()
      osc.type = 'sine'
      osc.frequency.setValueAtTime(620, t0)
      osc.frequency.exponentialRampToValueAtTime(300, t0 + 0.28)
      lfo.type = 'sine'
      lfo.frequency.setValueAtTime(22, t0)
      lfoGain.gain.setValueAtTime(160, t0)
      lfo.connect(lfoGain)
      lfoGain.connect(osc.frequency)
      gain.gain.setValueAtTime(0.0001, t0)
      gain.gain.exponentialRampToValueAtTime(0.06, t0 + 0.015)
      gain.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.32)
      osc.connect(gain)
      gain.connect(ctx.destination)
      osc.start(t0)
      lfo.start(t0)
      osc.stop(t0 + 0.35)
      lfo.stop(t0 + 0.35)
    } catch {
      // 忽略音效异常
    }
  }

  const crowdCheer = (delay = 0) => {
    if (muted) return
    const ctx = ensureAudio()
    if (!ctx) return
    try {
      const duration = 1.6
      const length = Math.floor(ctx.sampleRate * duration)
      const buffer = ctx.createBuffer(1, length, ctx.sampleRate)
      const data = buffer.getChannelData(0)
      for (let i = 0; i < length; i++) {
        const t = i / length
        const env = Math.min(1, t / 0.12) * Math.pow(1 - t, 1.4)
        data[i] = (Math.random() * 2 - 1) * env
      }
      const src = ctx.createBufferSource()
      src.buffer = buffer
      const filter = ctx.createBiquadFilter()
      filter.type = 'bandpass'
      filter.frequency.value = 1100
      filter.Q.value = 0.7
      const gain = ctx.createGain()
      gain.gain.value = 0.14
      const t0 = ctx.currentTime + delay
      const lfo = ctx.createOscillator()
      lfo.frequency.value = 4.2
      const lfoGain = ctx.createGain()
      lfoGain.gain.value = 0.05
      lfo.connect(lfoGain)
      lfoGain.connect(gain.gain)
      src.connect(filter)
      filter.connect(gain)
      gain.connect(ctx.destination)
      src.start(t0)
      lfo.start(t0)
      src.stop(t0 + duration)
      lfo.stop(t0 + duration)
      for (let i = 0; i < 5; i++) {
        const start = 0.15 + Math.random() * 0.7
        const base = 520 + Math.random() * 420
        tone(base, 0.35, 'sine', 0.022, delay + start, base * 1.45)
      }
    } catch {
      // 忽略欢呼音效异常
    }
  }

  const playPerfectStinger = () => {
    boing()
    tone(880, 0.07, 'sine', 0.05, 0.02, 1760)
    noiseBurst(0.2, 0.03, 0.02, 3600)
    ;[1046, 1319, 1568].forEach((f, i) => tone(f, 0.18, 'triangle', 0.08, 0.5 + i * 0.07))
    tone(2093, 0.16, 'sine', 0.06, 0.72)
    tone(2637, 0.13, 'sine', 0.04, 0.8)
    for (let i = 0; i < 6; i++) {
      tone(1900 + Math.random() * 1700, 0.09, 'sine', 0.022, 0.65 + i * 0.045)
    }
  }

  const playUnbelievableStinger = () => {
    tone(150, 0.3, 'sine', 0.15, 0, 52)
    noiseBurst(0.5, 0.055, 0, 2600)
    ;[523, 587, 659, 784, 880, 1046, 1319, 1568, 2093].forEach((f, i) =>
      tone(f, 0.12, 'triangle', 0.07, 0.03 + i * 0.045)
    )
    ;[1046, 1319, 1568, 2093].forEach((f) => {
      tone(f, 0.55, 'sine', 0.07, 0.46)
      tone(f, 0.55, 'triangle', 0.025, 0.46)
    })
    for (let i = 0; i < 10; i++) {
      tone(2000 + Math.random() * 2000, 0.12, 'sine', 0.022, 0.5 + i * 0.045)
    }
    noiseBurst(0.9, 0.03, 0.46, 5200)
    crowdCheer(0.4)
  }

  useEffect(() => {
    localStorage.setItem('mg_muted', muted ? '1' : '0')
  }, [muted])

  const resetPlayState = () => {
    scoreRef.current = 0
    comboRef.current = 0
    maxComboRef.current = 0
    tapsRef.current = 0
    lastTapRef.current = 0
    setScore(0)
    setCombo(0)
    setMaxCombo(0)
    setBills([])
    setFloats([])
    setMilestone(null)
  }

  // 演示模式：本机直接开始
  const startGame = () => {
    ensureAudio()
    resetPlayState()
    setDuration(DEMO_DURATION)
    setRemaining(DEMO_DURATION)
    setCountdown(3)
    setPhase('countdown')
  }

  // 正式对局：按服务器统一开赛时刻与剩余时间开始
  const beginLive = (s, remain, endLocal, startLocal) => {
    if (!s || remain <= 0) return
    ensureAudio()
    sessionRef.current = s
    submittedRef.current = false
    playedRef.current = true
    resetPlayState()
    const d = s.duration_seconds || DEMO_DURATION
    setDuration(d)
    setRemaining(remain)
    deadlineRef.current = endLocal || Date.now() + remain * 1000
    playStartRef.current = startLocal || (endLocal ? endLocal - d * 1000 : Date.now())
    setSubmitError('')
    const readyLeft = Math.ceil((playStartRef.current - Date.now()) / 1000)
    if (readyLeft > 0) {
      setCountdown(readyLeft)
      setPhase('countdown')
    } else {
      setPhase('playing')
    }
  }

  const refreshMyResult = async (s) => {
    if (!s || !employee) return
    try {
      const mine = await db.getMyGameResult(s.id, employee.id)
      if (mine) setMyResult(mine)
    } catch {
      // 忽略
    }
  }

  const submitScore = async () => {
    const s = sessionRef.current
    if (!s || !employee || submittedRef.current || !playedRef.current) return
    submittedRef.current = true
    setSubmitting(true)
    setSubmitError('')
    try {
      const res = await db.submitGameScore(s.id, employee.id, scoreRef.current, tapsRef.current, maxComboRef.current)
      if (res) {
        setMyResult({
          rank_no: res.rank_no,
          score: res.score,
          max_combo: maxComboRef.current,
          total_players: res.total_players,
          reward_points: 0
        })
      }
      refreshMyResult(s)
    } catch (e) {
      setSubmitError(e.message)
      refreshMyResult(s)
    } finally {
      setSubmitting(false)
    }
  }

  // ===== 正式对局：拉取当前比赛 =====
  useEffect(() => {
    if (!live || !employee) return
    let cancelled = false

    const poll = async () => {
      if (cancelled) return
      const current = phaseRef.current
      if (current === 'playing' || current === 'countdown') return
      if (current === 'ended' && submittedRef.current) return

      try {
        const s = await db.getCurrentGameSession()
        if (cancelled) return
        if (!s) {
          setSession(null)
          sessionRef.current = null
          setPhase('waiting')
          return
        }
        sessionRef.current = s
        setSession(s)
        if (s.lobby_count != null) setLobbyCount(s.lobby_count)

        if (s.status === 'waiting') {
          setPhase('waiting')
          return
        }
        if (s.status === 'cancelled') {
          setPhase('cancelled')
          return
        }
        if (s.status === 'running') {
          const offset = new Date(s.server_now).getTime() - Date.now()
          const endLocal = new Date(s.end_at).getTime() - offset
          const startLocal = s.start_at ? new Date(s.start_at).getTime() - offset : null
          const remain = Math.max(0, Math.ceil((endLocal - Date.now()) / 1000))
          if (remain <= 0) {
            await refreshMyResult(s)
            if (!cancelled) setPhase('ended')
            return
          }
          const mine = await db.getMyGameResult(s.id, employee.id)
          if (cancelled) return
          if (mine) {
            setMyResult(mine)
            submittedRef.current = true
            setPhase('ended')
            return
          }
          beginLive(s, remain, endLocal, startLocal)
          return
        }
        if (s.status === 'settled') {
          const mine = await db.getMyGameResult(s.id, employee.id)
          if (cancelled) return
          setMyResult(mine || null)
          setPhase('ended')
        }
      } catch {
        // 网络抖动时忽略，下一轮再试
      }
    }

    poll()
    const timer = setInterval(poll, 2000)
    return () => {
      cancelled = true
      clearInterval(timer)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [live, employee?.id])

  // 结束后轮询结算结果（奖励积分）
  useEffect(() => {
    if (!live || phase !== 'ended') return
    const s = sessionRef.current
    if (!s) return
    const timer = setInterval(() => refreshMyResult(s), 3000)
    return () => clearInterval(timer)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [live, phase])

  // 游戏中每 3 秒同步当前金额，供大屏实时排名；结束时再提交最终成绩
  useEffect(() => {
    if (!live || phase !== 'playing' || !employee?.id) return
    const sync = async () => {
      const s = sessionRef.current
      if (!s || s.status !== 'running') return
      if (tapsRef.current <= 0) return
      try {
        await db.submitGameScore(
          s.id,
          employee.id,
          scoreRef.current,
          tapsRef.current,
          maxComboRef.current
        )
      } catch {
        // 同步失败不影响游戏，下一轮再试
      }
    }
    sync()
    const timer = setInterval(sync, 3000)
    return () => clearInterval(timer)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [live, phase, employee?.id])

  // 等待阶段：上报在线心跳，显示已进入人数
  useEffect(() => {
    if (!live || !session?.id || session.status !== 'waiting' || !employee?.id) return
    let cancelled = false
    const beat = async () => {
      try {
        const count = await db.heartbeatGameLobby(session.id, employee.id)
        if (!cancelled) setLobbyCount(count)
      } catch {
        // 心跳失败不影响游戏
      }
    }
    beat()
    const timer = setInterval(beat, 5000)
    return () => {
      cancelled = true
      clearInterval(timer)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [live, session?.id, session?.status, employee?.id])

  // 倒计时（正式对局：数到服务器统一开赛时刻）
  useEffect(() => {
    if (phase !== 'countdown') return
    if (live) {
      const tick = () => {
        const readyLeft = Math.ceil((playStartRef.current - Date.now()) / 1000)
        if (readyLeft <= 0) {
          setPhase('playing')
          return
        }
        if (readyLeft !== countdown) {
          setCountdown(readyLeft)
          tone(readyLeft === 1 ? 760 : 540, 0.1, 'square', 0.05)
        }
        setRemaining(Math.max(0, Math.ceil((deadlineRef.current - Date.now()) / 1000)))
      }
      tick()
      const t = setInterval(tick, 120)
      return () => clearInterval(t)
    }
    if (countdown <= 0) {
      setPhase('playing')
      return
    }
    tone(countdown === 1 ? 760 : 540, 0.1, 'square', 0.05)
    const t = setTimeout(() => setCountdown((c) => c - 1), 800)
    return () => clearTimeout(t)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [phase, countdown, live])

  // 计时
  useEffect(() => {
    if (phase !== 'playing') return
    const totalMs = duration * 1000
    const end = live ? deadlineRef.current : Date.now() + totalMs
    startAtRef.current = end - totalMs
    tone(1040, 0.2, 'sine', 0.08)
    tone(1320, 0.2, 'sine', 0.05, 0.09)
    const t = setInterval(() => {
      const left = Math.max(0, Math.ceil((end - Date.now()) / 1000))
      setRemaining(left)
      if (Date.now() >= end) {
        clearInterval(t)
        setPhase('ended')
      }
    }, 100)
    return () => clearInterval(t)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [phase])

  // 连击衰减：0.85 秒没有点击就断开
  useEffect(() => {
    if (phase !== 'playing') return
    const t = setInterval(() => {
      if (comboRef.current > 0 && Date.now() - lastTapRef.current > 850) {
        comboRef.current = 0
        setCombo(0)
      }
    }, 100)
    return () => clearInterval(t)
  }, [phase])

  // 钞票生成：普通节奏 + 三波钞票雨 + 最后 5 秒加速
  useEffect(() => {
    if (phase !== 'playing') return
    let cancelled = false

    const spawn = () => {
      if (cancelled) return
      const elapsed = (Date.now() - startAtRef.current) / 1000
      const rush =
        (elapsed >= 6 && elapsed < 8.5) ||
        (elapsed >= 13 && elapsed < 16) ||
        (elapsed >= 21 && elapsed < 24) ||
        elapsed >= duration - 5

      setBills((prev) => {
        if (prev.length >= (rush ? 16 : 11)) return prev
        const roll = Math.random()
        let value
        if (rush) {
          value =
            roll < 0.05 ? 100 :
            roll < 0.16 ? 50 :
            roll < 0.38 ? 20 :
            roll < 0.64 ? 10 :
            roll < 0.85 ? 5 : 1
        } else {
          value =
            roll < 0.015 ? 100 :
            roll < 0.07 ? 50 :
            roll < 0.2 ? 20 :
            roll < 0.44 ? 10 :
            roll < 0.7 ? 5 : 1
        }
        const fall =
          value === 100 ? 1.7 :
          value === 50 ? 2.1 :
          value === 20 ? 2.4 :
          value === 10 ? 2.8 : 3.1
        return [
          ...prev,
          {
            id: idRef.current++,
            left: 2 + Math.random() * 82,
            value,
            duration: fall + Math.random() * 0.5,
            drift: (Math.random() - 0.5) * 180
          }
        ]
      })

      const delay = rush ? 115 + Math.random() * 90 : 275 + Math.random() * 190
      spawnTimerRef.current = setTimeout(spawn, delay)
    }

    spawn()
    return () => {
      cancelled = true
      clearTimeout(spawnTimerRef.current)
    }
  }, [phase, duration])

  // 结束音效与成绩
  useEffect(() => {
    if (phase !== 'ended') return
    ;[880, 740, 620].forEach((f, i) => tone(f, 0.2, 'sine', 0.07, i * 0.15))
    if (live) {
      if (playedRef.current) submitScore()
      return
    }
    if (scoreRef.current > best) {
      setBest(scoreRef.current)
      localStorage.setItem('mg_best', String(scoreRef.current))
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [phase])

  useEffect(() => {
    return () => {
      clearTimeout(spawnTimerRef.current)
      clearTimeout(milestoneTimerRef.current)
    }
  }, [])

  const collect = (bill) => {
    if (phase !== 'playing') return
    setBills((prev) => prev.filter((b) => b.id !== bill.id))

    const now = Date.now()
    const nextCombo = now - lastTapRef.current < 850 ? comboRef.current + 1 : 1
    lastTapRef.current = now
    comboRef.current = nextCombo
    tapsRef.current += 1
    if (nextCombo > maxComboRef.current) {
      maxComboRef.current = nextCombo
      setMaxCombo(nextCombo)
    }
    setCombo(nextCombo)

    const multiplier = nextCombo >= 30 ? 2 : nextCombo >= 15 ? 1.5 : 1
    const gain = Math.round(bill.value * multiplier)
    scoreRef.current += gain
    setScore(scoreRef.current)

    if (!muted) {
      const pitch = 900 + Math.min(nextCombo, 30) * 26
      // 向上滑音的“啵”声，接近消消乐的点击反馈
      tone(pitch, 0.065, 'sine', bill.value >= 50 ? 0.075 : 0.055, 0, pitch * 1.55)
      tone(pitch * 2.1, 0.03, 'triangle', 0.018, 0.005)
    }
    if (navigator.vibrate) navigator.vibrate(bill.value >= 50 ? 18 : 8)

    if (nextCombo === 15) {
      playPerfectStinger()
      showMilestone('Perfect!', '#FFD166')
    } else if (nextCombo === 30) {
      playUnbelievableStinger()
      showMilestone('Unbelievable!', '#FF6B9D')
    }

    const id = idRef.current++
    setFloats((prev) => [
      ...prev.slice(-6),
      { id, left: bill.left, text: `+${gain}${multiplier > 1 ? ` ×${multiplier}` : ''}` }
    ])
    setTimeout(() => setFloats((prev) => prev.filter((f) => f.id !== id)), 650)
  }

  const showMilestone = (text, color) => {
    clearTimeout(milestoneTimerRef.current)
    setMilestone({ text, color })
    milestoneTimerRef.current = setTimeout(() => setMilestone(null), 1700)
  }

  const multiplier = combo >= 30 ? 2 : combo >= 15 ? 1.5 : 1
  const resultSettled = Boolean(
    myResult && (session?.status === 'settled' || Number(myResult.reward_points) > 0)
  )

  return (
    <div className="mg-root">
      <style>{`
        .mg-root {
          min-height: 100vh;
          background: radial-gradient(circle at 50% 0%, #4a0d0d 0%, #2a0505 55%, #150202 100%);
          color: #fff;
          overflow: hidden;
          position: relative;
          touch-action: manipulation;
          user-select: none;
          -webkit-user-select: none;
        }
        @keyframes mg-fall {
          from { transform: translate3d(0, -120px, 0) rotate(-10deg); }
          to { transform: translate3d(var(--drift, 0px), 108vh, 0) rotate(10deg); }
        }
        @keyframes mg-float {
          0% { opacity: 0; transform: translate(-50%, 0) scale(.8); }
          20% { opacity: 1; transform: translate(-50%, -10px) scale(1.1); }
          100% { opacity: 0; transform: translate(-50%, -70px) scale(1); }
        }
        @keyframes mg-pop {
          0% { transform: scale(.6); opacity: 0; }
          60% { transform: scale(1.08); opacity: 1; }
          100% { transform: scale(1); opacity: 1; }
        }
        @keyframes mg-pulse {
          0%, 100% { transform: scale(1); }
          50% { transform: scale(1.05); }
        }
        @keyframes mg-milestone {
          0% { opacity: 0; transform: translate(-50%, 10px) scale(.6); }
          25% { opacity: 1; transform: translate(-50%, 0) scale(1.12); }
          70% { opacity: 1; transform: translate(-50%, 0) scale(1); }
          100% { opacity: 0; transform: translate(-50%, -24px) scale(.95); }
        }
        @keyframes mg-combo-countdown {
          from { width: 100%; }
          to { width: 0%; }
        }
        .mg-note {
          position: absolute;
          width: 78px;
          height: 46px;
          border-radius: 6px;
          display: flex;
          flex-direction: column;
          align-items: center;
          justify-content: center;
          cursor: pointer;
          box-shadow: 0 6px 18px rgba(0,0,0,.35), inset 0 0 0 2px rgba(255,255,255,.35);
          font-weight: 800;
          will-change: transform;
        }
        .mg-note:active { filter: brightness(1.15); }
      `}</style>

      <button
        onClick={() => {
          const next = !muted
          setMuted(next)
          if (!next) {
            ensureAudio()
            setTimeout(() => tone(880, 0.08, 'sine', 0.05), 30)
          }
        }}
        aria-label={muted ? '开启音效' : '关闭音效'}
        style={{
          position: 'fixed',
          top: 14,
          right: 14,
          zIndex: 20,
          width: 38,
          height: 38,
          borderRadius: 19,
          border: '1px solid rgba(255,255,255,.18)',
          background: 'rgba(0,0,0,.28)',
          color: '#fff',
          fontSize: 16,
          cursor: 'pointer'
        }}
      >
        {muted ? '🔇' : '🔊'}
      </button>

      {phase === 'playing' && (
        <>
          <div style={{ padding: '18px 16px 10px', display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
            <div>
              <div style={{ fontSize: 12, opacity: 0.7, letterSpacing: 2 }}>本局数钱金额</div>
              <div style={{ fontSize: 40, fontWeight: 900, lineHeight: 1.1, fontVariantNumeric: 'tabular-nums', color: '#FFD166' }}>
                ¥{formatMoney(score)}
              </div>
              <div style={{ fontSize: 10, opacity: 0.45, marginTop: 2 }}>
                仅用于排名，不兑换积分
              </div>
            </div>
            <div style={{ textAlign: 'right' }}>
              <div style={{ fontSize: 34, fontWeight: 900, fontVariantNumeric: 'tabular-nums', color: remaining <= 5 ? '#FF6B6B' : '#fff' }}>
                {remaining}s
              </div>
              <div style={{ fontSize: 12, opacity: 0.7 }}>剩余时间</div>
            </div>
          </div>

          <div style={{ height: 4, margin: '0 16px', background: 'rgba(255,255,255,.15)', borderRadius: 2 }}>
            <div
              style={{
                height: '100%',
                width: `${Math.min(100, (remaining / duration) * 100)}%`,
                background: 'linear-gradient(90deg,#FFD166,#FF6B35)',
                borderRadius: 2,
                transition: 'width .2s linear'
              }}
            />
          </div>

          {combo >= 3 && (
            <div
              key={combo}
              style={{
                position: 'absolute',
                top: 54,
                left: '50%',
                transform: 'translateX(-50%)',
                padding: '3px 11px 5px',
                borderRadius: 999,
                background: 'rgba(255,209,102,.18)',
                border: '1px solid rgba(255,209,102,.5)',
                color: '#FFD166',
                fontWeight: 800,
                fontSize: 12,
                whiteSpace: 'nowrap',
                overflow: 'hidden',
                zIndex: 6
              }}
            >
              连击 x{combo}{multiplier > 1 ? ` · ${multiplier}倍` : ''}
              <div
                style={{
                  position: 'absolute',
                  left: 0,
                  bottom: 0,
                  height: 2,
                  background: '#FFD166',
                  animation: 'mg-combo-countdown .85s linear forwards'
                }}
              />
            </div>
          )}

          {remaining <= 5 && (
            <div
              style={{
                position: 'absolute',
                top: 156,
                left: '50%',
                transform: 'translateX(-50%)',
                color: '#FF6B6B',
                fontWeight: 800,
                fontSize: 13,
                letterSpacing: 2,
                animation: 'mg-pulse .8s infinite'
              }}
            >
              最后冲刺 · 钞票雨
            </div>
          )}

          {milestone && (
            <div
              style={{
                position: 'absolute',
                top: '30%',
                left: '50%',
                transform: 'translateX(-50%)',
                fontSize: milestone.text.length > 8 ? 30 : 46,
                fontWeight: 900,
                color: milestone.color,
                textShadow: `0 0 30px ${milestone.color}`,
                animation: 'mg-milestone 1.7s ease-out forwards',
                pointerEvents: 'none',
                whiteSpace: 'nowrap',
                zIndex: 6
              }}
            >
              {milestone.text}
            </div>
          )}

          {bills.map((bill) => {
            const style = NOTE_STYLES[bill.value] || NOTE_STYLES[1]
            return (
              <div
                key={bill.id}
                className="mg-note"
                style={{
                  left: `${bill.left}%`,
                  top: 0,
                  background: style.bg,
                  color: style.color,
                  animation: `mg-fall ${bill.duration}s linear forwards`,
                  '--drift': `${bill.drift}px`,
                  width: bill.value === 100 ? 88 : 78,
                  height: bill.value === 100 ? 50 : 46
                }}
                onPointerDown={(e) => {
                  e.preventDefault()
                  collect(bill)
                }}
                onAnimationEnd={() => setBills((prev) => prev.filter((b) => b.id !== bill.id))}
              >
                <div style={{ fontSize: bill.value === 100 ? 21 : 19, lineHeight: 1 }}>¥{bill.value}</div>
                <div style={{ fontSize: 8, opacity: 0.65, letterSpacing: 1 }}>
                  {bill.value === 100 ? '金砖' : '尾牙钞'}
                </div>
              </div>
            )
          })}

          {floats.map((f) => (
            <div
              key={f.id}
              style={{
                position: 'absolute',
                top: '46%',
                left: `${f.left + 3}%`,
                fontWeight: 900,
                fontSize: 20,
                color: '#FFD166',
                textShadow: '0 2px 8px rgba(0,0,0,.5)',
                animation: 'mg-float .65s ease-out forwards',
                pointerEvents: 'none'
              }}
            >
              {f.text}
            </div>
          ))}
        </>
      )}

      {phase === 'countdown' && (
        <div style={{ height: '100vh', display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center' }}>
          <div style={{ fontSize: 18, opacity: 0.75, marginBottom: 12 }}>准备好了吗</div>
          <div
            key={countdown}
            style={{
              fontSize: 140,
              fontWeight: 900,
              color: '#FFD166',
              lineHeight: 1,
              animation: 'mg-pop .4s ease-out'
            }}
          >
            {countdown}
          </div>
          <div style={{ marginTop: 16, fontSize: 14, opacity: 0.6 }}>看到钞票就疯狂点</div>
        </div>
      )}

      {phase === 'loading' && (
        <div style={{ height: '100vh', display: 'flex', alignItems: 'center', justifyContent: 'center', opacity: 0.7 }}>
          正在读取本局…
        </div>
      )}

      {phase === 'waiting' && (
        <div style={{ minHeight: '100vh', display: 'flex', flexDirection: 'column', justifyContent: 'center', padding: 24 }}>
          <div style={{ fontSize: 13, color: '#FFD166', letterSpacing: 4, marginBottom: 10 }}>尾牙热场</div>
          {session ? (
            <>
              <h1 style={{ fontSize: 40, lineHeight: 1.2, marginBottom: 10 }}>{session.title}</h1>
              <div style={{ fontSize: 15, color: 'rgba(255,255,255,.75)', lineHeight: 1.9 }}>
                时长 {session.duration_seconds} 秒
              </div>
              <div
                style={{
                  marginTop: 26,
                  padding: '18px 20px',
                  borderRadius: 14,
                  background: 'rgba(255,209,102,.12)',
                  border: '1px solid rgba(255,209,102,.35)',
                  fontSize: 15,
                  lineHeight: 1.8
                }}
              >
                等待开始…<br />
                开始后手机会自动进入倒计时，请保持此页面打开。
                <div style={{ marginTop: 8, color: 'rgba(255,255,255,.65)', fontSize: 13 }}>
                  数钱金额只用于排名，积分奖励按名次发放，金额不兑换积分。
                </div>
                <div style={{ marginTop: 10, color: '#FFD166', fontWeight: 800 }}>
                  当前已有 {lobbyCount} 人进入等待
                </div>
              </div>
            </>
          ) : (
            <>
              <h1 style={{ fontSize: 36, lineHeight: 1.25, marginBottom: 10 }}>
                暂无进行中的<br />数钱大作战
              </h1>
              <div style={{ fontSize: 14, color: 'rgba(255,255,255,.65)', lineHeight: 1.9 }}>
                主持人发起比赛后，这里会自动进入游戏。
              </div>
            </>
          )}
          <Link
            to="/"
            style={{
              marginTop: 26,
              padding: '14px',
              borderRadius: 12,
              border: '1px solid rgba(255,255,255,.25)',
              color: '#fff',
              textAlign: 'center',
              textDecoration: 'none',
              fontSize: 15
            }}
          >
            返回首页
          </Link>
        </div>
      )}

      {phase === 'cancelled' && (
        <div style={{ minHeight: '100vh', display: 'flex', flexDirection: 'column', justifyContent: 'center', padding: 24 }}>
          <h1 style={{ fontSize: 32, marginBottom: 12 }}>本局已取消</h1>
          <div style={{ fontSize: 14, color: 'rgba(255,255,255,.65)' }}>等待主持人发起下一局。</div>
          <Link
            to="/"
            style={{
              marginTop: 26,
              padding: '14px',
              borderRadius: 12,
              border: '1px solid rgba(255,255,255,.25)',
              color: '#fff',
              textAlign: 'center',
              textDecoration: 'none',
              fontSize: 15
            }}
          >
            返回首页
          </Link>
        </div>
      )}

      {phase === 'idle' && (
        <div style={{ minHeight: '100vh', display: 'flex', flexDirection: 'column', justifyContent: 'center', padding: 24 }}>
          <div style={{ fontSize: 13, color: '#FFD166', letterSpacing: 4, marginBottom: 8 }}>尾牙热场</div>
          <h1 style={{ fontSize: 42, lineHeight: 1.15, marginBottom: 12 }}>
            数钱<br />大作战
          </h1>
          <p style={{ color: 'rgba(255,255,255,.7)', fontSize: 14, lineHeight: 1.8, marginBottom: 24 }}>
            {DEMO_DURATION} 秒内狂点掉落的钞票，面额越大得分越高。<br />
            中间会有三波钞票雨，最后 5 秒全面加速。<br />
            连续点击触发连击，15 连击开启 1.5 倍并提示 Perfect，30 连击开启 2 倍并提示 Unbelievable。
          </p>

          {best > 0 && (
            <div style={{ marginBottom: 20, fontSize: 14, color: '#FFD166' }}>
              我的最好成绩：¥{formatMoney(best)}
            </div>
          )}

          <button
            onClick={startGame}
            style={{
              padding: '18px',
              borderRadius: 14,
              border: 'none',
              background: 'linear-gradient(135deg,#FFD166,#FF8F1F)',
              color: '#3A1600',
              fontSize: 20,
              fontWeight: 900,
              cursor: 'pointer',
              boxShadow: '0 10px 30px rgba(255,143,31,.35)'
            }}
          >
            开始数钱
          </button>

          <div style={{ marginTop: 18, fontSize: 12, color: 'rgba(255,255,255,.45)', textAlign: 'center' }}>
            原型模式 · 成绩仅保存在本机，不计入积分
          </div>
          <div style={{ marginTop: 10, textAlign: 'center' }}>
            <Link to="/stage-demo" style={{ color: '#FFD166', fontSize: 13 }}>查看大屏预览 →</Link>
          </div>
        </div>
      )}

      {phase === 'ended' && live && (
        <div style={{ minHeight: '100vh', display: 'flex', flexDirection: 'column', justifyContent: 'center', padding: 24 }}>
          <div style={{ fontSize: 13, color: '#FFD166', letterSpacing: 4, marginBottom: 10 }}>本局结束</div>

          {myResult || score > 0 ? (
            <>
              {myResult && resultSettled ? (
                <>
                  <div style={{ fontSize: 13, color: '#FFD166', letterSpacing: 4, marginBottom: 10 }}>
                    本局获得积分
                  </div>
                  <div style={{ fontSize: 64, fontWeight: 900, color: '#FFD166', fontVariantNumeric: 'tabular-nums', lineHeight: 1.1 }}>
                    {Number(myResult.reward_points) > 0 ? `+${myResult.reward_points}` : '0'}
                    <span style={{ fontSize: 26, marginLeft: 8 }}>积分</span>
                  </div>
                  <div style={{ marginTop: 10, color: 'rgba(255,255,255,.68)', fontSize: 16 }}>
                    数钱金额 ¥{formatMoney(myResult.score)} · 第 {myResult.rank_no} 名 / 共 {Number(myResult.total_players)} 人
                  </div>
                </>
              ) : (
                <>
                  <div style={{ fontSize: 13, color: 'rgba(255,255,255,.55)', letterSpacing: 2, marginBottom: 6 }}>
                    本局数钱金额
                  </div>
                  <div style={{ fontSize: 64, fontWeight: 900, color: '#FFD166', fontVariantNumeric: 'tabular-nums', lineHeight: 1.1 }}>
                    ¥{formatMoney(myResult ? myResult.score : score)}
                  </div>
                  <div style={{ marginTop: 6, color: 'rgba(255,255,255,.5)', fontSize: 13 }}>
                    仅用于排名，不兑换积分
                  </div>
                </>
              )}
              <div style={{ marginTop: 8, color: 'rgba(255,255,255,.7)', fontSize: 15 }}>
                最高连击 x{myResult ? myResult.max_combo : maxCombo}
              </div>
            </>
          ) : (
            <div style={{ fontSize: 28, fontWeight: 800, color: 'rgba(255,255,255,.75)' }}>你未参与本局</div>
          )}

          {myResult ? (
            <div
              style={{
                marginTop: 18,
                padding: '16px 18px',
                borderRadius: 14,
                background: 'rgba(255,209,102,.12)',
                border: '1px solid rgba(255,209,102,.35)'
              }}
            >
              {resultSettled ? (
                <div style={{ fontSize: 16, color: 'rgba(255,255,255,.85)', lineHeight: 1.7 }}>
                  {Number(myResult.reward_points) > 0
                    ? `🎉 积分奖励已发放：+${myResult.reward_points} 分`
                    : '本局未获得积分奖励'}
                  <div style={{ marginTop: 4, fontSize: 13, color: 'rgba(255,255,255,.5)' }}>
                    数钱金额仅用于排名，不兑换积分
                  </div>
                </div>
              ) : (
                <>
                  <div style={{ fontSize: 20, fontWeight: 800, color: '#FFD166' }}>
                    第 {myResult.rank_no} 名
                    <span style={{ fontSize: 14, fontWeight: 500, color: 'rgba(255,255,255,.65)', marginLeft: 8 }}>
                      共 {Number(myResult.total_players)} 人
                    </span>
                  </div>
                  <div style={{ marginTop: 6, fontSize: 14, color: 'rgba(255,255,255,.8)' }}>
                    等待主持人结算发奖…
                  </div>
                </>
              )}
            </div>
          ) : (
            <div style={{ marginTop: 18, fontSize: 15, color: 'rgba(255,255,255,.7)', lineHeight: 1.8 }}>
              {submitting
                ? '成绩提交中…'
                : submitError
                  ? `成绩未提交：${submitError}`
                  : '本局已结束，你未参与本局。'}
            </div>
          )}

          <button
            onClick={() => window.location.reload()}
            style={{
              marginTop: 26,
              padding: '16px',
              borderRadius: 12,
              border: 'none',
              background: 'linear-gradient(135deg,#FFD166,#FF8F1F)',
              color: '#3A1600',
              fontSize: 18,
              fontWeight: 800,
              cursor: 'pointer'
            }}
          >
            刷新查看结算
          </button>
          <Link
            to="/"
            style={{
              marginTop: 12,
              padding: '14px',
              borderRadius: 12,
              border: '1px solid rgba(255,255,255,.25)',
              color: '#fff',
              textAlign: 'center',
              textDecoration: 'none',
              fontSize: 15
            }}
          >
            返回首页
          </Link>
        </div>
      )}

      {phase === 'ended' && !live && (
        <div style={{ minHeight: '100vh', display: 'flex', flexDirection: 'column', justifyContent: 'center', padding: 24 }}>
          <div style={{ fontSize: 13, color: '#FFD166', letterSpacing: 4, marginBottom: 10 }}>本局结束</div>
          <div style={{ fontSize: 64, fontWeight: 900, color: '#FFD166', fontVariantNumeric: 'tabular-nums', lineHeight: 1.1 }}>
            ¥{formatMoney(score)}
          </div>
          <div style={{ marginTop: 8, color: 'rgba(255,255,255,.7)', fontSize: 15 }}>
            最高连击 x{maxCombo}
            {best > 0 && ` · 历史最好 ¥${formatMoney(best)}`}
          </div>

          <div style={{ marginTop: 10, color: 'rgba(255,255,255,.55)', fontSize: 13 }}>
            {score >= 1500
              ? '手速惊人，现场前几名稳了'
              : score >= 800
                ? '成绩不错，再练一局还能更高'
                : '手速还有提升空间，再来一局'}
          </div>

          <button
            onClick={startGame}
            style={{
              marginTop: 28,
              padding: '16px',
              borderRadius: 12,
              border: 'none',
              background: 'linear-gradient(135deg,#FFD166,#FF8F1F)',
              color: '#3A1600',
              fontSize: 18,
              fontWeight: 800,
              cursor: 'pointer'
            }}
          >
            再来一局
          </button>

          <Link
            to="/"
            style={{
              marginTop: 12,
              padding: '14px',
              borderRadius: 12,
              border: '1px solid rgba(255,255,255,.25)',
              color: '#fff',
              textAlign: 'center',
              textDecoration: 'none',
              fontSize: 15
            }}
          >
            返回首页
          </Link>

          <div style={{ marginTop: 16, fontSize: 12, color: 'rgba(255,255,255,.4)', textAlign: 'center' }}>
            原型模式 · 成绩未上传，不计入积分
          </div>
        </div>
      )}
    </div>
  )
}
