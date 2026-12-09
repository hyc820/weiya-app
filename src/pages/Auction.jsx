import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useAuth } from '../context/AuthContext'
import { supabase, db } from '../lib/supabase'
import { adminItemLabel } from '../lib/itemName'

export default function Auction() {
  const navigate = useNavigate()
  const { employee } = useAuth()
  const [items, setItems] = useState([])
  const [stage, setStage] = useState(null)
  const [showSettled, setShowSettled] = useState(false)
  const isAdmin = employee?.role === 'admin'

  useEffect(() => {
    loadItems()
  }, [])

  // 员工端同步大屏“当前拍品”，主持人换品后几秒内自动更新
  useEffect(() => {
    if (isAdmin) return
    loadStage()
    const stageTimer = setInterval(loadStage, 5000)
    const listTimer = setInterval(loadItems, 15000)
    return () => {
      clearInterval(stageTimer)
      clearInterval(listTimer)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isAdmin])

  const loadStage = async () => {
    try {
      setStage(await db.getDisplayAuction())
    } catch {
      // 网络抖动时保持上一次结果
    }
  }

  const loadItems = async () => {
    if (isAdmin) {
      try {
        setItems(await db.getAdminItems(employee.id))
      } catch (e) {
        setItems([])
      }
      return
    }
    const { data } = await supabase
      .from('auction_items_public')
      .select('*')
      .order('created_at', { ascending: false })
    setItems(data || [])
  }

  const getStatusBadge = (status) => {
    switch (status) {
      case 'active': return <span className="badge badge-active">🔥 进行中</span>
      case 'pending': return <span className="badge badge-pending">未开始</span>
      case 'settled': return <span className="badge badge-settled">已结标</span>
      default: return null
    }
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
    return new Date(a.created_at || 0) - new Date(b.created_at || 0)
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
        onClick={() => navigate(`/bid?id=${item.id}`)}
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
        </div>
        <div style={{ padding: '10px 12px 12px' }}>
          <div style={{ fontSize: 14, fontWeight: 600, lineHeight: 1.35, height: 38, overflow: 'hidden', display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical' }}>
            {item.item_name}
          </div>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: 8 }}>
            <span style={{ fontSize: 12, color: '#6B7280' }}>起标 {item.base_points} 分</span>
            <span style={{ fontSize: 12, fontWeight: 700, color: isSettled || item.status === 'pending' ? '#6B7280' : '#FF6B35' }}>
              {isSettled ? '已结标' : item.status === 'pending' ? '未开始' : '出价 →'}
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
            onClick={() => navigate(`/bid?id=${current.id}`)}
            style={{ flexShrink: 0, background: '#fff', color: '#C2410C', border: 'none', borderRadius: 8, padding: '8px 12px', fontWeight: 700, fontSize: 13, cursor: 'pointer' }}
          >
            去出价
          </button>
        </div>
      )}

      {isAdmin ? (
        items.map((item) => (
        <div
          className="card"
          key={item.id}
          style={{ cursor: 'pointer' }}
          onClick={() => navigate(`/bid?id=${item.id}`)}
        >
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
              <h3 style={{ fontSize: 17 }}>{isAdmin ? adminItemLabel(item) : item.item_name}</h3>
              {item.is_trial && (
                <span className="badge" style={{ background: '#E8F5E9', color: '#0F7B5F' }}>🧪 试拍</span>
              )}
              {item.is_sealed && (
                <span className="badge" style={{ background: '#F3E8FF', color: '#7C3AED' }}>🔒 暗标</span>
              )}
            </div>
            {getStatusBadge(item.status)}
          </div>
          {item.image_url && (
            <img src={item.image_url} alt={item.item_name} style={{ width: '100%', aspectRatio: '4 / 3', objectFit: 'cover', borderRadius: 8, marginBottom: 12 }} />
          )}
          <div style={{ display: 'flex', justifyContent: 'space-between', color: '#5A6069', fontSize: 14, marginBottom: 12 }}>
            <span>起标：{item.base_points} 分</span>
            <span>数量：{item.quantity}</span>
          </div>
          {item.is_trial && (
            <div style={{ fontSize: 13, color: '#0F7B5F', background: '#E8F5E9', borderRadius: 8, padding: '6px 10px', marginBottom: 12 }}>
              试拍商品：出价会暂时冻结积分，截标后原路退回，不扣分
            </div>
          )}
          {item.status === 'active' && (
            <button
              className="btn btn-primary"
              onClick={(e) => { e.stopPropagation(); navigate(`/bid?id=${item.id}`) }}
            >
              {item.is_trial ? '我要试拍' : '我要竞标'}
            </button>
          )}
          {(item.status === 'settled' || (isAdmin && item.status === 'active')) && (
            <button
              className="btn btn-outline"
              style={{ marginTop: item.status === 'active' ? 8 : 0 }}
              onClick={(e) => { e.stopPropagation(); navigate(`/bid?id=${item.id}`) }}
            >
              {item.status === 'settled' ? '查看竞标结果' : '查看出价'}
            </button>
          )}
        </div>
        ))
      ) : (
        <div style={{ padding: 12 }}>
          {openItems.length === 0 ? (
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
                style={{ width: '100%', marginTop: 16, background: 'none', border: 'none', color: '#6B7280', fontSize: 13, padding: '8px 0', cursor: 'pointer' }}
              >
                已结标 {settledItems.length} 件 {showSettled ? '▴' : '▾'}
              </button>
              {showSettled && (
                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10, marginTop: 8 }}>
                  {settledItems.map(renderGridCard)}
                </div>
              )}
            </>
          )}
        </div>
      )}
    </div>
  )
}
