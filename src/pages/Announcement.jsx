import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { db } from '../lib/supabase'

export default function Announcement() {
  const navigate = useNavigate()
  const [list, setList] = useState([])
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    loadList()
  }, [])

  const loadList = async () => {
    try {
      const data = await db.getAnnouncements()
      setList(data || [])
    } catch (e) {
      setList([])
    }
    setLoading(false)
  }

  return (
    <div className="app-container">
      <div className="navbar">
        <button className="back-btn" onClick={() => navigate('/')}>←</button>
        <span className="title">活动公告</span>
        <span></span>
      </div>

      {loading ? (
        <div className="empty">加载中...</div>
      ) : list.length === 0 ? (
        <div className="empty">暂无公告</div>
      ) : (
        list.map((a) => (
          <div className="card" key={a.id}>
            <h3 style={{ marginBottom: 8 }}>{a.title}</h3>
            <p style={{ color: '#5A6069', whiteSpace: 'pre-line', lineHeight: 1.6 }}>{a.content}</p>
            <div style={{ marginTop: 12, fontSize: 13, color: '#6B7280' }}>
              {new Date(a.created_at).toLocaleDateString('zh-CN')}
            </div>
          </div>
        ))
      )}
    </div>
  )
}
