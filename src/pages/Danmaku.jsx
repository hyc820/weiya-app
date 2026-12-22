import { useEffect, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useAuth } from '../context/AuthContext'
import { db } from '../lib/supabase'

const MAX_LEN = 50
const COOLDOWN = 3

const MODE_LABEL = {
  off: '未开启',
  top: '顶部',
  bottom: '底部',
  full: '全屏'
}

export default function Danmaku() {
  const { employee } = useAuth()
  const navigate = useNavigate()
  const isAdmin = employee?.role === 'admin'

  const [messages, setMessages] = useState([])
  const [text, setText] = useState('')
  const [mode, setMode] = useState('off')
  const [error, setError] = useState('')
  const [sending, setSending] = useState(false)
  const [cooldown, setCooldown] = useState(0)
  const [loading, setLoading] = useState(true)

  const afterRef = useRef(null)
  const listRef = useRef(null)
  const atBottomRef = useRef(true)
  const versionRef = useRef(null)

  // 2 秒轮询增量弹幕 + 5 秒同步大屏模式
  useEffect(() => {
    let cancelled = false

    const load = async () => {
      try {
        const rows = await db.getDanmaku(afterRef.current, 50)
        setLoading(false)
        if (cancelled || !rows.length) return
        afterRef.current = Number(rows[rows.length - 1].id)
        setMessages((prev) => {
          const map = new Map(prev.map((m) => [m.id, m]))
          rows.forEach((r) => map.set(r.id, r))
          return [...map.values()].sort((a, b) => a.id - b.id).slice(-200)
        })
      } catch {
        // 网络抖动时保留上一帧
        setLoading(false)
      }
    }

    const loadMode = async () => {
      try {
        const [m, v] = await Promise.all([
          db.getDanmakuMode(),
          db.getDanmakuVersion().catch(() => null)
        ])
        if (cancelled) return
        setMode(m)

        // 敏感词库变更：重新拉取列表，命中项立即隐藏
        if (versionRef.current !== null && v !== versionRef.current) {
          const rows = await db.getDanmaku(null, 50)
          if (cancelled) return
          afterRef.current = rows.length ? Number(rows[rows.length - 1].id) : null
          setMessages(rows)
        }
        versionRef.current = v
      } catch {
        // 忽略
      }
    }

    load()
    loadMode()
    const timer = setInterval(() => {
      if (document.hidden) return
      load()
    }, 2000)
    const modeTimer = setInterval(() => {
      if (document.hidden) return
      loadMode()
    }, 5000)
    return () => {
      cancelled = true
      clearInterval(timer)
      clearInterval(modeTimer)
    }
  }, [])

  // 新消息时自动滚到底部（用户手动上翻时暂停）
  useEffect(() => {
    const el = listRef.current
    if (el && atBottomRef.current) el.scrollTop = el.scrollHeight
  }, [messages])

  // 发送冷却倒计时
  useEffect(() => {
    if (cooldown <= 0) return
    const t = setTimeout(() => setCooldown((c) => c - 1), 1000)
    return () => clearTimeout(t)
  }, [cooldown])

  const onScroll = () => {
    const el = listRef.current
    if (!el) return
    atBottomRef.current = el.scrollHeight - el.scrollTop - el.clientHeight < 40
  }

  const handleChange = (e) => {
    const limited = Array.from(e.target.value).slice(0, MAX_LEN).join('')
    setText(limited)
    if (error) setError('')
  }

  const handleSend = async () => {
    const content = text.trim()
    if (!content) {
      setError('先写点什么再发吧')
      return
    }
    if (sending || cooldown > 0) return

    setSending(true)
    setError('')
    try {
      const row = isAdmin
        ? await db.sendOfficialDanmaku(employee.id, content)
        : await db.sendDanmaku(employee.id, content)
      if (row?.id) {
        afterRef.current = Math.max(afterRef.current || 0, Number(row.id))
        setMessages((prev) => {
          const map = new Map(prev.map((m) => [m.id, m]))
          map.set(row.id, row)
          return [...map.values()].sort((a, b) => a.id - b.id).slice(-200)
        })
      }
      setText('')
      setCooldown(COOLDOWN)
      atBottomRef.current = true
    } catch (e) {
      setError(e.message || '发送失败')
    } finally {
      setSending(false)
    }
  }

  const count = Array.from(text).length

  return (
    <div className="dm-page">
      <style>{`
        .dm-page {
          height: 100vh;
          display: flex;
          flex-direction: column;
          background: radial-gradient(circle at 50% 0%, #241021 0%, #120a12 45%, #08060a 100%);
          color: #fff;
          font-family: inherit;
          overflow: hidden;
        }
        .dm-header {
          flex-shrink: 0;
          display: flex;
          align-items: center;
          gap: 10px;
          padding: 14px 16px;
          background: rgba(255,255,255,.04);
          border-bottom: 1px solid rgba(255,255,255,.07);
        }
        .dm-back {
          border: none;
          background: rgba(255,255,255,.1);
          color: #fff;
          width: 34px;
          height: 34px;
          border-radius: 50%;
          font-size: 16px;
          cursor: pointer;
        }
        .dm-title {
          font-size: 16px;
          font-weight: 800;
          letter-spacing: 1px;
        }
        .dm-mode {
          margin-left: auto;
          font-size: 11px;
          color: rgba(255,255,255,.55);
          border: 1px solid rgba(255,255,255,.14);
          border-radius: 999px;
          padding: 4px 10px;
          white-space: nowrap;
        }
        .dm-tip {
          flex-shrink: 0;
          padding: 8px 16px;
          font-size: 11px;
          color: rgba(255,255,255,.42);
          text-align: center;
          background: rgba(255,209,102,.05);
          border-bottom: 1px solid rgba(255,255,255,.05);
        }
        .dm-list {
          flex: 1;
          min-height: 0;
          overflow-y: auto;
          padding: 12px 14px 16px;
          display: flex;
          flex-direction: column;
          gap: 8px;
          -webkit-overflow-scrolling: touch;
        }
        .dm-msg {
          display: flex;
          align-items: flex-start;
          gap: 8px;
          padding: 9px 12px;
          border-radius: 14px;
          background: rgba(255,255,255,.055);
          border: 1px solid rgba(255,255,255,.06);
          animation: dm-in .22s ease-out;
        }
        .dm-name {
          flex-shrink: 0;
          color: #FFD166;
          font-size: 13px;
          font-weight: 700;
          padding-top: 1px;
        }
        .dm-text {
          font-size: 15px;
          line-height: 1.45;
          word-break: break-word;
          white-space: pre-wrap;
        }
        .dm-msg.highlight {
          background: linear-gradient(135deg, rgba(255,209,102,.95), rgba(255,143,31,.9));
          border-color: rgba(255,255,255,.4);
        }
        .dm-msg.highlight .dm-name {
          color: #7A2E00;
        }
        .dm-msg.highlight .dm-text {
          color: #3A1600;
        }
        .dm-flag {
          flex-shrink: 0;
          font-size: 13px;
        }
        .dm-empty {
          margin: auto;
          text-align: center;
          color: rgba(255,255,255,.35);
          font-size: 14px;
          line-height: 1.8;
          padding: 24px;
        }
        .dm-inputbar {
          flex-shrink: 0;
          padding: 10px 12px calc(10px + env(safe-area-inset-bottom));
          background: rgba(12,8,14,.96);
          border-top: 1px solid rgba(255,255,255,.08);
          display: flex;
          flex-direction: column;
          gap: 6px;
        }
        .dm-inputrow {
          display: flex;
          align-items: flex-end;
          gap: 8px;
        }
        .dm-input {
          flex: 1;
          min-width: 0;
          resize: none;
          border: 1px solid rgba(255,255,255,.13);
          background: rgba(255,255,255,.07);
          color: #fff;
          border-radius: 12px;
          padding: 10px 12px;
          font-size: 15px;
          line-height: 1.4;
          font-family: inherit;
          outline: none;
          max-height: 96px;
        }
        .dm-input:focus {
          border-color: rgba(255,209,102,.55);
        }
        .dm-send {
          flex-shrink: 0;
          border: none;
          border-radius: 12px;
          padding: 11px 18px;
          font-size: 15px;
          font-weight: 800;
          font-family: inherit;
          color: #3A1600;
          background: linear-gradient(135deg, #FFD166, #FF8F1F);
          cursor: pointer;
          min-width: 68px;
        }
        .dm-send:disabled {
          opacity: .45;
          cursor: default;
        }
        .dm-meta {
          display: flex;
          justify-content: space-between;
          font-size: 11px;
          color: rgba(255,255,255,.4);
          padding: 0 2px;
        }
        .dm-error {
          color: #FF8A8A;
          font-size: 12px;
          padding: 0 2px;
        }
        @keyframes dm-in {
          from { opacity: 0; transform: translateY(6px); }
          to { opacity: 1; transform: translateY(0); }
        }
      `}</style>

      <div className="dm-header">
        <button className="dm-back" onClick={() => navigate('/')}>←</button>
        <span className="dm-title">💬 现场弹幕</span>
        <span className="dm-mode">大屏弹幕：{MODE_LABEL[mode]}</span>
      </div>

      <div className="dm-tip">实名发送，全公司可见 · 每条最多 {MAX_LEN} 字，{COOLDOWN} 秒内限发 1 条</div>

      <div className="dm-list" ref={listRef} onScroll={onScroll}>
        {loading ? (
          <div className="dm-empty">加载中...</div>
        ) : messages.length === 0 ? (
          <div className="dm-empty">
            还没有人发弹幕<br />来抢第一条吧 👋
          </div>
        ) : (
          messages.map((m) => (
            <div className={`dm-msg${m.is_highlight ? ' highlight' : ''}`} key={m.id}>
              {m.is_highlight && <span className="dm-flag">📢</span>}
              <span className="dm-name">{m.name}：</span>
              <span className="dm-text">{m.content}</span>
            </div>
          ))
        )}
      </div>

      <div className="dm-inputbar">
        {error && <div className="dm-error">{error}</div>}
        <div className="dm-inputrow">
          <textarea
            className="dm-input"
            rows={1}
            value={text}
            placeholder="说点什么…（支持手机自带 emoji）"
            onChange={handleChange}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault()
                handleSend()
              }
            }}
          />
          <button
            className="dm-send"
            disabled={sending || cooldown > 0 || count === 0}
            onClick={handleSend}
          >
            {cooldown > 0 ? `${cooldown}s` : sending ? '发送中' : '发送'}
          </button>
        </div>
        <div className="dm-meta">
          <span>{mode === 'off' ? '大屏当前未开启弹幕，开启后会实时展示' : '发送后会实时出现在现场大屏'}</span>
          <span>{count}/{MAX_LEN}</span>
        </div>
      </div>
    </div>
  )
}
