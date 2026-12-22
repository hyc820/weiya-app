import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useAuth } from '../context/AuthContext'
import { db } from '../lib/supabase'
import { adminItemLabel } from '../lib/itemName'
import { getPublicItemsCached, getMyBidsCached } from '../lib/prefetch'

export default function MyBids() {
  const { employee, refreshEmployee } = useAuth()
  const navigate = useNavigate()
  const [bids, setBids] = useState([])
  const [loading, setLoading] = useState(true)
  const isAdmin = employee?.role === 'admin'

  useEffect(() => {
    refreshEmployee()
    if (employee?.id) loadBids()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [employee?.id])

  const loadBids = async () => {
    // 出价与商品信息并行；两者都命中首页预热缓存时几乎立刻出结果
    const itemsPromise = isAdmin
      ? db.getAdminItems(employee.id)
      : getPublicItemsCached()

    const [bids, items] = await Promise.all([
      getMyBidsCached(employee?.id),
      itemsPromise
    ])

    const itemMap = {}
    ;(items || []).forEach((it) => { itemMap[it.id] = it })
    const toRows = (list) => (list || []).map((b) => ({ ...b, item: itemMap[b.item_id] }))

    // 先用缓存立刻显示
    setBids(toRows(bids))
    setLoading(false)

    // 再后台刷新一次，保证刚出价 / 撤销后回到本页看到的是最新金额
    if (!isAdmin && employee?.id) {
      try {
        const fresh = await getMyBidsCached(employee.id, { force: true })
        setBids(toRows(fresh))
      } catch {
        // 刷新失败时保留缓存结果
      }
    }
  }

  const itemLabel = (item) =>
    isAdmin ? adminItemLabel(item) : item?.item_name || '未知商品'

  return (
    <div className="app-container">
      <div className="navbar">
        <button className="back-btn" onClick={() => navigate('/')}>←</button>
        <span className="title">我的出价</span>
        <span></span>
      </div>

      <div className="card" style={{ background: '#FFF8E1' }}>
        <div style={{ textAlign: 'center' }}>
          <div style={{ color: '#6B7280', fontSize: 13 }}>总冻结积分</div>
          <div style={{ fontSize: 28, fontWeight: 700, color: '#8A5A00' }}>{employee?.locked_points || 0}</div>
        </div>
      </div>

      {loading ? (
        <div className="empty">加载中...</div>
      ) : bids.length === 0 ? (
        <div className="empty">暂无出价记录</div>
      ) : (
        bids.map((b) => (
          <div className="card" key={b.id}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <div>
                <div style={{ fontWeight: 600 }}>{itemLabel(b.item)}</div>
                <div style={{ fontSize: 13, color: '#6B7280' }}>
                  {new Date(b.created_at).toLocaleString('zh-CN')}
                </div>
              </div>
              <div style={{ textAlign: 'right' }}>
                <div style={{ fontSize: 18, fontWeight: 700, color: '#C2410C' }}>{b.bid_points} 分</div>
                <span className={`badge ${b.status === 'won' ? 'badge-active' : b.status === 'lost' ? 'badge-settled' : 'badge-pending'}`}>
                  {b.status === 'active'
                    ? '出价中'
                    : b.status === 'won'
                      ? '🏆 得标'
                      : b.status === 'lost'
                        ? (b.item?.is_trial ? '试拍结束（已退回）' : '未得标')
                        : b.status}
                </span>
              </div>
            </div>
          </div>
        ))
      )}
    </div>
  )
}
