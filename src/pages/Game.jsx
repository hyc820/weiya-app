import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useAuth } from '../context/AuthContext'
import { supabase } from '../lib/supabase'
import { GAMES, GAME_COMPLETION_BONUS } from '../lib/games'

export default function Game() {
  const { employee } = useAuth()
  const navigate = useNavigate()
  const [counts, setCounts] = useState({})

  useEffect(() => {
    loadCompleted()
    // 停留页面时每 3 秒刷新已参加次数
    const timer = setInterval(() => {
      if (document.hidden) return
      loadCompleted()
    }, 3000)
    return () => clearInterval(timer)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const loadCompleted = async () => {
    const { data } = await supabase
      .from('game_record')
      .select('game_name')
      .eq('employee_id', employee.id)
    const next = {}
    ;(data || []).forEach((r) => {
      next[r.game_name] = (next[r.game_name] || 0) + 1
    })
    setCounts(next)
  }

  return (
    <div className="app-container">
      <div className="navbar">
        <button className="back-btn" onClick={() => navigate('/')}>←</button>
        <span className="title">现场闯关游戏</span>
        <span></span>
      </div>

      <div className="card">
        {GAMES.map((game) => {
          const played = counts[game.name] || 0
          const done = played >= 2
          return (
            <div className="list-item" key={game.name} style={{ display: 'block' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
                <div style={{ fontWeight: 500 }}>{game.name}</div>
                <span
                  className={`badge ${done ? 'badge-settled' : played === 1 ? 'badge-active' : 'badge-pending'}`}
                  style={{ flex: '0 0 auto', whiteSpace: 'nowrap', ...(done ? { background: '#e8e8e8', color: '#6B7280' } : {}) }}
                >
                  {done ? '2/2 已完成' : played === 1 ? '1/2 还可参加 1 次' : '0/2 未参加'}
                </span>
              </div>
              <div style={{ fontSize: 13, color: '#6B7280', marginTop: 4 }}>
                积分奖励：{game.options.map((o) => `${o.points} ${o.label}`).join(' / ')}
              </div>
            </div>
          )
        })}
      </div>

      {(() => {
        const completed = GAMES.filter((g) => (counts[g.name] || 0) >= 2).length
        const allDone = completed === GAMES.length
        return (
          <div className="card" style={{ background: allDone ? '#E8F5E9' : '#FFF8E1' }}>
            <div style={{ fontSize: 14, fontWeight: 600, color: allDone ? '#2A7F72' : '#8A5A00', marginBottom: 4 }}>
              {allDone
                ? `🎉 已通关全部 ${GAMES.length} 个游戏，额外获得 ${GAME_COMPLETION_BONUS} 分通关奖励`
                : `🏁 已通关 ${completed}/${GAMES.length} 个游戏`}
            </div>
            <div style={{ fontSize: 13, color: '#777', lineHeight: 1.6 }}>
              {allDone
                ? '已计入当前积分。'
                : `6 个游戏都完成 2 次后，额外获得 ${GAME_COMPLETION_BONUS} 分通关奖励。`}
            </div>
          </div>
        )
      })()}

      <div className="card" style={{ background: '#FFF8E1' }}>
        <p style={{ fontSize: 13, color: '#5A6069' }}>
          💡 请到各游戏摊位，由关主扫描您的工号二维码加分。每个游戏最多参加 2 次。
        </p>
      </div>
    </div>
  )
}
