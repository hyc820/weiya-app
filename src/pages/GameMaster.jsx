import { useState, useRef, useEffect } from 'react'
import { useNavigate } from 'react-router-dom'
import { useAuth } from '../context/AuthContext'
import { supabase, db } from '../lib/supabase'
import { GAMES } from '../lib/games'

export default function GameMaster() {
  const { employee, refreshEmployee } = useAuth()
  const navigate = useNavigate()
  const [scanInput, setScanInput] = useState('')
  const [target, setTarget] = useState(null)
  const [selectedGame, setSelectedGame] = useState('')
  const [completedGames, setCompletedGames] = useState([])
  const [message, setMessage] = useState('')
  const [scanning, setScanning] = useState(false)
  const [adding, setAdding] = useState(false)
  const scannerRef = useRef(null)
  const scannerContainerId = 'qr-reader'
  const isWeChat = /MicroMessenger/i.test(navigator.userAgent)

  // 查找员工
  const findEmployee = async (empNo) => {
    const { data } = await supabase
      .from('employees')
      .select('*')
      .eq('employee_no', empNo.trim().toUpperCase())
      .single()
    if (data) {
      setTarget(data)
      setCompletedGames(await loadCompletedGames(data.id))
      setMessage('')
      setScanInput('')
      stopScanner()
    } else {
      setMessage('未找到该员工')
      setTarget(null)
    }
  }

  // 查询该员工已完成的游戏
  const loadCompletedGames = async (empId) => {
    const { data } = await supabase
      .from('game_record')
      .select('*')
      .eq('employee_id', empId)
      .order('created_at', { ascending: false })
    return data || []
  }

  // 手动输入查询
  const handleSearch = async () => {
    if (!scanInput.trim()) return
    await findEmployee(scanInput)
  }

  // 启动相机扫码
  const startScanner = async () => {
    setScanning(true)
    setMessage('')
    try {
      const { Html5Qrcode } = await import('html5-qrcode')
      const scanner = new Html5Qrcode(scannerContainerId)
      scannerRef.current = scanner
      await scanner.start(
        { facingMode: 'environment' },
        {
          fps: 10,
          qrbox: { width: 250, height: 250 }
        },
        (decodedText) => {
          // 扫码成功
          findEmployee(decodedText)
        },
        () => {}
      )
    } catch (err) {
      setMessage(isWeChat
        ? '❌ 微信内无法调用相机，请点右上角 ⋯ 选择「在浏览器打开」，或手动输入工号'
        : '❌ 无法启动相机，请检查权限或手动输入工号')
      setScanning(false)
    }
  }

  // 停止扫码
  const stopScanner = async () => {
    if (scannerRef.current) {
      try {
        await scannerRef.current.stop()
      } catch (e) {}
      scannerRef.current = null
    }
    setScanning(false)
  }

  // 组件卸载时停止相机
  useEffect(() => {
    return () => { stopScanner() }
  }, [])

  // 进入页面时刷新一次，拿到管理员刚绑定的游戏项目
  useEffect(() => {
    refreshEmployee()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const handleAddPoint = async (points) => {
    if (adding) return
    const gameName = selectedGame || assignedGame?.name
    if (!target || !gameName) {
      setMessage('请先选择游戏')
      return
    }
    setAdding(true)
    try {
      const result = await db.addGamePoint(target.id, gameName, points, employee.name)
      const bonus = Number(result?.bonus_points || 0)
      setMessage(
        `✅ ${target.name} 获得 ${points} 积分！` +
        (bonus > 0 ? ` 🎉 6 个游戏全部完成，额外获得 ${bonus} 分通关奖励！` : '')
      )
      const { data } = await supabase
        .from('employees')
        .select('*')
        .eq('id', target.id)
        .single()
      setTarget(data)
      setCompletedGames(await loadCompletedGames(target.id))
      setSelectedGame('')
    } catch (e) {
      setMessage('❌ ' + e.message)
    } finally {
      setAdding(false)
    }
  }

  // 关主：本人 10 分钟内；管理员：不限
  const canRevoke = (rec) => {
    if (employee?.role === 'admin') return true
    return (
      rec.operator === employee?.name &&
      Date.now() - new Date(rec.created_at).getTime() <= 10 * 60 * 1000
    )
  }

  const handleRevoke = async (rec) => {
    if (!confirm(`确认撤销「${target.name}」在「${rec.game_name}」的 +${rec.points} 分？\n撤销后积分扣回，该员工可重新参与此游戏。`)) return
    try {
      const msg = await db.revokeGamePoint(rec.id, employee.id)
      setMessage('✅ ' + msg)
      const { data } = await supabase
        .from('employees')
        .select('*')
        .eq('id', target.id)
        .single()
      setTarget(data)
      setCompletedGames(await loadCompletedGames(target.id))
      setSelectedGame('')
    } catch (e) {
      setMessage('❌ ' + e.message)
    }
  }

  const reset = () => {
    setTarget(null)
    setScanInput('')
    setSelectedGame('')
    setCompletedGames([])
    setMessage('')
  }

  const attemptsOf = (gameName) =>
    completedGames.filter((r) => r.game_name === gameName).length

  // 关主账号绑定的游戏：进入加分页直接显示该游戏的加分档位
  const assignedGame = GAMES.find((g) => g.name === employee?.assigned_game) || null
  const activeGame = selectedGame
    ? GAMES.find((g) => g.name === selectedGame) || null
    : assignedGame

  return (
    <div className="app-container">
      <div className="navbar">
        <button className="back-btn" onClick={() => navigate('/')}>←</button>
        <span className="title">👑 关主加分</span>
        <span></span>
      </div>

      {message && <div className="toast">{message}</div>}

      {!target ? (
        <div className="card">
          <h3 style={{ marginBottom: 12 }}>扫描员工工号二维码</h3>

          {!scanning ? (
            <>
              <button className="btn btn-primary" onClick={startScanner}>
                📷 打开相机扫码
              </button>

              {isWeChat && (
                <div style={{ marginTop: 12, padding: 10, background: '#FFF4E5', borderRadius: 8, fontSize: 13, color: '#A66300', lineHeight: 1.6 }}>
                  微信内无法调用相机。请点右上角 ⋯ 选择「在浏览器打开」后再扫码；也可直接输入工号。
                </div>
              )}

              <div style={{ textAlign: 'center', margin: '16px 0', color: '#6B7280' }}>— 或手动输入 —</div>
              <input
                className="input"
                placeholder="工号，如 EMP001"
                value={scanInput}
                onChange={(e) => setScanInput(e.target.value)}
                onKeyDown={(e) => e.key === 'Enter' && handleSearch()}
                autoCapitalize="characters"
              />
              <button className="btn btn-outline" style={{ marginTop: 12 }} onClick={handleSearch}>
                查询员工
              </button>
              <p style={{ marginTop: 12, fontSize: 13, color: '#6B7280' }}>
                💡 首次使用相机需要授权，扫码枪也可直接扫描填入
              </p>
            </>
          ) : (
            <div>
              <div id={scannerContainerId} style={{ width: '100%', borderRadius: 12, overflow: 'hidden' }} />
              <button
                className="btn btn-danger"
                style={{ marginTop: 12 }}
                onClick={stopScanner}
              >
                关闭相机
              </button>
            </div>
          )}
        </div>
      ) : (
        <>
          <div className="card" style={{ background: '#E8F5E9' }}>
            <div style={{ display: 'flex', alignItems: 'center', marginBottom: 12 }}>
              <div style={{ fontSize: 36, marginRight: 12 }}>👤</div>
              <div>
                <div style={{ fontSize: 18, fontWeight: 600 }}>{target.name}</div>
                <div style={{ color: '#5A6069' }}>{target.department} · {target.employee_no}</div>
              </div>
            </div>
            <div style={{ display: 'flex', justifyContent: 'space-between' }}>
              <div>
                <div style={{ fontSize: 13, color: '#6B7280' }}>目前积分</div>
                <div style={{ fontSize: 24, fontWeight: 700, color: '#C2410C' }}>{target.current_points}</div>
              </div>
              <div>
                <div style={{ fontSize: 13, color: '#6B7280' }}>可用积分</div>
                <div style={{ fontSize: 24, fontWeight: 700, color: '#0F7B5F' }}>
                  {target.current_points - target.locked_points}
                </div>
              </div>
            </div>
          </div>

          {!assignedGame && (
            <div className="card">
              <h3 style={{ marginBottom: 12 }}>选择游戏</h3>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
                {GAMES.map((g) => {
                  const used = attemptsOf(g.name)
                  const done = used >= 2
                  return (
                    <button
                      key={g.name}
                      className="btn"
                      disabled={done}
                      style={{
                        flex: '0 0 auto',
                        padding: '8px 16px',
                        background: done ? '#e8e8e8' : selectedGame === g.name ? '#FF6B35' : '#f0f0f0',
                        color: done ? '#aaa' : selectedGame === g.name ? 'white' : '#333',
                        fontSize: 14,
                        width: 'auto',
                        opacity: done ? 0.6 : 1,
                        cursor: done ? 'not-allowed' : 'pointer'
                      }}
                      onClick={() => !done && setSelectedGame(g.name)}
                    >
                      {g.name} {used}/2{used === 1 ? ' · 可再参加 1 次' : ''}
                    </button>
                  )
                })}
              </div>
            </div>
          )}

          {assignedGame && (
            <div className="card" style={{ background: '#F3E8FF', border: '1px solid #E9D5FF' }}>
              <div style={{ fontSize: 13, color: '#7C3AED', fontWeight: 600 }}>本关主负责游戏</div>
              <div style={{ fontSize: 22, fontWeight: 800, color: '#6D28D9', marginTop: 2 }}>{assignedGame.name}</div>
              <div style={{ fontSize: 13, color: '#8B5CF6', marginTop: 2 }}>直接选择下方加分档位，无需再选游戏</div>
            </div>
          )}

          {activeGame && (() => {
            const used = attemptsOf(activeGame.name)
            const done = used >= 2
            return (
              <div className="card">
                <h3 style={{ marginBottom: 12 }}>
                  {activeGame.name} · 选择加分
                  <span style={{ fontSize: 13, color: '#6B7280', fontWeight: 400, marginLeft: 8 }}>已参加 {used}/2</span>
                </h3>
                <div className="btn-grid">
                  {activeGame.options.map((o) => (
                    <button
                      key={o.points}
                      className="btn btn-success"
                      disabled={done || adding}
                      onClick={() => handleAddPoint(o.points)}
                    >
                      {adding ? '加分中…' : `+${o.points} 分 · ${o.label}`}
                    </button>
                  ))}
                </div>
                {done && (
                  <p style={{ fontSize: 13, color: '#6B7280', marginTop: 8 }}>本员工该项目已完成 2 次，不可再加分。</p>
                )}
              </div>
            )
          })()}

          <div style={{ margin: '12px 0' }}>
            <button className="btn btn-outline" onClick={reset}>扫描下一位员工</button>
          </div>

          {completedGames.length > 0 && (
            <div className="card">
              <h3 style={{ marginBottom: 12 }}>已加分项目</h3>
              {completedGames.map((rec) => (
                <div className="list-item" key={rec.id}>
                  <div style={{ flex: 1 }}>
                    <div style={{ fontWeight: 500, fontSize: 14 }}>
                      {rec.game_name}
                      <span style={{ color: '#0F7B5F', fontWeight: 600, marginLeft: 8 }}>
                        +{rec.points}
                      </span>
                    </div>
                    <div style={{ fontSize: 11, color: '#6B7280', marginTop: 2 }}>
                      {new Date(rec.created_at).toLocaleString('zh-CN')} · 操作人 {rec.operator}
                    </div>
                  </div>
                  {canRevoke(rec) ? (
                    <button
                      className="btn btn-outline"
                      style={{ width: 'auto', padding: '6px 10px', fontSize: 13, color: '#E63946', borderColor: '#E63946' }}
                      onClick={() => handleRevoke(rec)}
                    >
                      撤销
                    </button>
                  ) : (
                    <span style={{ fontSize: 13, color: '#6B7280' }}>需管理员撤销</span>
                  )}
                </div>
              ))}
            </div>
          )}
        </>
      )}
    </div>
  )
}
