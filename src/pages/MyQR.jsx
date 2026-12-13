import { useNavigate } from 'react-router-dom'
import { QRCodeSVG } from 'qrcode.react'
import { useAuth } from '../context/AuthContext'

export default function MyQR() {
  const { employee } = useAuth()
  const navigate = useNavigate()

  return (
    <div className="app-container">
      <div className="navbar">
        <button className="back-btn" onClick={() => navigate('/')}>←</button>
        <span className="title">我的二维码</span>
        <span></span>
      </div>

      <div className="card" style={{ padding: 0, overflow: 'hidden' }}>
        {/* 金色抬头：与数钱大作战同一套配色，突出这是要出示给关主的页面 */}
        <div
          style={{
            background: 'linear-gradient(135deg,#FFD166,#FF8F1F)',
            color: '#3A1600',
            padding: '18px 20px 16px',
            textAlign: 'center'
          }}
        >
          <div style={{ fontSize: 20, fontWeight: 800 }}>{employee?.name}</div>
          <div style={{ fontSize: 13, marginTop: 4, color: '#6B3A00' }}>
            {employee?.department} · {employee?.employee_no}
          </div>
        </div>

        <div style={{ textAlign: 'center', padding: '24px 20px 26px' }}>
          <div
            style={{
              padding: 16,
              background: 'white',
              borderRadius: 12,
              display: 'inline-block',
              border: '2px solid #FFD9A8',
              boxShadow: '0 12px 28px rgba(255,143,31,.18)'
            }}
          >
            <QRCodeSVG value={employee?.employee_no || ''} size={220} level="M" />
          </div>

          <div style={{ marginTop: 18 }}>
            <span
              style={{
                display: 'inline-block',
                background: '#FFF4E0',
                color: '#8A4B00',
                fontWeight: 700,
                fontSize: 15,
                padding: '8px 16px',
                borderRadius: 999
              }}
            >
              请将此码出示给关主扫描
            </span>
          </div>
          <div style={{ color: '#6B7280', fontSize: 13, marginTop: 10, lineHeight: 1.6 }}>
            扫描后可获得游戏积分<br />
            如果关主扫不到，请调高屏幕亮度
          </div>
        </div>
      </div>
    </div>
  )
}
