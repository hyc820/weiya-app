import { useEffect, useRef, useState } from 'react'
import { db } from '../lib/supabase'

const fmt = (n) => Number(n || 0).toLocaleString('zh-CN')
const fmtTime = (t) =>
  t ? new Date(t).toLocaleString('zh-CN', { hour12: false, month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' }) : ''

export default function Display() {
  const [session, setSession] = useState(null)
  const [top, setTop] = useState([])
  const [stats, setStats] = useState({ participant_count: 0, total_score: 0, max_combo: 0 })
  const [lobbyCount, setLobbyCount] = useState(0)
  const [auction, setAuction] = useState({ mode: 'none' })
  const [loaded, setLoaded] = useState(false)
  const [now, setNow] = useState(Date.now())
  const offsetRef = useRef(0)

  useEffect(() => {
    let cancelled = false

    const load = async () => {
      try {
        const s = await db.getCurrentGameSession()
        const a = await db.getDisplayAuction()
        if (cancelled) return
        setSession(s)
        setAuction(a || { mode: 'none' })

        if (s) {
          offsetRef.current = new Date(s.server_now).getTime() - Date.now()
          const [t, st, lobby] = await Promise.all([
            db.getGameLeaderboard(s.id, 8),
            db.getGameStats(s.id),
            db.getGameLobbyCount(s.id)
          ])
          if (cancelled) return
          setTop(t)
          setStats(st)
          setLobbyCount(lobby)
        } else {
          setTop([])
          setStats({ participant_count: 0, total_score: 0, max_combo: 0 })
          setLobbyCount(0)
        }
      } catch {
        // 网络抖动时保留上一帧
      } finally {
        if (!cancelled) setLoaded(true)
      }
    }

    load()
    const timer = setInterval(load, 1500)
    return () => {
      cancelled = true
      clearInterval(timer)
    }
  }, [])

  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 250)
    return () => clearInterval(t)
  }, [])

  const serverNow = now + offsetRef.current
  const gameRemaining =
    session && session.status === 'running' && session.end_at
      ? Math.max(0, Math.ceil((new Date(session.end_at).getTime() - serverNow) / 1000))
      : 0
  const item = auction?.item
  const itemRemaining =
    item && auction.mode === 'active' && item.end_time
      ? Math.max(0, Math.ceil((new Date(item.end_time).getTime() - serverNow) / 1000))
      : 0
  const maxScore = Math.max(1, top[0]?.score || 0)
  const clock = new Date(serverNow).toLocaleTimeString('zh-CN', { hour12: false })

  return (
    <div className="dp-root">
      <style>{`
        .dp-root {
          min-height: 100vh;
          box-sizing: border-box;
          padding: 2.2vh 3vw;
          background: radial-gradient(circle at 18% 0%, #5c1010 0%, #2b0606 38%, #120202 100%);
          color: #fff;
          overflow: hidden;
          font-family: inherit;
        }
        .dp-grid {
          display: grid;
          grid-template-columns: 1fr 1.12fr;
          gap: 1.6vw;
          align-items: stretch;
        }
        .dp-panel {
          background: rgba(255,255,255,.045);
          border: 1px solid rgba(255,255,255,.09);
          border-radius: 20px;
          padding: 1.8vh 1.5vw;
          box-sizing: border-box;
          display: flex;
          flex-direction: column;
          min-height: 0;
        }
        .dp-stat {
          background: rgba(0,0,0,.18);
          border-radius: 12px;
          padding: 1.1vh .8vw;
          text-align: center;
        }
        .dp-bar {
          height: 100%;
          border-radius: 999px;
          background: linear-gradient(90deg, #FF8F1F, #FFD166);
          transition: width .3s ease-out;
        }
        @keyframes dp-pop {
          0% { transform: scale(.6); opacity: 0; }
          60% { transform: scale(1.06); opacity: 1; }
          100% { transform: scale(1); opacity: 1; }
        }
        @media (max-width: 1000px) {
          .dp-grid { grid-template-columns: 1fr; }
          .dp-root { overflow: auto; }
        }
      `}</style>

      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-end', marginBottom: '1.8vh' }}>
        <div>
          <div style={{ fontSize: 'clamp(11px,.9vw,15px)', letterSpacing: 6, color: '#FFD166' }}>2027 尾牙现场</div>
          <div style={{ fontSize: 'clamp(24px,2.6vw,42px)', fontWeight: 900, lineHeight: 1.15, marginTop: 4 }}>
            实时战况大屏
          </div>
        </div>
        <div style={{ textAlign: 'right' }}>
          <div style={{ fontSize: 'clamp(22px,2.2vw,36px)', fontWeight: 800, fontVariantNumeric: 'tabular-nums' }}>
            {clock}
          </div>
          <div style={{ fontSize: 'clamp(10px,.85vw,13px)', opacity: 0.45, letterSpacing: 2 }}>
            展示账号 · 1.5 秒刷新
          </div>
        </div>
      </div>

      {!loaded && (
        <div style={{ marginTop: '25vh', textAlign: 'center', opacity: 0.5 }}>正在连接现场数据…</div>
      )}

      {loaded && (
        <div className="dp-grid">
          {/* 游戏 */}
          <div className="dp-panel">
            <PanelTitle
              icon="💴"
              title={session?.title || '数钱大作战'}
              badge={
                !session ? '待发起' :
                session.status === 'waiting' ? '等待开始' :
                session.status === 'running' ? (gameRemaining > 0 ? `${gameRemaining}s` : '时间到') :
                session.status === 'settled' ? '已结算' : '已取消'
              }
              badgeColor={session?.status === 'running' ? '#FF6B35' : session?.status === 'settled' ? '#2A9D8F' : '#FFB703'}
            />

            {(!session || session.status === 'cancelled') && (
              <div style={{ flex: 1, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', textAlign: 'center', gap: 12 }}>
                <div style={{ fontSize: 'clamp(50px,7vw,100px)' }}>💴</div>
                <div style={{ fontSize: 'clamp(16px,1.4vw,24px)', color: 'rgba(255,255,255,.65)' }}>
                  {session ? '本局已取消，等待主持人发起下一局' : '等待主持人发起数钱大作战'}
                </div>
              </div>
            )}

            {session?.status === 'waiting' && (
              <div style={{ flex: 1, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', textAlign: 'center' }}>
                <div style={{ fontSize: 'clamp(14px,1.2vw,20px)', color: 'rgba(255,255,255,.6)', letterSpacing: 3 }}>
                  已进入等待
                </div>
                <div
                  style={{
                    fontSize: 'clamp(70px,9vw,150px)',
                    fontWeight: 900,
                    color: '#FFD166',
                    lineHeight: 1,
                    fontVariantNumeric: 'tabular-nums',
                    animation: 'dp-pop .5s ease-out'
                  }}
                >
                  {lobbyCount}
                </div>
                <div style={{ fontSize: 'clamp(14px,1.3vw,22px)', color: 'rgba(255,255,255,.62)', marginTop: 6 }}>
                  人已打开手机等待开局
                </div>
                <div style={{ marginTop: '2.4vh', fontSize: 'clamp(12px,1.05vw,17px)', color: 'rgba(255,255,255,.45)', lineHeight: 1.8 }}>
                  本局 {session.duration_seconds} 秒 · 结束后按名次发放积分
                </div>
              </div>
            )}

            {(session?.status === 'running' || session?.status === 'settled') && (
              <>
                <div style={{ display: 'flex', gap: '.8vw', flexWrap: 'wrap', marginBottom: '1.6vh' }}>
                  <MiniStat label="参与人数" value={fmt(stats.participant_count)} />
                  <MiniStat label="累计金额" value={`¥${fmt(stats.total_score)}`} />
                  <MiniStat label="最高连击" value={`x${fmt(stats.max_combo)}`} />
                  <MiniStat label="当前第一" value={top[0]?.name || '—'} />
                </div>

                <div style={{ display: 'flex', flexDirection: 'column', gap: '.65vh', flex: 1, minHeight: 0, overflow: 'hidden' }}>
                  {top.map((p, i) => (
                    <div
                      key={p.employee_id}
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        gap: '.8vw',
                        padding: '.7vh 1vw',
                        borderRadius: 12,
                        background: i === 0 ? 'linear-gradient(90deg, rgba(255,209,102,.22), rgba(255,209,102,.03))' : 'rgba(255,255,255,.04)',
                        border: i === 0 ? '1px solid rgba(255,209,102,.4)' : '1px solid rgba(255,255,255,.05)'
                      }}
                    >
                      <div style={{ width: 'clamp(24px,2.2vw,38px)', textAlign: 'center', fontWeight: 900, fontSize: 'clamp(14px,1.3vw,22px)', color: i < 3 ? '#FFD166' : 'rgba(255,255,255,.5)' }}>
                        {p.rank_no}
                      </div>
                      <div style={{ width: 'clamp(100px,9vw,160px)', overflow: 'hidden' }}>
                        <div style={{ fontSize: 'clamp(14px,1.3vw,22px)', fontWeight: 700, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{p.name}</div>
                        <div style={{ fontSize: 'clamp(9px,.75vw,12px)', opacity: 0.45 }}>{p.department || '—'}</div>
                      </div>
                      <div style={{ flex: 1, height: 'clamp(8px,.9vh,14px)', background: 'rgba(255,255,255,.07)', borderRadius: 999 }}>
                        <div className="dp-bar" style={{ width: `${(p.score / maxScore) * 100}%` }} />
                      </div>
                      <div style={{ width: 'clamp(80px,7vw,130px)', textAlign: 'right', fontSize: 'clamp(14px,1.35vw,24px)', fontWeight: 900, color: '#FFD166', fontVariantNumeric: 'tabular-nums' }}>
                        ¥{fmt(p.score)}
                      </div>
                    </div>
                  ))}
                  {top.length === 0 && (
                    <div style={{ flex: 1, display: 'flex', alignItems: 'center', justifyContent: 'center', color: 'rgba(255,255,255,.4)', fontSize: 'clamp(13px,1.1vw,18px)' }}>
                      {session.status === 'running' ? '还没有人提交成绩' : '本局暂无成绩'}
                    </div>
                  )}
                </div>

                {session.status === 'running' && gameRemaining <= 0 && (
                  <div style={{ marginTop: '1vh', textAlign: 'center', color: '#FFD166', fontWeight: 800 }}>
                    时间到 · 等待主持人结算发奖
                  </div>
                )}
                {session.status === 'settled' && (
                  <div style={{ marginTop: '1vh', textAlign: 'center', color: 'rgba(255,255,255,.65)' }}>
                    本局已结算 · 奖励已发放到员工积分
                  </div>
                )}
              </>
            )}
          </div>

          {/* 拍卖 */}
          <div className="dp-panel">
            <PanelTitle
              icon="🔨"
              title="积分拍卖"
              badge={
                !item ? '暂无拍品' :
                auction.mode === 'active' ? '正在竞拍' :
                auction.mode === 'next' ? '下一件' : '已结标'
              }
              badgeColor={auction.mode === 'active' ? '#FF6B35' : auction.mode === 'next' ? '#FFB703' : '#2A9D8F'}
            />

            {!item && (
              <div style={{ flex: 1, display: 'flex', alignItems: 'center', justifyContent: 'center', color: 'rgba(255,255,255,.45)', fontSize: 'clamp(15px,1.3vw,22px)' }}>
                等待主持人上架拍品
              </div>
            )}

            {item && (
              <>
                <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
                  <div style={{ fontSize: 'clamp(22px,2.2vw,38px)', fontWeight: 900, lineHeight: 1.15 }}>
                    {item.item_name}
                  </div>
                  {item.is_trial && (
                    <span style={{ background: 'rgba(42,157,143,.2)', color: '#7CE0D3', border: '1px solid rgba(42,157,143,.55)', borderRadius: 999, padding: '2px 10px', fontSize: 'clamp(10px,.9vw,14px)', fontWeight: 800 }}>
                      🧪 试拍
                    </span>
                  )}
                </div>
                <div style={{ fontSize: 'clamp(11px,.95vw,15px)', color: 'rgba(255,255,255,.5)', marginTop: 4 }}>
                  起标 {fmt(item.base_points)} 分
                  {item.description ? ` · ${item.description}` : ''}
                </div>

                {item.image_url && (
                  <div style={{ marginTop: '1.2vh', textAlign: 'center' }}>
                    <img
                      src={item.image_url}
                      alt={item.item_name}
                      style={{ maxHeight: '24vh', maxWidth: '100%', borderRadius: 14, objectFit: 'contain' }}
                    />
                  </div>
                )}

                {auction.mode === 'active' && (
                  <>
                    <div
                      style={{
                        marginTop: '1.4vh',
                        textAlign: 'center',
                        fontSize: 'clamp(30px,4vw,64px)',
                        fontWeight: 900,
                        fontVariantNumeric: 'tabular-nums',
                        color: itemRemaining <= 10 ? '#FF7A7A' : '#FFD166',
                        lineHeight: 1.05
                      }}
                    >
                      {itemRemaining > 0 ? `${itemRemaining}s` : '等待结标'}
                    </div>
                    <div style={{ textAlign: 'center', fontSize: 'clamp(10px,.9vw,14px)', color: 'rgba(255,255,255,.45)', marginBottom: '1.2vh' }}>
                      {itemRemaining > 0 ? '距离截标' : '已到结束时间，等待主持人结标'}
                    </div>

                    <div style={{ display: 'grid', gridTemplateColumns: '1.2fr 1fr 1fr', gap: '.8vw' }}>
                      <div className="dp-stat" style={{ border: '1px solid rgba(255,209,102,.35)', background: 'rgba(255,209,102,.1)' }}>
                        <div style={{ fontSize: 'clamp(10px,.85vw,14px)', opacity: .6 }}>当前最高价</div>
                        <div style={{ fontSize: 'clamp(24px,2.6vw,44px)', fontWeight: 900, color: '#FFD166', fontVariantNumeric: 'tabular-nums', lineHeight: 1.2 }}>
                          {auction.stats?.highest_bid ? `${fmt(auction.stats.highest_bid)} 分` : '—'}
                        </div>
                      </div>
                      <div className="dp-stat">
                        <div style={{ fontSize: 'clamp(10px,.85vw,14px)', opacity: .6 }}>出价人数</div>
                        <div style={{ fontSize: 'clamp(22px,2.2vw,38px)', fontWeight: 900, fontVariantNumeric: 'tabular-nums', lineHeight: 1.2 }}>
                          {fmt(auction.stats?.bidder_count)}
                        </div>
                      </div>
                      <div className="dp-stat">
                        <div style={{ fontSize: 'clamp(10px,.85vw,14px)', opacity: .6 }}>出价总次数</div>
                        <div style={{ fontSize: 'clamp(22px,2.2vw,38px)', fontWeight: 900, fontVariantNumeric: 'tabular-nums', lineHeight: 1.2 }}>
                          {fmt(auction.stats?.bid_count)}
                        </div>
                      </div>
                    </div>

                    <div style={{ marginTop: '1.2vh', fontSize: 'clamp(11px,.95vw,15px)', color: 'rgba(255,255,255,.45)', textAlign: 'center' }}>
                      {auction.last_bid_at ? `最近出价 ${fmtTime(auction.last_bid_at)}` : '等待第一口价'}
                    </div>
                  </>
                )}

                {auction.mode === 'next' && (
                  <div style={{ flex: 1, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', textAlign: 'center', gap: 10 }}>
                    <div style={{ fontSize: 'clamp(18px,1.8vw,30px)', fontWeight: 800, color: 'rgba(255,255,255,.85)' }}>
                      下一件拍品即将开始
                    </div>
                    <div style={{ fontSize: 'clamp(12px,1.05vw,17px)', color: 'rgba(255,255,255,.5)' }}>
                      开始时间 {fmtTime(item.start_time)}
                    </div>
                  </div>
                )}

                {auction.mode === 'settled' && (
                  <div style={{ flex: 1, display: 'flex', flexDirection: 'column', justifyContent: 'center', textAlign: 'center' }}>
                    {item.is_trial ? (
                      <>
                        <div style={{ fontSize: 'clamp(22px,2.2vw,38px)', fontWeight: 900, color: '#7CE0D3' }}>
                          试拍已结束
                        </div>
                        <div style={{ marginTop: 8, fontSize: 'clamp(12px,1.05vw,17px)', color: 'rgba(255,255,255,.55)' }}>
                          冻结积分已原路退回 · 不产生得标者
                        </div>
                        <div style={{ marginTop: 10, fontSize: 'clamp(16px,1.5vw,26px)', color: '#FFD166', fontWeight: 800 }}>
                          试拍最高价 {fmt(auction.stats?.highest_bid)} 分
                        </div>
                      </>
                    ) : auction.winner ? (
                      <>
                        <div style={{ fontSize: 'clamp(12px,1vw,16px)', color: 'rgba(255,255,255,.45)', letterSpacing: 3 }}>
                          上一件得标
                        </div>
                        <div style={{ fontSize: 'clamp(28px,3vw,52px)', fontWeight: 900, color: '#FFD166', marginTop: 6 }}>
                          {auction.winner.name}
                        </div>
                        <div style={{ fontSize: 'clamp(12px,1.05vw,17px)', color: 'rgba(255,255,255,.55)', marginTop: 4 }}>
                          {auction.winner.department} · {auction.winner.employee_no}
                        </div>
                        <div style={{ fontSize: 'clamp(20px,2vw,34px)', fontWeight: 900, color: '#FF8F5E', marginTop: 10 }}>
                          {fmt(auction.winner.win_points)} 分
                        </div>
                      </>
                    ) : (
                      <div style={{ fontSize: 'clamp(18px,1.8vw,30px)', color: 'rgba(255,255,255,.65)' }}>
                        本件流标（无人出价）
                      </div>
                    )}
                  </div>
                )}
              </>
            )}
          </div>
        </div>
      )}

      <div style={{ position: 'fixed', right: 18, bottom: 12, fontSize: 11, color: 'rgba(255,255,255,.28)', letterSpacing: 1 }}>
        尾牙展示大屏 · 游戏 + 拍卖
      </div>
    </div>
  )
}

function PanelTitle({ icon, title, badge, badgeColor }) {
  return (
    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10, marginBottom: '1.4vh' }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
        <span style={{ fontSize: 'clamp(20px,1.8vw,30px)' }}>{icon}</span>
        <span style={{ fontSize: 'clamp(17px,1.5vw,26px)', fontWeight: 800 }}>{title}</span>
      </div>
      <span
        style={{
          background: badgeColor,
          color: 'white',
          borderRadius: 999,
          padding: '3px 12px',
          fontSize: 'clamp(10px,.9vw,14px)',
          fontWeight: 800,
          whiteSpace: 'nowrap'
        }}
      >
        {badge}
      </span>
    </div>
  )
}

function MiniStat({ label, value }) {
  return (
    <div className="dp-stat" style={{ flex: 1, minWidth: 80 }}>
      <div style={{ fontSize: 'clamp(9px,.8vw,13px)', opacity: 0.5, marginBottom: 2 }}>{label}</div>
      <div style={{ fontSize: 'clamp(14px,1.35vw,24px)', fontWeight: 800, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
        {value}
      </div>
    </div>
  )
}
