import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useAuth } from '../context/AuthContext'
import { supabase } from '../lib/supabase'

const GAMES = [
  { name: '套圈圈', min: 10, max: 50 },
  { name: '飞镖', min: 10, max: 50 },
  { name: '九宫格投球', min: 10, max: 50 },
  { name: '神射手', min: 10, max: 50 },
  { name: '趣味闯关', min: 20, max: 100 },
]

export default function Game() {
  const { employee } = useAuth()
  const navigate = useNavigate()
  const [counts, setCounts] = useState({})

  useEffect(() => {
    loadCompleted()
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
            <div className="list-item" key={game.name}>
              <div>
                <div style={{ fontWeight: 500 }}>{game.name}</div>
                <div style={{ fontSize: 12, color: '#999' }}>
                  积分奖励：{game.min} ~ {game.max} 分 · 已参加 {played}/2
                </div>
              </div>
              <span
                className={`badge ${done ? 'badge-settled' : played === 1 ? 'badge-active' : 'badge-pending'}`}
                style={done ? { background: '#e8e8e8', color: '#999' } : undefined}
              >
                {done ? '2/2 已完成' : played === 1 ? '1/2 还可参加 1 次' : '0/2 未参加'}
              </span>
            </div>
          )
        })}
      </div>

      <div className="card" style={{ background: '#FFF8E1' }}>
        <p style={{ fontSize: 13, color: '#666' }}>
          💡 请到各游戏摊位，由关主扫描您的工号二维码加分。每个游戏最多参加 2 次。
        </p>
      </div>
    </div>
  )
}
