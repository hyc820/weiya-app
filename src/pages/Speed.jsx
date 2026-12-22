import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useAuth } from '../context/AuthContext'
import { supabase, db } from '../lib/supabase'

const RUNS = 5

const TESTS = [
  { key: 'items', label: '拍品列表', needAuth: false, run: () => supabase.from('auction_items_public').select('*') },
  { key: 'announcements', label: '活动公告', needAuth: false, run: () => db.getAnnouncements() },
  { key: 'winners', label: '得标结果', needAuth: false, run: () => supabase.rpc('get_winners_public') },
  { key: 'bidOpen', label: '出价开关', needAuth: false, run: () => db.getBidOpenMap() },
  { key: 'moneyGame', label: '数钱大作战场次', needAuth: false, run: () => db.getCurrentGameSession() },
  { key: 'myBids', label: '我的出价', needAuth: true, run: () => db.getMyBids() },
  { key: 'myPoints', label: '我的积分流水', needAuth: true, run: () => db.getMyPointHistory() },
  { key: 'myDeposits', label: '我的定金', needAuth: true, run: (emp) => db.getMyDeposits(emp.id) }
]

const level = (ms) => (ms < 150 ? 'good' : ms < 400 ? 'warn' : 'bad')
const levelText = { good: '快', warn: '可用', bad: '偏慢' }
const levelColor = { good: '#0F7B5F', warn: '#B45309', bad: '#DC2626' }
const levelBg = { good: '#DCFCE7', warn: '#FEF3C7', bad: '#FEE2E2' }

export default function Speed() {
  const navigate = useNavigate()
  const { employee } = useAuth()
  const [rows, setRows] = useState([])
  const [running, setRunning] = useState(false)
  const [progress, setProgress] = useState('')
  const [finishedAt, setFinishedAt] = useState('')

  useEffect(() => {
    if (running) return
    start()
    // 身份就绪后自动重测一次，避免登录信息晚到导致「我的」几项被跳过
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [employee?.id])

  const start = async () => {
    setRunning(true)
    setFinishedAt('')
    const result = []
    setRows([])
    for (const t of TESTS) {
      if (t.needAuth && !employee?.id) {
        result.push({ key: t.key, label: t.label, skipped: true })
        setRows([...result])
        continue
      }
      setProgress(t.label)
      const samples = []
      let error = ''
      for (let i = 0; i < RUNS; i++) {
        const t0 = performance.now()
        try {
          await t.run(employee)
          samples.push(performance.now() - t0)
        } catch (e) {
          error = e.message || '请求失败'
          break
        }
      }
      // 第一次包含建连开销，单独展示，中位数用后 4 次
      const warm = samples.slice(1)
      const sorted = [...(warm.length ? warm : samples)].sort((a, b) => a - b)
      const median = sorted[Math.floor(sorted.length / 2)] || 0
      result.push({
        key: t.key,
        label: t.label,
        first: samples[0] ? Math.round(samples[0]) : null,
        median: Math.round(median),
        min: warm.length ? Math.round(Math.min(...warm)) : null,
        max: warm.length ? Math.round(Math.max(...warm)) : null,
        error
      })
      setRows([...result])
    }
    setProgress('')
    setFinishedAt(new Date().toLocaleString('zh-CN'))
    setRunning(false)
  }

  const tested = rows.filter((r) => !r.skipped && !r.error && r.median)
  const avg = tested.length ? Math.round(tested.reduce((s, r) => s + r.median, 0) / tested.length) : 0
  const worst = tested.length ? tested.reduce((a, b) => (a.median > b.median ? a : b)) : null

  return (
    <div className="app-container">
      <div className="navbar">
        <button className="back-btn" onClick={() => navigate('/admin')}>←</button>
        <span className="title">📶 网络测速</span>
        <span></span>
      </div>

      <div className="card" style={{ margin: 12 }}>
        <div style={{ fontSize: 13, color: '#6B7280', lineHeight: 1.8 }}>
          <div>测的是「手机 → 数据库」的实际往返耗时（每项 {RUNS} 次，取中位数）</div>
          <div>同一网络多测几次更准；建议在会场用现场 WiFi / 4G 各测一次</div>
        </div>
        <div style={{ marginTop: 10, fontSize: 12, color: '#9CA3AF', lineHeight: 1.7, wordBreak: 'break-all' }}>
          <div>当前账号：{employee?.name || '-'}（{employee?.role || '-'}）</div>
          <div>设备：{navigator.userAgent}</div>
          {finishedAt && <div>完成时间：{finishedAt}</div>}
        </div>
        <button className="btn btn-primary" style={{ marginTop: 12 }} disabled={running} onClick={start}>
          {running ? `测速中… ${progress}` : '重新测速'}
        </button>
      </div>

      {avg > 0 && (
        <div className="card" style={{ margin: 12, marginTop: 0 }}>
          <div style={{ display: 'flex', alignItems: 'baseline', gap: 8 }}>
            <span style={{ fontSize: 13, color: '#6B7280' }}>平均单次请求</span>
            <span style={{ fontSize: 30, fontWeight: 700, color: levelColor[level(avg)] }}>{avg}</span>
            <span style={{ fontSize: 13, color: '#6B7280' }}>毫秒</span>
            <span className="badge" style={{ background: levelBg[level(avg)], color: levelColor[level(avg)] }}>
              {levelText[level(avg)]}
            </span>
          </div>
          {worst && (
            <div style={{ marginTop: 6, fontSize: 13, color: '#6B7280' }}>
              最慢：{worst.label} {worst.median}ms
            </div>
          )}
          <div style={{ marginTop: 8, fontSize: 12, color: '#9CA3AF', lineHeight: 1.7 }}>
            <div>· 150ms 以内：体验很好，无需迁移</div>
            <div>· 150～400ms：可用，建议继续合并请求</div>
            <div>· 超过 400ms：明显偏慢，可考虑换更近的数据中心</div>
          </div>
        </div>
      )}

      <div className="card" style={{ margin: 12, marginTop: 0 }}>
        {rows.length === 0 && <div className="empty">准备中…</div>}
        {rows.map((r) => (
          <div key={r.key} className="list-item" style={{ padding: '12px 4px' }}>
            <div>
              <div style={{ fontWeight: 500 }}>{r.label}</div>
              {r.skipped && <div style={{ fontSize: 12, color: '#9CA3AF' }}>未登录，跳过</div>}
              {r.error && <div style={{ fontSize: 12, color: '#DC2626' }}>失败：{r.error}</div>}
              {!r.skipped && !r.error && (
                <div style={{ fontSize: 12, color: '#9CA3AF' }}>
                  首次 {r.first}ms · 最快 {r.min}ms · 最慢 {r.max}ms
                </div>
              )}
            </div>
            {!r.skipped && !r.error && (
              <div style={{ textAlign: 'right', flexShrink: 0, whiteSpace: 'nowrap' }}>
                <div style={{ fontSize: 18, fontWeight: 700, color: levelColor[level(r.median)] }}>{r.median}ms</div>
                <div style={{ fontSize: 11, color: levelColor[level(r.median)] }}>{levelText[level(r.median)]}</div>
              </div>
            )}
          </div>
        ))}
      </div>
    </div>
  )
}
