import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useAuth } from '../context/AuthContext'
import { db } from '../lib/supabase'
import { adminItemLabel } from '../lib/itemName'
import { getPublicItemsCached } from '../lib/prefetch'

export default function Auction() {
  const navigate = useNavigate()
  const { employee } = useAuth()
  const [items, setItems] = useState([])
  const [bidOpenMap, setBidOpenMap] = useState({})
  // 我已交定金的拍品（爱心红/灰用）
  const [myDepositIds, setMyDepositIds] = useState({})
  const [stage, setStage] = useState(null)
  const [showSettled, setShowSettled] = useState(false)
  const [loading, setLoading] = useState(true)
  const isAdmin = employee?.role === 'admin'

  useEffect(() => {
    loadItems()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [employee?.id])

  // 员工身份就绪后立刻读取「我交过定金的拍品」，避免等下一轮轮询才显示红心
  useEffect(() => {
    if (!employee?.id || isAdmin) return
    loadMyDeposits()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [employee?.id, isAdmin])

  // 同步大屏“当前拍品”，主持人换品后几秒内自动更新
  useEffect(() => {
    loadStage()
    const stageTimer = setInterval(() => {
      if (document.hidden) return
      loadStage()
    }, 5000)
    const listTimer = setInterval(() => {
      if (document.hidden) return
      loadItems(true)
    }, 15000)
    return () => {
      clearInterval(stageTimer)
      clearInterval(listTimer)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isAdmin, employee?.id])

  const loadStage = async () => {
    try {
      setStage(await db.getDisplayAuction())
    } catch {
      // 网络抖动时保持上一次结果
    }
  }

  // 我交过定金的拍品（用于列表红心）
  const loadMyDeposits = async () => {
    if (!employee?.id) return
    try {
      const list = await db.getMyDeposits(employee.id)
      const m = {}
      ;(list || []).forEach((d) => { m[d.item_id] = true })
      setMyDepositIds(m)
    } catch {
      // 查询失败时按未交定金显示，不阻塞列表
    }
  }

  const loadItems = async (force = false) => {
    if (isAdmin) {
      try {
        setItems(await db.getAdminItems(employee.id))
      } catch (e) {
        setItems([])
      }
      setLoading(false)
      return
    }
    // 拍品、出价开关、我的定金三个请求并行；拍品优先命中首页预热缓存
    const [items, openMap, deposits] = await Promise.all([
      getPublicItemsCached({ force }),
      db.getBidOpenMap().catch(() => null),
      employee?.id ? db.getMyDeposits(employee.id).catch(() => null) : Promise.resolve(null)
    ])
    setItems(items || [])
    if (openMap) setBidOpenMap(openMap)
    if (deposits) {
      const m = {}
      deposits.forEach((d) => { m[d.item_id] = true })
      setMyDepositIds(m)
    }
    setLoading(false)
  }

  const current = stage?.mode === 'active' ? stage.item : null
  const currentStats = stage?.stats || {}

  const rankOf = (item) => {
    if (current && item.id === current.id) return 0
    if (item.status === 'active') return 1
    if (item.status === 'pending') return 2
    return 3
  }
  const orderedItems = [...items].sort((a, b) => {
    const diff = rankOf(a) - rankOf(b)
    if (diff !== 0) return diff
    if (a.status === 'settled') {
      return new Date(b.settled_at || 0) - new Date(a.settled_at || 0)
    }
    return (a.seq ?? Number.MAX_SAFE_INTEGER) - (b.seq ?? Number.MAX_SAFE_INTEGER)
  })
  const openItems = orderedItems.filter((item) => item.status !== 'settled')
  const settledItems = orderedItems.filter((item) => item.status === 'settled')

  const renderGridCard = (item) => {
    const isCurrent = current?.id === item.id
    const isSettled = item.status === 'settled'
    return (
      <div
        key={item.id}
        className="card"
        style={{
          padding: 0,
          overflow: 'hidden',
          cursor: 'pointer',
          margin: 0,
          border: isCurrent ? '2px solid #FF6B35' : undefined,
          opacity: isSettled ? 0.72 : 1
        }}
        onClick={() => navigate(`/bid/${item.id}`)}
      >
        <div style={{ position: 'relative', background: '#F3F4F6' }}>
          {item.image_url ? (
            <img
              src={item.image_url}
              alt={item.item_name}
              style={{ width: '100%', aspectRatio: '1 / 1', objectFit: 'cover', display: 'block' }}
            />
          ) : (
            <div style={{ aspectRatio: '1 / 1', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 34, color: '#D1D5DB' }}>
              🎁
            </div>
          )}
          {isCurrent && (
            <span style={{ position: 'absolute', top: 8, left: 8, background: '#FF6B35', color: '#fff', fontSize: 11, fontWeight: 600, padding: '3px 7px', borderRadius: 999 }}>
              🔴 正在拍卖
            </span>
          )}
          {!isCurrent && item.status === 'pending' && (
            <span style={{ position: 'absolute', top: 8, left: 8, background: 'rgba(17,24,39,.65)', color: '#fff', fontSize: 11, padding: '3px 7px', borderRadius: 999 }}>
              未开始
            </span>
          )}
          {item.status === 'active' && bidOpenMap[item.id] === false && (
            <span style={{ position: 'absolute', top: 8, left: 8, background: 'rgba(180,83,9,.9)', color: '#fff', fontSize: 11, fontWeight: 600, padding: '3px 7px', borderRadius: 999 }}>
              ⏳ 待开放出价
            </span>
          )}
          {item.seq != null && (
            <span style={{ position: 'absolute', top: 8, right: 8, background: 'rgba(17,24,39,.72)', color: '#fff', fontSize: 12, fontWeight: 700, minWidth: 24, textAlign: 'center', padding: '3px 6px', borderRadius: 999 }}>
              #{item.seq}
            </span>
          )}
        </div>
        <div style={{ padding: '10px 12px 12px' }}>
          <div style={{ fontSize: 14, fontWeight: 600, lineHeight: 1.35, height: 38, overflow: 'hidden', display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical' }}>
            {isAdmin ? adminItemLabel(item) : item.item_name}
          </div>
          {!item.is_sealed && !item.is_trial && item.deposit > 0 && (() => {
            const mine = !isAdmin && item.status === 'active' && myDepositIds[item.id]
            return (
              <div style={{ marginTop: 6, display: 'flex', alignItems: 'center', gap: 4, fontSize: 12, flexWrap: 'wrap' }}>
                <span style={{ color: mine ? '#E11D48' : '#9CA3AF', fontWeight: 600, whiteSpace: 'nowrap' }}>
                  {mine ? '❤️' : '🤍'} {item.want_count || 0} 人想要
                </span>
              </div>
            )
          })()}
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 6, marginTop: 8 }}>
            <span style={{ fontSize: 11, color: '#6B7280', flex: 1, minWidth: 0, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>起标 {item.base_points} 分{item.deposit > 0 ? ` · 定金 ${item.deposit}` : ''}</span>
            <span style={{ fontSize: 11, fontWeight: 700, flexShrink: 0, whiteSpace: 'nowrap', color: isSettled || item.status === 'pending' ? '#6B7280' : '#FF6B35' }}>
              {isSettled ? '已结标' : item.status === 'pending' ? '未开始' : (bidOpenMap[item.id] === false ? '待开放' : '出价 →')}
            </span>
          </div>
        </div>
      </div>
    )
  }

  return (
    <div className="app-container">
      <div className="navbar">
        <button className="back-btn" onClick={() => navigate('/')}>←</button>
        <span className="title">🎁 积分拍卖会</span>
        <span></span>
      </div>

      {!isAdmin && current && (
        <div style={{ position: 'sticky', top: 0, zIndex: 20, display: 'flex', alignItems: 'center', gap: 10, padding: '10px 14px', background: 'linear-gradient(135deg, #c2410c, #9c3408)', color: '#fff', boxShadow: '0 2px 10px rgba(0,0,0,0.18)' }}>
          <span style={{ flexShrink: 0, fontSize: 11, fontWeight: 700, background: 'rgba(255,255,255,.2)', padding: '4px 8px', borderRadius: 999 }}>
            正在拍卖
          </span>
          <div style={{ flex: 1, minWidth: 0 }}>
            <div style={{ fontSize: 15, fontWeight: 700, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
              {current.item_name}
            </div>
            <div style={{ fontSize: 11, opacity: 0.85, marginTop: 1 }}>
              {currentStats.highest_bid
                ? `最高 ${currentStats.highest_bid} 分 · ${currentStats.bidder_count ?? 0} 人出价`
                : '暂无出价'}
            </div>
          </div>
          <button
            onClick={() => navigate(`/bid/${current.id}`)}
            style={{ flexShrink: 0, background: '#fff', color: '#C2410C', border: 'none', borderRadius: 8, padding: '8px 12px', fontWeight: 700, fontSize: 13, cursor: 'pointer' }}
          >
            去出价
          </button>
        </div>
      )}

      <div style={{ padding: 12 }}>
        {loading ? (
          <p style={{ textAlign: 'center', color: '#6B7280', padding: '32px 0' }}>加载中...</p>
        ) : openItems.length === 0 ? (
          <p style={{ textAlign: 'center', color: '#6B7280', padding: '32px 0' }}>暂无进行中的拍品</p>
        ) : (
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
            {openItems.map(renderGridCard)}
          </div>
        )}

        {settledItems.length > 0 && (
          <>
            <button
              onClick={() => setShowSettled((v) => !v)}
              style={{
                width: '100%',
                marginTop: 18,
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                gap: 8,
                background: 'linear-gradient(135deg, #FFF3E0, #FFE8CC)',
                border: '1px solid #F3C87B',
                color: '#B26A00',
                fontSize: 16,
                fontWeight: 700,
                padding: '12px 0',
                borderRadius: 12,
                cursor: 'pointer'
              }}
            >
              <span>已结标</span>
              <span style={{ fontSize: 22, fontWeight: 800, color: '#C2410C', lineHeight: 1 }}>
                {settledItems.length}
              </span>
              <span>件 {showSettled ? '▴' : '▾'}</span>
            </button>
            {showSettled && (
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10, marginTop: 8 }}>
                {settledItems.map(renderGridCard)}
              </div>
            )}
          </>
        )}
      </div>
    </div>
  )
}
