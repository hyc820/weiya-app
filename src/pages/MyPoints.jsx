import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useAuth } from '../context/AuthContext'
import { supabase, db } from '../lib/supabase'

export default function MyPoints() {
  const { employee, refreshEmployee } = useAuth()
  const navigate = useNavigate()
  const [history, setHistory] = useState([])
  const [loading, setLoading] = useState(true)

  const available = (employee?.current_points || 0) - (employee?.locked_points || 0)

  useEffect(() => {
    loadHistory()
    const timer = setInterval(() => {
      if (document.hidden) return
      refreshEmployee()
      loadHistory()
    }, 30000)
    return () => clearInterval(timer)
  }, [])

  const loadHistory = async () => {
    try {
      const data = await db.getMyPointHistory()
      setHistory(data || [])
    } catch (e) {
      setHistory([])
    }
    setLoading(false)
  }

  return (
    <div className="app-container">
      <div className="navbar">
        <button className="back-btn" onClick={() => navigate('/')}>←</button>
        <span className="title">我的积分</span>
        <span></span>
      </div>

      {/* 积分汇总 */}
      <div className="card">
        <div className="point-display">
          <div className="label">总积分</div>
          <div className="value">{employee?.current_points || 0}</div>
        </div>
        <div style={{ display: 'flex', justifyContent: 'space-around', borderTop: '1px solid #f0f0f0', paddingTop: 16 }}>
          <div style={{ textAlign: 'center' }}>
            <div style={{ color: '#6B7280', fontSize: 13 }}>已冻结</div>
            <div style={{ fontSize: 22, fontWeight: 700, color: '#8A5A00' }}>{employee?.locked_points || 0}</div>
          </div>
          <div style={{ textAlign: 'center' }}>
            <div style={{ color: '#6B7280', fontSize: 13 }}>可用积分</div>
            <div style={{ fontSize: 22, fontWeight: 700, color: '#0F7B5F' }}>{available}</div>
          </div>
        </div>
      </div>

      {/* 积分明细 */}
      <div className="card">
        <h3 style={{ marginBottom: 12, fontSize: 16 }}>积分明细</h3>
        {loading ? (
          <div className="empty">加载中...</div>
        ) : history.length === 0 ? (
          <div className="empty">暂无积分记录</div>
        ) : (
          history.map((h) => (
            <div className="list-item" key={h.id}>
              <div>
                <div style={{ fontWeight: 500 }}>{h.reference || h.point_type}</div>
                <div style={{ fontSize: 13, color: '#6B7280' }}>
                  {new Date(h.created_at).toLocaleString('zh-CN')}
                </div>
              </div>
              <div style={{
                fontSize: 18,
                fontWeight: 700,
                color: h.points > 0 ? '#0F7B5F' : '#E63946'
              }}>
                {h.points > 0 ? '+' : ''}{h.points}
              </div>
            </div>
          ))
        )}
      </div>
    </div>
  )
}
