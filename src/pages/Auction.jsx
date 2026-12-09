import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useAuth } from '../context/AuthContext'
import { supabase, db } from '../lib/supabase'
import { adminItemLabel } from '../lib/itemName'

export default function Auction() {
  const navigate = useNavigate()
  const { employee } = useAuth()
  const [items, setItems] = useState([])
  const isAdmin = employee?.role === 'admin'

  useEffect(() => {
    loadItems()
  }, [])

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

  return (
    <div className="app-container">
      <div className="navbar">
        <button className="back-btn" onClick={() => navigate('/')}>←</button>
        <span className="title">🎁 积分拍卖会</span>
        <span></span>
      </div>

      {items.map((item) => (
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
      ))}
    </div>
  )
}
