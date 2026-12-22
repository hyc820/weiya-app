import { useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { QRCodeSVG } from 'qrcode.react'
import { useAuth } from '../context/AuthContext'
import { useBrand, brandText } from '../context/BrandContext'
import { db } from '../lib/supabase'
import PhotoWall from '../components/PhotoWall'

const fmt = (n) => Number(n || 0).toLocaleString('zh-CN')
const fmtTime = (t) =>
  t
    ? new Date(t).toLocaleString('zh-CN', {
        hour12: false,
        month: '2-digit',
        day: '2-digit',
        hour: '2-digit',
        minute: '2-digit'
      })
    : ''

const fmtCountdown = (seconds) => {
  const total = Math.max(0, Math.floor(seconds || 0))
  const h = Math.floor(total / 3600)
  const m = Math.floor((total % 3600) / 60)
  const s = total % 60
  if (h > 0) return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`
}

export default function Display() {
  const { employee, logout } = useAuth()
  const { brand, reloadBrand } = useBrand()
  const navigate = useNavigate()

  const [session, setSession] = useState(null)
  const [top, setTop] = useState([])
  const [stats, setStats] = useState({ participant_count: 0, total_score: 0, max_combo: 0 })
  const [lobbyCount, setLobbyCount] = useState(0)
  const [auction, setAuction] = useState({ mode: 'none' })
  const [mode, setMode] = useState('idle')
  const [modeError, setModeError] = useState('')
  const [loaded, setLoaded] = useState(false)
  const [now, setNow] = useState(Date.now())
  const [showControls, setShowControls] = useState(false)
  const [danmakuMode, setDanmakuMode] = useState('off')
  const [danmakuList, setDanmakuList] = useState([])
  const [danmakuConfig, setDanmakuConfig] = useState({ speed: 1, density: 1 })

  const offsetRef = useRef(0)
  const hideTimerRef = useRef(null)
  const danmakuAfterRef = useRef(null)
  const danmakuVersionRef = useRef(null)
  const danmakuModeRef = useRef('off')
  const modeRef = useRef('idle')
  // 本机刚切换画面时，轮询读到的旧值不能覆盖新画面，否则会先跳过去又弹回来
  const modeSeqRef = useRef(0)
  const pendingModeRef = useRef({ mode: null, until: 0 })
  // 出价提示：记录上一轮最高价与出价次数，换品不误报；flashRef 用于合并连续出价
  const lastAuctionRef = useRef({ itemId: null, highest: 0, bidCount: 0 })
  const flashRef = useRef({ startKey: 0, count: 0, points: 0, until: 0 })
  const flashClosingRef = useRef(false)
  const [bidFlash, setBidFlash] = useState(null)

  useEffect(() => {
    danmakuModeRef.current = danmakuMode
  }, [danmakuMode])

  // 轮询大屏模式：只拉当前画面需要的接口，避免每 1.5 秒把全部数据再请求一遍
  useEffect(() => {
    let cancelled = false
    let lastSettle = 0
    let lastDanmakuCfg = 0

    const syncDanmakuConfig = async () => {
      try {
        const [dm, dv, dc] = await Promise.all([
          db.getDanmakuMode().catch(() => 'off'),
          db.getDanmakuVersion().catch(() => null),
          db.getDanmakuConfig().catch(() => ({ speed: 1, density: 1 }))
        ])
        if (cancelled) return
        setDanmakuMode(dm)
        setDanmakuConfig(dc || { speed: 1, density: 1 })

        // 敏感词库变更：重新拉取公开弹幕，正在飘屏的命中项立即移除
        if (danmakuVersionRef.current !== null && dv !== danmakuVersionRef.current) {
          danmakuAfterRef.current = null
          const rows = await db.getDanmaku(null, 50)
          if (cancelled) return
          setDanmakuList(rows)
          danmakuAfterRef.current = rows.length ? Number(rows[rows.length - 1].id) : null
        }
        danmakuVersionRef.current = dv
      } catch {
        // 网络抖动时保留上一帧
      }
    }

    const loadGame = async () => {
      const s = await db.getCurrentGameSession()
      if (cancelled) return
      setSession(s)
      if (!s) {
        setTop([])
        setStats({ participant_count: 0, total_score: 0, max_combo: 0 })
        setLobbyCount(0)
        return
      }
      offsetRef.current = new Date(s.server_now).getTime() - Date.now()
      const [t, st, lobby] = await Promise.all([
        db.getGameLeaderboard(s.id, 10),
        db.getGameStats(s.id),
        db.getGameLobbyCount(s.id)
      ])
      if (cancelled) return
      setTop(t)
      setStats(st)
      setLobbyCount(lobby)
    }

    const load = async () => {
      try {
        const seq = modeSeqRef.current
        const m = await db.getDisplayMode()
        if (cancelled) return

        // 切换请求仍在路上，或刚写入还没生效：这一帧一律沿用本机选定的画面，避免闪回
        const pending = pendingModeRef.current
        const switching = seq !== modeSeqRef.current || (pending.mode && Date.now() < pending.until)
        if (!switching && pending.mode) {
          pendingModeRef.current = { mode: null, until: 0 }
        }
        const effective = switching ? pending.mode || modeRef.current : m
        setMode(effective)
        modeRef.current = effective

        // 自动截标兜底：每 5 秒触发一次，保证大屏开着时会结算到时间的拍品
        if (Date.now() - lastSettle >= 5000) {
          lastSettle = Date.now()
          db.autoSettleExpiredAuctions().catch(() => {})
        }

        // 弹幕开关 / 速度 / 敏感词版本：每 3 秒
        if (Date.now() - lastDanmakuCfg >= 3000) {
          lastDanmakuCfg = Date.now()
          syncDanmakuConfig()
        }

        if (effective === 'auction') {
          const a = await db.getDisplayAuction()
          if (cancelled) return
          setAuction(a || { mode: 'none' })

          // 任何人出价都提示一次；1.5 秒内多次出价合并成一条，避免现场连续闪动
          const highest = Number(a?.stats?.highest_bid) || 0
          const bidCount = Number(a?.stats?.bid_count) || 0
          const itemId = a?.item?.id || null
          const prev = lastAuctionRef.current
          const added = bidCount - (prev.bidCount || 0)
          // 换拍品时清空合并窗口，避免把上一件拍品的出价算进新拍品
          if (prev.itemId !== itemId) {
            flashRef.current = { startKey: 0, count: 0, points: 0, until: 0 }
            flashClosingRef.current = false
          }
          // 暗标不提示，避免暴露出价节奏
          if (prev.itemId === itemId && added > 0 && !a?.item?.is_sealed) {
            const now = Date.now()
            const f = flashRef.current
            // 已经淡出的旧提示不算合并，重新出现一条新提示，避免“淡出又亮起”的闪烁
            const merging = f.until > now && !flashClosingRef.current
            const startKey = merging ? f.startKey : now
            const count = merging ? f.count + added : added
            // 合并窗口覆盖两轮轮询（真实周期约 1.5 秒），连续出价只累加数字
            flashRef.current = { startKey, count, points: highest, until: now + 3000 }
            flashClosingRef.current = false
            setBidFlash({ key: startKey, count, points: highest, closing: false })
            clearTimeout(flashTimer)
            clearTimeout(flashHideTimer)
            flashTimer = setTimeout(() => {
              flashClosingRef.current = true
              setBidFlash((x) => (x ? { ...x, closing: true } : null))
              flashHideTimer = setTimeout(() => setBidFlash(null), 260)
            }, 3000)
          }
          lastAuctionRef.current = { itemId, highest, bidCount }
        } else if (effective === 'game') {
          await loadGame()
        }
      } catch {
        // 网络抖动时保留上一帧
      } finally {
        if (!cancelled) setLoaded(true)
      }
    }

    let flashTimer = null
    let flashHideTimer = null
    let timer = null
    const schedule = () => {
      timer = setTimeout(async () => {
        await load()
        // 拍卖画面 1 秒刷新，其它画面 1.5 秒，避免空跑请求
        if (!cancelled) schedule()
      }, modeRef.current === 'auction' ? 1000 : 1500)
    }

    load()
    schedule()
    return () => {
      cancelled = true
      clearTimeout(timer)
      clearTimeout(flashTimer)
      clearTimeout(flashHideTimer)
    }
  }, [])

  // 弹幕增量拉取：2 秒一次
  useEffect(() => {
    let cancelled = false

    const loadDanmaku = async () => {
      try {
        const rows = await db.getDanmaku(danmakuAfterRef.current, 50)
        if (cancelled || !rows.length) return
        danmakuAfterRef.current = Number(rows[rows.length - 1].id)
        setDanmakuList((prev) => {
          const map = new Map(prev.map((m) => [m.id, m]))
          rows.forEach((r) => map.set(r.id, r))
          return [...map.values()].sort((a, b) => a.id - b.id).slice(-80)
        })
      } catch {
        // 网络抖动时保留上一帧
      }
    }

    loadDanmaku()
    const timer = setInterval(loadDanmaku, 2000)
    return () => {
      cancelled = true
      clearInterval(timer)
    }
  }, [])

  // 本地秒表，保证倒计时平滑
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 250)
    return () => clearInterval(t)
  }, [])

  // 品牌信息（年份 / 公司名）每 30 秒同步一次，管理员改完大屏无需刷新
  useEffect(() => {
    const t = setInterval(reloadBrand, 30000)
    return () => clearInterval(t)
  }, [reloadBrand])

  const bumpControls = () => {
    setShowControls(true)
    clearTimeout(hideTimerRef.current)
    hideTimerRef.current = setTimeout(() => setShowControls(false), 2500)
  }

  const changeMode = async (next) => {
    if (!employee?.id) return
    // 先同步抬高序号并记录目标画面，轮询里正在返回的旧值就会被忽略
    modeSeqRef.current += 1
    pendingModeRef.current = { mode: next, until: Date.now() + 5000 }
    setMode(next)
    modeRef.current = next
    setModeError('')
    try {
      await db.setDisplayMode(employee.id, next)
      // 写入成功后继续保护 5 秒，覆盖服务端读取延迟
      pendingModeRef.current = { mode: next, until: Date.now() + 5000 }
    } catch (e) {
      pendingModeRef.current = { mode: null, until: 0 }
      setModeError(e.message || '切换失败')
      setTimeout(() => setModeError(''), 3000)
    }
  }

  const toggleFullscreen = () => {
    if (!document.fullscreenElement) {
      document.documentElement.requestFullscreen?.()
    } else {
      document.exitFullscreen?.()
    }
  }

  const DANMAKU_ORDER = ['off', 'top', 'bottom', 'full']
  const DANMAKU_LABEL = { off: '关闭', top: '顶部', bottom: '底部', full: '全屏' }

  const applyDanmaku = async (next) => {
    if (!employee?.id) return
    danmakuModeRef.current = next
    setDanmakuMode(next)
    setModeError('')
    try {
      await db.setDanmakuMode(employee.id, next)
    } catch (e) {
      setModeError(e.message || '弹幕切换失败')
      setTimeout(() => setModeError(''), 3000)
    }
  }

  const cycleDanmaku = () => {
    const next = DANMAKU_ORDER[(DANMAKU_ORDER.indexOf(danmakuModeRef.current) + 1) % DANMAKU_ORDER.length]
    applyDanmaku(next)
  }

  const switchAccount = () => {
    if (!window.confirm('退出当前账号并返回登录页？')) return
    logout()
    navigate('/login')
  }

  useEffect(() => {
    const onMove = (e) => {
      if (e.clientY > window.innerHeight - 110) bumpControls()
    }
    const onTouch = (e) => {
      const y = e.touches?.[0]?.clientY ?? 0
      if (y > window.innerHeight - 150) bumpControls()
    }
    const onKey = (e) => {
      if (e.key === '1') changeMode('game')
      if (e.key === '2') changeMode('auction')
      if (e.key === '3') changeMode('photos')
      if (e.key === '0') changeMode('idle')
      if (e.key === '4') cycleDanmaku()
      if (e.key === '5') applyDanmaku('off')
      if (e.key === '6') applyDanmaku('top')
      if (e.key === '7') applyDanmaku('bottom')
      if (e.key === '8') applyDanmaku('full')
      if (e.key === 'f' || e.key === 'F') toggleFullscreen()
    }
    window.addEventListener('mousemove', onMove)
    window.addEventListener('touchstart', onTouch)
    window.addEventListener('keydown', onKey)
    return () => {
      clearTimeout(hideTimerRef.current)
      window.removeEventListener('mousemove', onMove)
      window.removeEventListener('touchstart', onTouch)
      window.removeEventListener('keydown', onKey)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [employee?.id])

  const serverNow = now + offsetRef.current
  const gameRemaining =
    session && session.status === 'running' && session.end_at
      ? Math.max(0, Math.ceil((new Date(session.end_at).getTime() - serverNow) / 1000))
      : 0
  const gameReady =
    session && session.status === 'running' && session.start_at
      ? Math.max(0, Math.ceil((new Date(session.start_at).getTime() - serverNow) / 1000))
      : 0
  const item = auction?.item
  const itemRemaining =
    item && auction.mode === 'active' && item.end_time
      ? Math.max(0, Math.ceil((new Date(item.end_time).getTime() - serverNow) / 1000))
      : 0
  const maxScore = Math.max(1, top[0]?.score || 0)
  // 角标：公司全称放大（投到 LED 要能看清），年份尾牙降为小字
  const brandYearText = brandText({ year: brand?.year }, '尾牙')
  const joinUrl = typeof window !== 'undefined' ? `${window.location.origin}${import.meta.env.BASE_URL}` : ''
  const danmakuCompact =
    (mode === 'auction' && auction?.mode === 'settled') ||
    (mode === 'game' && session?.status === 'settled')

  const theme =
    mode === 'game'
      ? 'radial-gradient(circle at 16% 0%, rgba(160,32,32,.45) 0%, rgba(23,18,14,0) 60%), #17120E'
      : mode === 'auction'
        ? 'radial-gradient(circle at 50% 0%, rgba(255,171,64,.18) 0%, rgba(23,18,14,0) 55%), #17120E'
        : mode === 'photos'
          ? '#121014'
          : 'radial-gradient(circle at 50% 10%, rgba(130,36,36,.38) 0%, rgba(23,18,14,0) 60%), #17120E'

  return (
    <div className="dp-root" style={{ background: theme }}>
      <style>{`
        .dp-root {
          height: 100vh;
          min-height: 0;
          display: flex;
          flex-direction: column;
          box-sizing: border-box;
          padding: 2.2vh 3vw;
          color: #fff;
          overflow: hidden;
          font-family: inherit;
          transition: background .5s ease;
        }
        @keyframes dpPulse {
          0%, 100% { transform: scale(1); }
          50% { transform: scale(1.13); }
        }
        @keyframes dpBlink {
          50% { opacity: .22; }
        }
        @keyframes dpSlideIn {
          from { transform: translateY(10px); opacity: 0; }
          to { transform: translateY(0); opacity: 1; }
        }
        @keyframes dpConfettiFall {
          0% { transform: translate3d(0, -16vh, 0) rotate(0deg); opacity: 0; }
          8% { opacity: 1; }
          100% { transform: translate3d(0, 112vh, 0) rotate(760deg); opacity: .95; }
        }
        .dp-header {
          display: flex;
          justify-content: space-between;
          align-items: flex-end;
          gap: 16px;
          margin-bottom: 1.6vh;
        }
        .dp-brand {
          font-size: clamp(22px, 1.9vw, 38px);
          font-weight: 900;
          letter-spacing: 1px;
          color: #FFD166;
          margin-bottom: .8vh;
        }
        .dp-brand .brand-year {
          font-size: .55em;
          font-weight: 700;
          letter-spacing: 1px;
          color: rgba(255, 209, 102, .75);
        }
        .dp-title {
          font-size: clamp(24px, 2.2vw, 38px);
          font-weight: 900;
          line-height: 1.2;
          letter-spacing: 1px;
          color: rgba(255, 255, 255, .95);
          text-align: right;
        }
        .dp-clock {
          font-size: clamp(20px, 2vw, 34px);
          font-weight: 800;
          font-variant-numeric: tabular-nums;
        }
        .dp-scene {
          flex: 1;
          min-height: 0;
          animation: dp-fade .38s ease-out;
          display: flex;
          flex-direction: column;
        }
        /* 有人出价时的提示：只做透明度淡入淡出，位置与宽度固定，避免现场看到抖动 */
        @keyframes dp-bid-in {
          from { opacity: 0; }
          to { opacity: 1; }
        }
        .dp-bid-flash {
          position: fixed;
          top: 6vh;
          left: 50%;
          transform: translateX(-50%);
          z-index: 60;
          min-width: 34vw;
          padding: .8vh 1.6vw;
          border-radius: 999px;
          background: linear-gradient(135deg, #FF8F1F, #E63946);
          color: #fff;
          font-weight: 800;
          font-size: clamp(16px, 1.5vw, 32px);
          letter-spacing: .05em;
          font-variant-numeric: tabular-nums;
          text-align: center;
          box-shadow: 0 12px 34px rgba(230, 57, 70, .38);
          animation: dp-bid-in .15s ease-out;
          transition: opacity .24s ease;
          pointer-events: none;
          white-space: nowrap;
        }
        .dp-bid-flash.closing {
          opacity: 0;
        }
        .dp-card {
          background: #241C16;
          border: 1px solid rgba(255,255,255,.16);
          box-shadow: 0 10px 30px rgba(0,0,0,.28);
          border-radius: 20px;
          padding: 1.8vh 1.6vw;
          box-sizing: border-box;
          display: flex;
          flex-direction: column;
          min-height: 0;
        }
        .dp-row {
          display: flex;
          align-items: center;
          gap: .8vw;
          padding: .45vh 1vw;
          border-radius: 12px;
          background: rgba(255,255,255,.06);
          border: 1px solid rgba(255,255,255,.05);
          box-sizing: border-box;
        }
        .dp-stat {
          background: rgba(0,0,0,.18);
          border-radius: 12px;
          padding: 1.1vh .8vw;
          text-align: center;
          box-sizing: border-box;
        }
        .dp-bar {
          height: 100%;
          border-radius: 999px;
          background: linear-gradient(90deg, #FF8F1F, #FFD166);
          transition: width .3s ease-out;
        }
        .dp-two-col {
          display: grid;
          grid-template-columns: 1.1fr .9fr;
          gap: 1.5vw;
          flex: 1;
          min-height: 0;
        }
        .dp-auction {
          display: grid;
          grid-template-columns: 1fr 1fr;
          gap: 1.8vw;
          flex: 1;
          min-height: 0;
          align-items: center;
        }
        .dp-controls {
          position: fixed;
          left: 50%;
          bottom: 4vh;
          transform: translateX(-50%);
          display: flex;
          align-items: center;
          gap: 8px;
          padding: 10px 14px;
          border-radius: 999px;
          background: rgba(15,8,8,.72);
          border: 1px solid rgba(255,255,255,.14);
          backdrop-filter: blur(10px);
          transition: opacity .25s ease, transform .25s ease;
          z-index: 20;
        }
        .dp-controls.hidden {
          opacity: 0;
          pointer-events: none;
          transform: translateX(-50%) translateY(10px);
        }
        .dp-cbtn {
          border: none;
          border-radius: 999px;
          padding: 8px 16px;
          font-size: clamp(11px, .95vw, 15px);
          font-weight: 700;
          cursor: pointer;
          background: rgba(255,255,255,.1);
          color: rgba(255,255,255,.75);
          font-family: inherit;
          white-space: nowrap;
        }
        .dp-cbtn.active {
          background: #C2410C;
          color: #fff;
        }
        .dp-cbtn.ghost {
          background: transparent;
          border: 1px solid rgba(255,255,255,.18);
        }
        .dm-layer {
          position: fixed;
          inset: 0;
          pointer-events: none;
          overflow: hidden;
          z-index: 15;
        }
        .dm-item {
          position: absolute;
          left: 100%;
          white-space: nowrap;
          padding: .5vh 1.1vw;
          border-radius: 999px;
          background: rgba(0,0,0,.34);
          border: 1px solid rgba(255,255,255,.13);
          backdrop-filter: blur(4px);
          font-size: clamp(15px, 1.45vw, 30px);
          font-weight: 700;
          color: #fff;
          text-shadow: 0 1px 6px rgba(0,0,0,.7);
          animation-name: dm-scroll;
          animation-timing-function: linear;
          animation-fill-mode: forwards;
          will-change: transform;
        }
        .dm-sender {
          color: #FFD166;
        }
        .dm-item.highlight {
          background: linear-gradient(135deg, rgba(255,209,102,.95), rgba(255,143,31,.92));
          border-color: rgba(255,255,255,.72);
          color: #3A1600;
          text-shadow: none;
          box-shadow: 0 6px 26px rgba(255,143,31,.35);
        }
        .dm-item.highlight .dm-sender {
          color: #7A2E00;
        }
        .dm-badge {
          margin-right: .35em;
        }
        @keyframes dm-scroll {
          from { transform: translateX(0); }
          to { transform: translateX(calc(-100vw - 100%)); }
        }
        @keyframes dp-fade {
          from { opacity: 0; transform: translateY(6px); }
          to { opacity: 1; transform: translateY(0); }
        }
        @keyframes dp-pop {
          0% { transform: scale(.7); opacity: 0; }
          65% { transform: scale(1.05); opacity: 1; }
          100% { transform: scale(1); opacity: 1; }
        }
        @media (max-width: 900px) {
          .dp-root { overflow: auto; height: auto; min-height: 100vh; }
          .dp-scene { height: auto; flex: none; min-height: 80vh; }
          .dp-two-col, .dp-auction { grid-template-columns: 1fr; }
          .dp-auction-live { grid-template-columns: 1fr !important; gap: 2vh !important; }
          .dp-auction-live > div:first-child { min-height: 32vh; }
        }
      `}</style>

      <div className="dp-header">
        {mode !== 'idle' && (
          <div className="dp-brand">
            {brand?.company ? (
              <>
                {brand.company}
                <span className="brand-year"> · {brandYearText}</span>
              </>
            ) : (
              brandYearText
            )}
          </div>
        )}
        {mode !== 'idle' && (
          <div className="dp-title">
            {mode === 'game' ? '数钱大作战' : mode === 'auction' ? '积分拍卖' : mode === 'photos' ? '照片墙' : '现场大屏'}
          </div>
        )}
      </div>

      {!loaded && (
        <div style={{ marginTop: '25vh', textAlign: 'center', opacity: 0.5 }}>正在连接现场数据…</div>
      )}

      {loaded && (
        <div className="dp-scene" key={mode}>
          {mode === 'idle' && <IdleScene brand={brand} />}
          {mode === 'game' && (
            <GameScene
              session={session}
              top={top}
              stats={stats}
              lobbyCount={lobbyCount}
              maxScore={maxScore}
              remaining={gameRemaining}
              ready={gameReady}
              joinUrl={joinUrl}
            />
          )}
          {mode === 'auction' && (
            <AuctionScene auction={auction} remaining={itemRemaining} />
          )}
          {mode === 'photos' && <PhotoWall />}
        </div>
      )}

      {mode === 'auction' && bidFlash && (
        <div className={`dp-bid-flash ${bidFlash.closing ? 'closing' : ''}`} key={bidFlash.key}>
          {'🔔 '}
          <span style={{ display: 'inline-block', minWidth: '5.4em', textAlign: 'center' }}>
            {bidFlash.count > 1 ? `${bidFlash.count} 次新出价` : '有人出价'}
          </span>
          {bidFlash.points > 0 && (
            <span>
              {' · 最高 '}
              <span style={{ display: 'inline-block', minWidth: '3.4em', textAlign: 'right' }}>
                {fmt(bidFlash.points)}
              </span>
              {' 分'}
            </span>
          )}
        </div>
      )}

      <DanmakuLayer
        mode={danmakuMode}
        messages={danmakuList}
        config={danmakuConfig}
        compact={danmakuCompact}
      />

      <div className={`dp-controls ${showControls ? '' : 'hidden'}`}>
        <span style={{ fontSize: 11, opacity: .45, marginRight: 4 }}>大屏画面</span>
        <button className={`dp-cbtn ${mode === 'idle' ? 'active' : ''}`} onClick={() => changeMode('idle')}>待机</button>
        <button className={`dp-cbtn ${mode === 'game' ? 'active' : ''}`} onClick={() => changeMode('game')}>游戏</button>
        <button className={`dp-cbtn ${mode === 'auction' ? 'active' : ''}`} onClick={() => changeMode('auction')}>拍卖</button>
        <button className={`dp-cbtn ${mode === 'photos' ? 'active' : ''}`} onClick={() => changeMode('photos')}>照片墙</button>
        <button className="dp-cbtn ghost" onClick={cycleDanmaku} title="快捷键：4 循环切换 / 5 关闭 / 6 顶部 / 7 底部 / 8 全屏">弹幕：{DANMAKU_LABEL[danmakuMode]}</button>
        <button className="dp-cbtn ghost" onClick={toggleFullscreen}>全屏</button>
        <button className="dp-cbtn ghost" onClick={switchAccount}>切换账号</button>
      </div>

      {modeError && (
        <div style={{ position: 'fixed', left: '50%', bottom: '11vh', transform: 'translateX(-50%)', background: 'rgba(200,40,40,.9)', padding: '8px 14px', borderRadius: 8, fontSize: 12, zIndex: 30 }}>
          {modeError}
        </div>
      )}
    </div>
  )
}

const DM_LAYOUTS = {
  full: { lanes: 15, start: 7, end: 90, count: 28 },
  top: { lanes: 9, start: 7, end: 40, count: 15 },
  bottom: { lanes: 9, start: 57, end: 84, count: 15 }
}

function DanmakuLayer({ mode, messages, config, compact }) {
  const speed = Math.min(1.5, Math.max(0.6, Number(config?.speed) || 1))
  const density = Math.min(1.6, Math.max(0.5, Number(config?.density) || 1))
  const base = DM_LAYOUTS[mode] || null
  const lanes = base ? Math.max(3, Math.min(24, Math.round(base.lanes * density))) : 0
  const count = base
    ? Math.max(3, Math.min(40, Math.round((compact ? Math.min(6, base.count) : base.count) * density)))
    : 0

  const storeRef = useRef({ key: '', map: new Map(), laneReady: [] })

  const items = useMemo(() => {
    if (!base) return []
    const key = `${mode}|${compact ? 1 : 0}|${speed}|${density}`
    const store = storeRef.current
    if (store.key !== key) {
      store.key = key
      store.map = new Map()
      store.laneReady = new Array(lanes).fill(0)
    }

    const visible = messages.slice(-count)
    const ids = new Set(visible.map((m) => m.id))
    for (const id of store.map.keys()) {
      if (!ids.has(id)) store.map.delete(id)
    }

    const now = performance.now()
    const vw = typeof window !== 'undefined' ? window.innerWidth : 1920
    const fontPx = Math.max(15, vw * 0.0145)

    for (const m of visible) {
      if (store.map.has(m.id)) continue
      const chars = Array.from(m.content || '').length
      const width = 70 + chars * fontPx * 0.95
      const duration = (16 + Math.min(12, chars * 0.35)) / speed
      const pxPerMs = (vw + width) / (duration * 1000)

      let lane = 0
      for (let i = 1; i < store.laneReady.length; i++) {
        if (store.laneReady[i] < store.laneReady[lane]) lane = i
      }

      const startAt = Math.max(now, store.laneReady[lane])
      store.map.set(m.id, {
        lane,
        delay: Math.max(0, (startAt - now) / 1000),
        duration
      })
      store.laneReady[lane] = startAt + (width + 60) / pxPerMs
    }

    return visible.map((m) => ({ m, a: store.map.get(m.id) }))
  }, [mode, messages, config, compact, base, lanes, count, speed, density])

  if (!base || items.length === 0) return null

  const gap = (base.end - base.start) / Math.max(1, lanes - 1)

  return (
    <div className="dm-layer" key={storeRef.current.key}>
      {items.map(({ m, a }) => {
        const chars = Array.from(m.content || '').length
        const scale = chars >= 35 ? 0.72 : chars >= 25 ? 0.85 : 1
        return (
          <div
            key={`${m.id}-${storeRef.current.key}`}
            className={`dm-item${m.is_highlight ? ' highlight' : ''}`}
            style={{
              top: `${base.start + a.lane * gap}%`,
              animationDuration: `${a.duration}s`,
              animationDelay: `${a.delay}s`,
              fontSize: `clamp(${Math.round(15 * scale)}px, ${(1.45 * scale).toFixed(2)}vw, ${Math.round(30 * scale)}px)`
            }}
          >
            {m.is_highlight ? <span className="dm-badge">📢</span> : null}
            <span className="dm-sender">{m.name}：</span>{m.content}
          </div>
        )
      })}
    </div>
  )
}

function IdleScene({ brand }) {
  return (
    <div style={{ flex: 1, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', textAlign: 'center', transform: 'translateY(-3vh)' }}>
      <div style={{ fontSize: 'clamp(60px,9vw,150px)', lineHeight: 1, marginBottom: '2.8vh' }}>🎊</div>
      {brand?.company ? (
        <>
          <div
            style={{
              fontSize: 'clamp(36px,4vw,68px)',
              fontWeight: 900,
              lineHeight: 1.25,
              letterSpacing: 2,
              color: '#FFD166',
              maxWidth: '88vw'
            }}
          >
            {brand.company}
          </div>
          <div
            style={{
              fontSize: 'clamp(36px,4vw,68px)',
              fontWeight: 900,
              lineHeight: 1.25,
              letterSpacing: 4,
              color: 'rgba(255,209,102,.92)',
              marginTop: '1.8vh'
            }}
          >
            {brandText({ year: brand?.year }, '尾牙')}
          </div>
        </>
      ) : (
        <div style={{ fontSize: 'clamp(34px,5vw,90px)', fontWeight: 900, letterSpacing: 6, color: '#FFD166' }}>
          {brandText({ year: brand?.year }, '尾牙')}
        </div>
      )}
      <div
        style={{
          fontSize: 'clamp(16px,1.8vw,32px)',
          fontWeight: 800,
          color: 'rgba(255,255,255,.82)',
          marginTop: '2.2vh',
          letterSpacing: 8
        }}
      >
        现 场 大 屏
      </div>
    </div>
  )
}

function GameScene({ session, top, stats, lobbyCount, maxScore, remaining, ready, joinUrl }) {
  const nTop = (top || []).length || 1
  const rankScale = nTop <= 3 ? 1.4 : nTop <= 5 ? 1.25 : nTop <= 8 ? 1.1 : 1
  const rankF = (min, pref, max) =>
    `clamp(${Math.round(min * rankScale)}px, ${(pref * rankScale).toFixed(2)}vw, ${Math.round(max * rankScale)}px)`
  if (!session || session.status === 'cancelled') {
    return (
      <div className="dp-card" style={{ flex: 1, alignItems: 'center', justifyContent: 'center', textAlign: 'center' }}>
        <div style={{ fontSize: 'clamp(50px,7vw,100px)', marginBottom: 16 }}>💴</div>
        <div style={{ fontSize: 'clamp(18px,1.8vw,32px)', color: 'rgba(255,255,255,.78)' }}>
          {session ? '本局已取消，等待主持人发起下一局' : '等待主持人发起数钱大作战'}
        </div>
      </div>
    )
  }

  if (session.status === 'waiting') {
    return (
      <div className="dp-two-col">
        <div className="dp-card" style={{ alignItems: 'center', justifyContent: 'center', textAlign: 'center' }}>
          <div style={{ fontSize: 'clamp(14px,1.2vw,20px)', color: 'rgba(255,255,255,.72)', letterSpacing: 3 }}>
            已进入等待
          </div>
          <div
            style={{
              fontSize: 'clamp(80px,11vw,190px)',
              fontWeight: 900,
              color: '#FFD166',
              lineHeight: 1,
              fontVariantNumeric: 'tabular-nums',
              animation: 'dp-pop .5s ease-out'
            }}
          >
            {lobbyCount}
          </div>
          <div style={{ fontSize: 'clamp(14px,1.3vw,22px)', color: 'rgba(255,255,255,.78)', marginTop: 6 }}>
            人已打开手机等待开局
          </div>
          <div style={{ marginTop: '2.4vh', fontSize: 'clamp(12px,1.05vw,17px)', color: 'rgba(255,255,255,.60)', lineHeight: 1.8 }}>
            本局 {session.duration_seconds} 秒 · 数钱金额仅用于排名<br />
            结束后按名次发放积分，金额不兑换积分
          </div>
        </div>

        <div className="dp-card" style={{ alignItems: 'center', justifyContent: 'center', textAlign: 'center' }}>
          <div style={{ background: '#fff', padding: 14, borderRadius: 16, lineHeight: 0 }}>
            <QRCodeSVG value={joinUrl} size={220} level="M" />
          </div>
          <div style={{ fontSize: 'clamp(15px,1.3vw,22px)', fontWeight: 800, marginTop: 16 }}>
            扫码进入数钱大作战
          </div>
          <div style={{ fontSize: 'clamp(11px,.95vw,15px)', color: 'rgba(255,255,255,.60)', marginTop: 6 }}>
            请保持页面打开，倒计时开始后自动进入
          </div>
        </div>
      </div>
    )
  }

  return (
    <div className="dp-card" style={{ flex: 1 }}>
      <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: 16, flexWrap: 'wrap' }}>
        <div>
          <div style={{ fontSize: 'clamp(13px,1.1vw,18px)', color: 'rgba(255,255,255,.72)', letterSpacing: 2 }}>
            {session.title ? `${session.title} · ` : ''}
            {session.status === 'settled' ? '最终排名 · 获得积分' : ready > 0 ? '全员准备' : '距离结束'}
          </div>
          <div
            style={{
              fontSize: 'clamp(36px,5.2vw,84px)',
              fontWeight: 900,
              lineHeight: 1,
              fontVariantNumeric: 'tabular-nums',
              color: session.status === 'settled' ? '#7CE0D3' : ready > 0 ? '#FFD166' : remaining <= 10 ? '#FF7A7A' : '#FFD166'
            }}
          >
            {session.status === 'settled' ? '已结算' : ready > 0 ? `${ready}` : remaining > 0 ? `${remaining}s` : '时间到'}
          </div>
        </div>

        <div style={{ display: 'flex', gap: '1vw', flexWrap: 'wrap', justifyContent: 'flex-end' }}>
          <MiniStat large label="参与人数" value={fmt(stats.participant_count)} />
          <MiniStat large label="最高连击" value={`x${fmt(stats.max_combo)}`} />
        </div>
      </div>

      <div style={{ display: 'flex', flexDirection: 'column', gap: `${0.4 * rankScale}vh`, marginTop: '1vh', flex: 1, minHeight: 0, overflow: 'hidden' }}>
        {top.map((p, i) => (
          <div
            key={p.employee_id}
            className="dp-row"
            style={{
              padding: `${0.45 * rankScale}vh 1vw`,
              background: i === 0 ? 'linear-gradient(90deg, rgba(255,209,102,.22), rgba(255,209,102,.03))' : undefined,
              border: i === 0 ? '1px solid rgba(255,209,102,.4)' : undefined
            }}
          >
            <div style={{ width: 'clamp(30px,2.6vw,46px)', textAlign: 'center', fontWeight: 900, fontSize: rankF(16, 1.5, 26), color: i < 3 ? '#FFD166' : 'rgba(255,255,255,.62)' }}>
              {p.rank_no}
            </div>
            <div style={{ width: 'clamp(130px,11vw,200px)', overflow: 'hidden' }}>
              <div style={{ fontSize: rankF(16, 1.5, 26), fontWeight: 700, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{p.name}</div>
              <div style={{ fontSize: rankF(10, 0.8, 13), opacity: 0.45 }}>{p.department || '—'}</div>
            </div>
            <div style={{ flex: 1, height: 'clamp(9px,1vh,16px)', background: 'rgba(255,255,255,.07)', borderRadius: 999 }}>
              <div className="dp-bar" style={{ width: `${(p.score / maxScore) * 100}%` }} />
            </div>
            <div style={{ width: 'clamp(120px,10vw,200px)', textAlign: 'right', fontVariantNumeric: 'tabular-nums' }}>
              {session.status === 'settled' ? (
                <>
                  <div style={{ fontSize: rankF(20, 2, 36), fontWeight: 900, color: '#7CE0D3', lineHeight: 1.1 }}>
                    +{fmt(p.reward_points)} 分
                  </div>
                  <div style={{ fontSize: rankF(11, 0.9, 15), color: 'rgba(255,255,255,.60)', marginTop: 2 }}>
                    ¥{fmt(p.score)}
                  </div>
                </>
              ) : (
                <div style={{ fontSize: rankF(16, 1.6, 28), fontWeight: 900, color: '#FFD166' }}>
                  ¥{fmt(p.score)}
                </div>
              )}
            </div>
          </div>
        ))}
        {top.length === 0 && (
          <div style={{ flex: 1, display: 'flex', alignItems: 'center', justifyContent: 'center', color: 'rgba(255,255,255,.4)', fontSize: 'clamp(14px,1.2vw,20px)' }}>
            {session.status === 'running' ? '还没有人提交成绩' : '本局暂无成绩'}
          </div>
        )}
      </div>

      {session.status === 'running' && remaining <= 0 && (
        <div style={{ marginTop: '1vh', textAlign: 'center', color: '#FFD166', fontWeight: 800, fontSize: 'clamp(14px,1.3vw,22px)' }}>
          时间到 · 等待主持人结算发奖
        </div>
      )}
      {session.status === 'settled' && (
        <div style={{ marginTop: '1vh', textAlign: 'center', color: 'rgba(255,255,255,.78)', fontSize: 'clamp(13px,1.1vw,18px)' }}>
          本局已结算 · 奖励积分已发放到员工积分
        </div>
      )}
      <div style={{ marginTop: '.5vh', textAlign: 'center', color: 'rgba(255,255,255,.35)', fontSize: 'clamp(10px,.9vw,14px)' }}>
        {session.status === 'settled'
          ? '最终排名以积分奖励为主，数钱金额仅作参考'
          : '数钱金额仅用于排名，不兑换积分 · 积分奖励按名次发放'}
      </div>
    </div>
  )
}

function AuctionScene({ auction, remaining }) {
  const item = auction?.item
  const { ensure, tone } = useAudioCue()
  const settledKeyRef = useRef(null)
  const beepRef = useRef(-1)
  const [burst, setBurst] = useState(0)

  // 浏览器要求先有用户交互才允许播放声音：首次点击/按键时解锁
  useEffect(() => {
    const unlock = () => ensure()
    window.addEventListener('pointerdown', unlock, { once: true })
    window.addEventListener('keydown', unlock, { once: true })
    return () => {
      window.removeEventListener('pointerdown', unlock)
      window.removeEventListener('keydown', unlock)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const urgent = auction?.mode === 'active' && item?.auto_settle && remaining > 0 && remaining <= 10

  // 最后 10 秒：每秒一次心跳音
  useEffect(() => {
    if (!urgent) return
    if (beepRef.current === remaining) return
    beepRef.current = remaining
    tone(74, 0.16, { type: 'sine', gain: 0.34 })
    tone(52, 0.2, { type: 'sine', gain: 0.3, delay: 0.16 })
  }, [urgent, remaining])

  // 结标瞬间：撒花 + 三连上扬音，同一拍品只触发一次
  useEffect(() => {
    if (auction?.mode !== 'settled' || !auction?.item?.id) return
    const key = `${auction.item.id}|${auction.item.settled_at || ''}`
    if (settledKeyRef.current === key) return
    settledKeyRef.current = key
    setBurst((n) => n + 1)
    tone(523, 0.16, { type: 'triangle', gain: 0.36 })
    tone(659, 0.16, { type: 'triangle', gain: 0.36, delay: 0.14 })
    tone(784, 0.34, { type: 'triangle', gain: 0.36, delay: 0.28 })
  }, [auction?.mode, auction?.item?.id, auction?.item?.settled_at])

  if (!item) {
    return (
      <div className="dp-card" style={{ flex: 1, alignItems: 'center', justifyContent: 'center', textAlign: 'center' }}>
        <div style={{ fontSize: 'clamp(50px,7vw,100px)', marginBottom: 16 }}>🔨</div>
        <div style={{ fontSize: 'clamp(18px,1.8vw,32px)', color: 'rgba(255,255,255,.72)' }}>
          等待上架拍品
        </div>
      </div>
    )
  }

  if (auction.mode === 'settled') {
    return (
      <div className="dp-card" style={{ flex: 1, padding: '2.6vh 2.2vw', position: 'relative', overflow: 'hidden' }}>
        {burst > 0 && <ConfettiBurst seed={burst} />}
        <div
          className="dp-auction-live"
          style={{
            display: 'grid',
            gridTemplateColumns: '0.85fr 1.15fr',
            gap: '2.4vw',
            flex: 1,
            minHeight: 0,
            alignItems: 'stretch'
          }}
        >
          {/* 左：物品名称 + 图片 */}
          <div
            style={{
              minHeight: 0,
              display: 'flex',
              flexDirection: 'column',
              alignItems: 'center',
              justifyContent: 'center',
              gap: '2vh',
              padding: '2vh',
              boxSizing: 'border-box',
              textAlign: 'center'
            }}
          >
            {item.seq != null && (
              <div style={{ fontSize: 'clamp(18px,1.8vw,30px)', fontWeight: 700, color: '#FFD166', letterSpacing: 3, marginBottom: '1.2vh' }}>
                第 {item.seq} 件
              </div>
            )}
            <div
              style={{
                fontSize: 'clamp(36px,4.2vw,78px)',
                fontWeight: 900,
                lineHeight: 1.1,
                maxWidth: '100%',
                overflow: 'hidden',
                display: '-webkit-box',
                WebkitLineClamp: 2,
                WebkitBoxOrient: 'vertical',
                wordBreak: 'break-word',
                color: '#fff'
              }}
            >
              {item.item_name}
            </div>
            {item.image_url ? (
              <img
                src={item.image_url}
                alt={item.item_name}
                style={{
                  maxHeight: '70vh',
                  maxWidth: '100%',
                  borderRadius: 20,
                  objectFit: 'contain',
                  boxShadow: '0 20px 60px rgba(0,0,0,.35)'
                }}
              />
            ) : (
              <div style={{ fontSize: 'clamp(110px,13vw,210px)', lineHeight: 1 }}>🎁</div>
            )}
          </div>

          {/* 右：得标资讯 + 统计 */}
          <div style={{ minWidth: 0, display: 'flex', flexDirection: 'column', justifyContent: 'center' }}>
            {auction.winner ? (
              <>
                <div style={{ display: 'flex', alignItems: 'baseline', gap: '1.1vw', flexWrap: 'wrap' }}>
                  <span style={{ fontSize: 'clamp(20px,1.8vw,34px)', fontWeight: 700, color: 'rgba(255,255,255,.82)', letterSpacing: 2, whiteSpace: 'nowrap' }}>
                    {item.is_trial ? '🧪 试拍 · ' : ''}得标者：
                  </span>
                  <span
                    style={{
                      fontSize: 'clamp(48px,6vw,116px)',
                      fontWeight: 800,
                      color: '#FFD166',
                      lineHeight: 1,
                      maxWidth: '100%',
                      overflow: 'hidden',
                      display: '-webkit-box',
                      WebkitLineClamp: 2,
                      WebkitBoxOrient: 'vertical',
                      wordBreak: 'break-word',
                      animation: 'dp-pop .6s ease-out'
                    }}
                  >
                    {auction.winner.name}
                  </span>
                  <span style={{ fontSize: 'clamp(16px,1.5vw,28px)', color: 'rgba(255,255,255,.68)', letterSpacing: 1, whiteSpace: 'nowrap' }}>
                    {auction.winner.department} · {auction.winner.employee_no}
                  </span>
                </div>
                {Number(auction.stats?.tied_highest_count) > 1 && (
                  <div style={{ fontSize: 'clamp(13px,1.15vw,20px)', color: 'rgba(255,255,255,.78)', marginTop: '1.4vh' }}>
                    同价 {fmt(auction.winner.win_points)} 分 · {fmt(auction.stats.tied_highest_count)} 人并列 · 先出价者得标
                  </div>
                )}
                {item.is_trial && (
                  <div
                    style={{
                      display: 'inline-flex',
                      alignSelf: 'flex-start',
                      alignItems: 'center',
                      gap: 8,
                      marginTop: '1.8vh',
                      background: 'rgba(42,157,143,.2)',
                      color: '#7CE0D3',
                      border: '1px solid rgba(42,157,143,.55)',
                      borderRadius: 999,
                      padding: '6px 16px',
                      fontSize: 'clamp(13px,1.1vw,19px)',
                      fontWeight: 700,
                      whiteSpace: 'nowrap'
                    }}
                  >
                    🧪 试拍 · 积分不实际扣除
                  </div>
                )}
              </>
            ) : (
              <div style={{ fontSize: 'clamp(26px,3vw,52px)', color: 'rgba(255,255,255,.72)' }}>
                {item.is_trial ? `试拍最高价 ${fmt(auction.stats?.highest_bid)} 分 · 无得标者` : '本件流标（无人出价）'}
              </div>
            )}

            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, minmax(0, 1fr))', gap: '1.4vw', marginTop: '11vh' }}>
              <BigStat label={auction.winner ? '得标价' : '最高价'} value={`${fmt(auction.stats?.highest_bid)} 分`} highlight />
              <BigStat label="出价人数" value={fmt(auction.stats?.bidder_count)} />
              <BigStat label="出价总次数" value={fmt(auction.stats?.bid_count)} />
            </div>
          </div>
        </div>
      </div>
    )
  }

  if (auction.mode === 'next') {
    return (
      <div className="dp-card" style={{ flex: 1, alignItems: 'center', justifyContent: 'center', textAlign: 'center' }}>
        <div style={{ fontSize: 'clamp(12px,1vw,16px)', color: 'rgba(255,255,255,.60)', letterSpacing: 4 }}>
          下一件拍品
        </div>
        {item.seq != null && (
          <div style={{ fontSize: 'clamp(16px,1.5vw,26px)', fontWeight: 700, color: 'rgba(255,209,102,.85)', letterSpacing: 3, marginTop: 10 }}>
            第 {item.seq} 件
          </div>
        )}
        <div style={{ fontSize: 'clamp(36px,5vw,90px)', fontWeight: 900, color: '#FFD166', marginTop: 10 }}>
          {item.item_name}
        </div>
        <div style={{ fontSize: 'clamp(14px,1.3vw,22px)', color: 'rgba(255,255,255,.72)', marginTop: 12 }}>
          起标 {fmt(item.base_points)} 分 · 开始时间 {fmtTime(item.start_time)}
        </div>
      </div>
    )
  }

  return (
    <div className="dp-card" style={{ flex: 1, padding: '2.6vh 2.2vw' }}>
      <div
        className="dp-auction-live"
        style={{
          display: 'grid',
          gridTemplateColumns: '0.82fr 1.18fr',
          gap: '2vw',
          flex: 1,
          minHeight: 0,
          alignItems: 'stretch'
        }}
      >
        {/* 拍品图 */}
        <div
          style={{
            position: 'relative',
            minHeight: 0,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            padding: '2vh',
            boxSizing: 'border-box'
          }}
        >
          <div
            style={{
              position: 'absolute',
              width: '62%',
              height: '62%',
              borderRadius: '50%',
              background: 'rgba(255,209,102,.10)',
              filter: 'blur(70px)'
            }}
          />
          <div
            style={{
              position: 'absolute',
              width: 'min(340px, 68%)',
              aspectRatio: '1',
              borderRadius: '50%',
              border: '1px solid rgba(255,209,102,.13)',
              background: 'radial-gradient(circle, rgba(255,209,102,.07), rgba(255,209,102,0) 68%)',
              boxShadow: '0 0 90px rgba(255,209,102,.08)'
            }}
          />
          {item.image_url ? (
            <img
              src={item.image_url}
              alt={item.item_name}
              style={{
                position: 'relative',
                maxHeight: '56vh',
                maxWidth: '100%',
                borderRadius: 24,
                objectFit: 'contain',
                boxShadow: '0 20px 60px rgba(0,0,0,.35)'
              }}
            />
          ) : (
            <div style={{ position: 'relative', display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 12 }}>
              <div style={{ fontSize: 'clamp(120px,14vw,230px)', lineHeight: 1 }}>🎁</div>
              <div style={{ fontSize: 'clamp(12px,1.05vw,17px)', letterSpacing: 6, color: 'rgba(255,255,255,.32)' }}>
                神秘拍品
              </div>
            </div>
          )}
        </div>

        {/* 拍品信息 */}
        <div style={{ minWidth: 0, display: 'flex', flexDirection: 'column', justifyContent: 'center' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '1.2vw', flexWrap: 'wrap', marginBottom: '1.4vh' }}>
            <div style={{ fontSize: 'clamp(42px,5.4vw,104px)', fontWeight: 900, lineHeight: 1.05, wordBreak: 'break-word', minWidth: 0 }}>
              {item.item_name}
            </div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
              {item.seq != null && (
                <span style={{ background: 'rgba(255,209,102,.16)', color: '#FFD166', border: '1px solid rgba(255,209,102,.5)', borderRadius: 999, padding: '6px 18px', fontSize: 'clamp(16px,1.5vw,26px)', fontWeight: 900, whiteSpace: 'nowrap' }}>
                  第 {item.seq} 件
                </span>
              )}
              <span
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: 8,
                  background: 'rgba(255,122,122,.16)',
                  color: '#FF7A7A',
                  border: '1px solid rgba(255,122,122,.55)',
                  borderRadius: 999,
                  padding: '6px 18px',
                  fontSize: 'clamp(16px,1.5vw,26px)',
                  fontWeight: 900,
                  whiteSpace: 'nowrap'
                }}
              >
                <span style={{ width: 10, height: 10, borderRadius: '50%', background: '#FF7A7A', display: 'inline-block' }} />
                拍卖进行中
              </span>
              {item.is_trial && (
                <span style={{ background: 'rgba(42,157,143,.2)', color: '#7CE0D3', border: '1px solid rgba(42,157,143,.55)', borderRadius: 999, padding: '5px 16px', fontSize: 'clamp(14px,1.2vw,22px)', fontWeight: 900, whiteSpace: 'nowrap' }}>
                  🧪 试拍
                </span>
              )}
              {item.is_sealed && (
                <span style={{ background: 'rgba(124,58,237,.22)', color: '#D8B4FE', border: '1px solid rgba(124,58,237,.6)', borderRadius: 999, padding: '5px 16px', fontSize: 'clamp(14px,1.2vw,22px)', fontWeight: 900, whiteSpace: 'nowrap' }}>
                  🔒 暗标
                </span>
              )}
            </div>
          </div>

          <div style={{ fontSize: 'clamp(17px,1.35vw,26px)', color: 'rgba(255,255,255,.62)' }}>
            起标 {fmt(item.base_points)} 分
            {!item.is_sealed && !item.is_trial && item.deposit > 0 && (
              <span style={{ color: '#FFD166', fontWeight: 700, marginLeft: '0.6vw' }}>
                · ❤️ {item.want_count || 0} 人想要
              </span>
            )}
            {item.description ? ` · ${item.description}` : ''}
            {!item.auto_settle && item.end_time ? ` · 结束时间 ${fmtTime(item.end_time)}` : ''}
          </div>

          <div
            style={{
              height: 1,
              background: 'linear-gradient(90deg, rgba(255,209,102,.5), rgba(255,209,102,.08), transparent)',
              margin: '3vh 0 2.6vh'
            }}
          />

          {item.is_sealed ? (
            <div
              style={{
                background: 'linear-gradient(135deg, rgba(124,58,237,.26), rgba(124,58,237,.06))',
                border: '1px solid rgba(124,58,237,.5)',
                borderRadius: 20,
                padding: '2.2vh 1.6vw',
                textAlign: 'center'
              }}
            >
              <div style={{ fontSize: 'clamp(26px,3vw,56px)', fontWeight: 900, color: '#D8B4FE', letterSpacing: 4 }}>
                🔒 暗标出价中
              </div>
              <div style={{ fontSize: 'clamp(14px,1.2vw,22px)', color: 'rgba(255,255,255,.72)', marginTop: 8 }}>
                已出价 {fmt(auction.stats?.bidder_count)} 人 · 最高价结标后统一揭晓
              </div>
            </div>
          ) : (
            <div
              style={{
                background: 'linear-gradient(135deg, rgba(255,209,102,.18), rgba(255,209,102,.035))',
                border: '1px solid rgba(255,209,102,.38)',
                borderRadius: 20,
                padding: '2.2vh 1.6vw',
                textAlign: 'center'
              }}
            >
              <div style={{ fontSize: 'clamp(16px,1.35vw,24px)', color: 'rgba(255,255,255,.78)', letterSpacing: 2 }}>
                当前最高价
              </div>
              <div
                style={{
                  fontSize: 'clamp(56px,7vw,128px)',
                  fontWeight: 900,
                  color: '#FFD166',
                  lineHeight: 1.05,
                  fontVariantNumeric: 'tabular-nums',
                  whiteSpace: 'nowrap'
                }}
              >
                {auction.stats?.highest_bid ? `${fmt(auction.stats.highest_bid)} 分` : '—'}
              </div>
            </div>
          )}

          <div
            style={{
              display: 'grid',
              gridTemplateColumns: item.auto_settle
                ? (item.is_sealed ? '1fr 1fr' : '1.15fr 1fr 1fr')
                : (item.is_sealed ? '1fr' : '1fr 1fr'),
              gap: '1.4vw',
              marginTop: '2vh'
            }}
          >
            {item.auto_settle && (
              <div
                className="dp-stat"
                style={{
                  minWidth: 0,
                  padding: '1.6vh .8vw',
                  border: urgent ? '1px solid rgba(255,90,90,.8)' : '1px solid rgba(255,255,255,.08)',
                  background: urgent ? 'rgba(255,60,60,.16)' : 'rgba(0,0,0,.18)',
                  transition: 'all .3s ease'
                }}
              >
                <div
                  style={{
                    fontSize: 'clamp(13px,1.05vw,18px)',
                    color: urgent ? '#FFB3B3' : 'rgba(255,255,255,.72)',
                    marginBottom: 6,
                    whiteSpace: 'nowrap',
                    letterSpacing: 1
                  }}
                >
                  {urgent ? '⚡ 即将截标' : '剩余时间'}
                </div>
                <div
                  style={{
                    fontSize: urgent ? 'clamp(40px,4.6vw,90px)' : 'clamp(32px,3.3vw,64px)',
                    fontWeight: 900,
                    color: urgent ? '#FF5C5C' : '#FFD166',
                    lineHeight: 1.05,
                    fontVariantNumeric: 'tabular-nums',
                    whiteSpace: 'nowrap',
                    textShadow: urgent ? '0 0 26px rgba(255,70,70,.8)' : 'none',
                    animation: urgent ? 'dpPulse .9s ease-in-out infinite' : 'none',
                    transition: 'font-size .25s ease, color .25s ease'
                  }}
                >
                  {fmtCountdown(remaining)}
                </div>
              </div>
            )}
            <div className="dp-stat" style={{ minWidth: 0, padding: '1.6vh .8vw', border: '1px solid rgba(255,255,255,.07)', background: 'rgba(0,0,0,.18)' }}>
              <div style={{ fontSize: 'clamp(13px,1.05vw,18px)', color: 'rgba(255,255,255,.72)', marginBottom: 6, whiteSpace: 'nowrap', letterSpacing: 1 }}>
                出价人数
              </div>
              <div style={{ fontSize: 'clamp(32px,3.3vw,64px)', fontWeight: 900, lineHeight: 1.05, fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap' }}>
                {fmt(auction.stats?.bidder_count)}
              </div>
            </div>
            {!item.is_sealed && (
              <div className="dp-stat" style={{ minWidth: 0, padding: '1.6vh .8vw', border: '1px solid rgba(255,255,255,.07)', background: 'rgba(0,0,0,.18)' }}>
                <div style={{ fontSize: 'clamp(13px,1.05vw,18px)', color: 'rgba(255,255,255,.72)', marginBottom: 6, whiteSpace: 'nowrap', letterSpacing: 1 }}>
                  出价总次数
                </div>
                <div style={{ fontSize: 'clamp(32px,3.3vw,64px)', fontWeight: 900, lineHeight: 1.05, fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap' }}>
                  {fmt(auction.stats?.bid_count)}
                </div>
              </div>
            )}
          </div>

          <div style={{ marginTop: '1.6vh', display: 'flex', alignItems: 'center', gap: '0.8vw', flexWrap: 'wrap', minHeight: '3.6vh' }}>
            {item.is_sealed ? (
              <span style={{ fontSize: 'clamp(12px,1vw,16px)', color: 'rgba(255,255,255,.38)' }}>
                暗标进行中 · 结标后统一公布全部出价
              </span>
            ) : auction.recent_bids && auction.recent_bids.length > 0 ? (
              <>
                <span
                  style={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: 6,
                    background: 'rgba(255,92,92,.16)',
                    border: '1px solid rgba(255,92,92,.5)',
                    color: '#FF9A9A',
                    borderRadius: 999,
                    padding: '4px 12px',
                    fontSize: 'clamp(11px,.95vw,15px)',
                    fontWeight: 800,
                    letterSpacing: 1,
                    whiteSpace: 'nowrap'
                  }}
                >
                  <span
                    style={{
                      width: 8,
                      height: 8,
                      borderRadius: '50%',
                      background: '#FF5C5C',
                      display: 'inline-block',
                      animation: 'dpBlink 1s steps(2) infinite'
                    }}
                  />
                  实时出价
                </span>
                {auction.recent_bids.slice(0, 4).map((b, i) => (
                  <span
                    key={`${b.at}-${i}`}
                    style={{
                      display: 'inline-flex',
                      alignItems: 'baseline',
                      gap: 6,
                      background: i === 0 ? 'rgba(255,209,102,.18)' : 'rgba(255,255,255,.06)',
                      border: i === 0 ? '1px solid rgba(255,209,102,.55)' : '1px solid rgba(255,255,255,.12)',
                      borderRadius: 999,
                      padding: '4px 14px',
                      fontSize: 'clamp(12px,1.05vw,17px)',
                      color: i === 0 ? '#FFE7A3' : 'rgba(255,255,255,.62)',
                      fontWeight: i === 0 ? 800 : 600,
                      whiteSpace: 'nowrap',
                      animation: i === 0 ? 'dpSlideIn .5s ease' : 'none'
                    }}
                  >
                    {b.name} 出价{' '}
                    <b style={{ color: i === 0 ? '#FFD166' : 'rgba(255,255,255,.85)', fontVariantNumeric: 'tabular-nums' }}>
                      {fmt(b.points)}
                    </b>{' '}
                    分
                  </span>
                ))}
              </>
            ) : (
              <span style={{ fontSize: 'clamp(12px,1vw,16px)', color: 'rgba(255,255,255,.38)' }}>
                等待第一口价
              </span>
            )}
          </div>
        </div>
      </div>
    </div>
  )
}

function MiniStat({ label, value, large = false }) {
  return (
    <div
      className="dp-stat"
      style={{
        minWidth: large ? 'clamp(140px,12vw,230px)' : 90,
        padding: large ? '1.2vh 1vw' : undefined
      }}
    >
      <div
        style={{
          fontSize: large ? 'clamp(14px,1.2vw,22px)' : 'clamp(9px,.8vw,13px)',
          opacity: large ? 0.68 : 0.5,
          marginBottom: large ? 6 : 2
        }}
      >
        {label}
      </div>
      <div
        style={{
          fontSize: large ? 'clamp(34px,3.6vw,70px)' : 'clamp(15px,1.4vw,24px)',
          fontWeight: large ? 900 : 800,
          lineHeight: 1,
          whiteSpace: 'nowrap',
          overflow: 'hidden',
          textOverflow: 'ellipsis'
        }}
      >
        {value}
      </div>
    </div>
  )
}

// 现场音效：用 Web Audio 实时合成，不依赖外部音频文件与网络
function useAudioCue() {
  const ctxRef = useRef(null)

  const ensure = () => {
    if (!ctxRef.current) {
      try {
        const AC = window.AudioContext || window.webkitAudioContext
        if (AC) ctxRef.current = new AC()
      } catch (e) {
        ctxRef.current = null
      }
    }
    if (ctxRef.current && ctxRef.current.state === 'suspended') {
      ctxRef.current.resume().catch(() => {})
    }
    return ctxRef.current
  }

  const tone = (freq, dur, options = {}) => {
    const ctx = ensure()
    if (!ctx) return
    const { type = 'sine', gain = 0.3, delay = 0 } = options
    const t0 = ctx.currentTime + delay
    const osc = ctx.createOscillator()
    const g = ctx.createGain()
    osc.type = type
    osc.frequency.setValueAtTime(freq, t0)
    g.gain.setValueAtTime(0.0001, t0)
    g.gain.linearRampToValueAtTime(gain, t0 + 0.02)
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur)
    osc.connect(g)
    g.connect(ctx.destination)
    osc.start(t0)
    osc.stop(t0 + dur + 0.06)
  }

  return { ensure, tone }
}

// 结标撒花：纯 CSS 粒子，不依赖 canvas 与第三方库
function ConfettiBurst({ seed }) {
  const pieces = useMemo(
    () =>
      Array.from({ length: 80 }, (_, i) => ({
        id: i,
        left: Math.random() * 100,
        delay: Math.random() * 0.9,
        dur: 2.6 + Math.random() * 2,
        w: 7 + Math.random() * 9,
        color: ['#FFD166', '#FF6B6B', '#7CE0D3', '#C4B5FD', '#FFFFFF'][i % 5]
      })),
    [seed]
  )

  return (
    <div style={{ position: 'absolute', inset: 0, overflow: 'hidden', pointerEvents: 'none', zIndex: 9 }}>
      {pieces.map((p) => (
        <span
          key={p.id}
          style={{
            position: 'absolute',
            left: `${p.left}%`,
            top: 0,
            width: p.w,
            height: p.w * 0.55,
            background: p.color,
            borderRadius: 2,
            opacity: 0,
            animation: `dpConfettiFall ${p.dur}s linear ${p.delay}s forwards`
          }}
        />
      ))}
    </div>
  )
}

function BigStat({ label, value, highlight = false }) {
  const text = String(value)
  const valueFontSize = highlight
    ? text.length >= 7
      ? 'clamp(24px,2.6vw,48px)'
      : text.length >= 6
        ? 'clamp(28px,3vw,54px)'
        : 'clamp(32px,3.4vw,62px)'
    : 'clamp(28px,3.2vw,60px)'

  return (
    <div
      className="dp-stat"
      style={{
        border: highlight ? '1px solid rgba(255,209,102,.4)' : '1px solid rgba(255,255,255,.07)',
        background: highlight ? 'rgba(255,209,102,.12)' : 'rgba(0,0,0,.2)',
        padding: '1.6vh 1vw'
      }}
    >
      <div style={{ fontSize: 'clamp(14px,1.2vw,22px)', opacity: 0.68, marginBottom: 6 }}>
        {label}
      </div>
      <div
        style={{
          fontSize: valueFontSize,
          fontWeight: 900,
          color: highlight ? '#FFD166' : '#fff',
          lineHeight: 1.05,
          fontVariantNumeric: 'tabular-nums',
          letterSpacing: '-0.02em',
          whiteSpace: 'nowrap'
        }}
      >
        {text}
      </div>
    </div>
  )
}
