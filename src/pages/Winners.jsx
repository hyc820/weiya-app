import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useAuth } from '../context/AuthContext'
import { supabase } from '../lib/supabase'

export default function Winners() {
  const { employee } = useAuth()
  const navigate = useNavigate()
  const [winners, setWinners] = useState([])
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    loadWinners()
    // 结标后停留在本页的人几秒内自动看到新得标结果
    const timer = setInterval(() => {
      if (document.hidden) return
      loadWinners()
    }, 5000)
    return () => clearInterval(timer)
  }, [])

  const loadWinners = async () => {
    try {
      const { data: rpcData, error: rpcError } = await supabase.rpc('get_winners_public')
      if (rpcError) throw rpcError
      setWinners(rpcData || [])
    } catch (e) {
      setWinners([])
    }
    setLoading(false)
  }

  return (
    <div className="app-container">
      <div className="navbar">
        <button className="back-btn" onClick={() => navigate('/')}>←</button>
        <span className="title">得标结果</span>
        <span></span>
      </div>

      {loading ? (
        <div className="empty">加载中...</div>
      ) : winners.length === 0 ? (
        <div className="empty">暂无得标结果</div>
      ) : (
        winners.map((w) => {
          const isMe = w.employee_id === employee.id
          return (
            <div className="card" key={w.id} style={{ background: isMe ? '#E8F5E9' : 'white' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <div>
                  <div style={{ fontWeight: 600, fontSize: 16 }}>{w.item_name || '未知商品'}</div>
                  <div style={{ fontSize: 14, marginTop: 4 }}>
                    <span style={{ color: '#C2410C', fontWeight: 600 }}>
                      {w.employee_name || '未知'}
                    </span>
                    <span style={{ color: '#6B7280', fontSize: 13, marginLeft: 6 }}>
                      {w.department} · {w.employee_no}
                    </span>
                  </div>
                  <div style={{ color: '#5A6069', fontSize: 13, marginTop: 4 }}>得标积分：{w.win_points}</div>
                </div>
                <span className={`badge ${isMe ? 'badge-active' : 'badge-settled'}`}>
                  {isMe ? '🏆 我得标了！' : '已结束'}
                </span>
              </div>
            </div>
          )
        })
      )}
    </div>
  )
}
