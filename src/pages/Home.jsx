import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useAuth } from '../context/AuthContext'
import { useBrand, brandText } from '../context/BrandContext'
import { supabase, db } from '../lib/supabase'
import { getPublicItemsCached, getMyBidsCached } from '../lib/prefetch'

export default function Home() {
  const { employee, logout, refreshEmployee } = useAuth()
  const { brand } = useBrand()
  const navigate = useNavigate()
  const [announcements, setAnnouncements] = useState([])
  const [gameStatus, setGameStatus] = useState(null)

  useEffect(() => {
    refreshEmployee()
    loadAnnouncements()
    loadGameStatus()
    // 首页预热拍品列表（不依赖登录身份）
    getPublicItemsCached().catch(() => {})
    const timer = setInterval(() => {
      if (document.hidden) return
      refreshEmployee()
    }, 30000)
    const gameTimer = setInterval(() => {
      if (document.hidden) return
      loadGameStatus()
    }, 15000)
    return () => {
      clearInterval(timer)
      clearInterval(gameTimer)
    }
  }, [])

  useEffect(() => {
    if (employee?.role === 'display') {
      navigate('/display', { replace: true })
    }
  }, [employee?.role])

  // 身份就绪后预热「我的出价」，点进去时可直接出数据
  useEffect(() => {
    if (!employee?.id || employee.role === 'admin') return
    getMyBidsCached(employee.id).catch(() => {})
  }, [employee?.id, employee?.role])

  const loadGameStatus = async () => {
    try {
      const s = await db.getCurrentGameSession()
      setGameStatus(s?.status || null)
    } catch {
      // 忽略
    }
  }

  const loadAnnouncements = async () => {
    try {
      const data = await db.getAnnouncements()
      setAnnouncements(data || [])
    } catch (e) {
      setAnnouncements([])
    }
  }

  const isAdmin = employee?.role === 'admin'
  const isGameMaster = employee?.role === 'gamemaster' || isAdmin

  return (
    <div className="app-container">
      <div className="navbar">
        <span className="title" style={{ textAlign: 'center', lineHeight: 1.3, maxWidth: '68%' }}>{brandText(brand, '尾牙积分竞技平台', { short: true })}</span>
        <button className="back-btn" onClick={logout}>退出</button>
      </div>

      {/* 员工信息卡片 */}
      <div className="card" style={{ background: 'linear-gradient(135deg, #c2410c, #9c3408)', color: 'white', border: 'none' }}>
        <div style={{ display: 'flex', alignItems: 'center', marginBottom: 16 }}>
          <div style={{ fontSize: 40, marginRight: 12 }}>👤</div>
          <div>
            <div style={{ fontSize: 20, fontWeight: 600 }}>{employee?.name}</div>
            <div style={{ fontSize: 13, opacity: 0.9 }}>{employee?.department} · {employee?.employee_no}</div>
          </div>
          {isGameMaster && (
            <div style={{ marginLeft: 'auto' }}>
              <span className={`badge badge-${employee?.role}`}>
                {isAdmin ? '管理员' : '关主'}
              </span>
            </div>
          )}
        </div>

        <div style={{ display: 'flex', justifyContent: 'space-around', textAlign: 'center' }}>
          <div>
            <div style={{ fontSize: 13, opacity: 0.8 }}>目前积分</div>
            <div style={{ fontSize: 32, fontWeight: 700 }}>{employee?.current_points || 0}</div>
          </div>
          <div>
            <div style={{ fontSize: 13, opacity: 0.8 }}>可用积分</div>
            <div style={{ fontSize: 32, fontWeight: 700 }}>
              {(employee?.current_points || 0) - (employee?.locked_points || 0)}
            </div>
          </div>
        </div>
      </div>

      {/* 个人二维码入口 */}
      <div style={{ margin: '0 12px 12px' }}>
        <button
          className="btn"
          onClick={() => navigate('/my-qr')}
          style={{
            background: 'linear-gradient(135deg,#FFD166,#FF8F1F)',
            color: '#3A1600',
            boxShadow: '0 10px 30px rgba(255,143,31,.35)'
          }}
        >
          🔳 我的二维码（出示给关主加分）
        </button>
      </div>

      {/* 功能按钮 */}
      <div className="btn-grid">
        <button className="btn btn-secondary" onClick={() => navigate('/announcement')}>📢 活动公告</button>
        <button className="btn btn-secondary" onClick={() => navigate('/danmaku')}>💬 现场弹幕</button>
        <button className="btn btn-secondary" onClick={() => navigate('/points')}>💰 我的积分</button>
        <button className="btn btn-secondary" onClick={() => navigate('/auction')}>🎁 竞标中心</button>
        <button className="btn btn-secondary" onClick={() => navigate('/game')}>🎮 闯关游戏</button>
        <button className="btn btn-secondary" onClick={() => navigate('/my-bids')}>📋 我的出价</button>
        <button className="btn btn-secondary" onClick={() => navigate('/money-game')}>
          <span style={{ whiteSpace: 'nowrap' }}>💴 数钱大作战</span>
          {gameStatus === 'running' && (
            <span
              style={{
                marginLeft: 6,
                fontSize: 10,
                fontWeight: 700,
                background: '#E63946',
                color: 'white',
                padding: '2px 6px',
                borderRadius: 999,
                whiteSpace: 'nowrap'
              }}
            >
              进行中
            </span>
          )}
          {gameStatus === 'waiting' && (
            <span
              style={{
                marginLeft: 6,
                fontSize: 10,
                fontWeight: 700,
                background: '#EEF0F3',
                color: '#5A6069',
                padding: '2px 6px',
                borderRadius: 999,
                whiteSpace: 'nowrap'
              }}
            >
              即将开始
            </span>
          )}
        </button>
        <button className="btn btn-secondary" onClick={() => navigate('/winners')}>🎉 得标结果</button>
      </div>

      {/* 关主/管理员专属按钮 */}
      {isGameMaster && (
        <div style={{ margin: '0 12px' }}>
          <button className="btn btn-success" onClick={() => navigate('/game-master')}>
            👑 关主加分模式
          </button>
        </div>
      )}
      {isAdmin && (
        <div style={{ margin: '12px' }}>
          <button className="btn btn-danger" onClick={() => navigate('/admin')}>
            ⚙️ 管理员后台
          </button>
        </div>
      )}

      {/* 公告 */}
      {announcements.length > 0 && (
        <div className="card">
          <h3 style={{ marginBottom: 12, fontSize: 16 }}>📢 活动公告</h3>
          {announcements.map((a) => (
            <div key={a.id} style={{ padding: '10px 0', borderBottom: '1px solid #f0f0f0' }}>
              <div style={{ fontWeight: 600, marginBottom: 4 }}>{a.title}</div>
              <div style={{ color: '#5A6069', fontSize: 14, whiteSpace: 'pre-line' }}>{a.content}</div>
            </div>
          ))}
        </div>
      )}
    </div>
  )
}
