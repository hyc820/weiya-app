import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useAuth } from '../context/AuthContext'
import { useBrand, brandText } from '../context/BrandContext'

export default function Login() {
  const [employeeNo, setEmployeeNo] = useState('')
  const [name, setName] = useState('')
  const [error, setError] = useState('')
  const { login, employee, logout } = useAuth()
  const { brand } = useBrand()
  const navigate = useNavigate()

  const doLogin = async (empNo, empName) => {
    if (!empNo.trim()) {
      setError('请输入工号')
      return
    }
    if (!empName.trim()) {
      setError('请输入姓名')
      return
    }
    try {
      const emp = await login(empNo, empName)
      navigate(emp?.role === 'display' ? '/display' : '/')
    } catch (e) {
      setError(e.message || '登录失败')
    }
  }

  const handleLogin = (e) => {
    e.preventDefault()
    doLogin(employeeNo, name)
  }

  return (
    <div style={{ minHeight: '100vh', background: 'linear-gradient(135deg, #c2410c, #9c3408)' }}>
      <div className="app-container" style={{ background: 'transparent', paddingBottom: 0 }}>
        <div style={{ minHeight: '100vh', display: 'flex', flexDirection: 'column', justifyContent: 'center', padding: '40px 24px' }}>
        <div style={{ textAlign: 'center', marginBottom: 40 }}>
          <div style={{ fontSize: 60, marginBottom: 16 }}>🎉</div>
          <h1 style={{ color: 'white', fontSize: 28, marginBottom: 8 }}>{brandText(brand, '尾牙', { short: true })}</h1>
          <h2 style={{ color: 'white', fontSize: 18, fontWeight: 400, opacity: 0.9 }}>积分竞技暨竞标平台</h2>
        </div>

        <div className="card">
          {employee && (
            <div
              style={{
                marginBottom: 16,
                padding: '10px 12px',
                background: '#FFF8E1',
                border: '1px solid #F3E1B5',
                borderRadius: 8,
                fontSize: 13,
                color: '#8A5A00',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: 8
              }}
            >
              <span style={{ minWidth: 0 }}>
                当前已登录：{employee.name}（{employee.employee_no}）
              </span>
              <button
                type="button"
                className="btn btn-secondary"
                style={{ width: 'auto', padding: '4px 10px', fontSize: 13 }}
                onClick={logout}
              >退出</button>
            </div>
          )}

          <form onSubmit={handleLogin}>
            <div style={{ marginBottom: 16 }}>
              <label style={{ display: 'block', marginBottom: 8, color: '#5A6069', fontSize: 14 }}>请输入您的工号</label>
              <input
                className="input"
                placeholder="例如：EMP001"
                value={employeeNo}
                onChange={(e) => setEmployeeNo(e.target.value)}
                autoCapitalize="characters"
              />
            </div>

            <div style={{ marginBottom: 16 }}>
              <label style={{ display: 'block', marginBottom: 8, color: '#5A6069', fontSize: 14 }}>请输入您的姓名</label>
              <input
                className="input"
                placeholder="与管理员导入的名单一致"
                value={name}
                onChange={(e) => setName(e.target.value)}
              />
            </div>

            {error && <div style={{ color: '#E63946', fontSize: 14, marginBottom: 12 }}>{error}</div>}

            <button className="btn btn-primary" type="submit">登 录</button>
          </form>

          <p style={{ textAlign: 'center', color: '#6B7280', fontSize: 13, marginTop: 16 }}>
            {employee
              ? '直接输入其他工号与姓名登录，会切换当前账号'
              : '工号与姓名由管理员提前导入，两项都需填写且必须对应'}
          </p>
        </div>
        </div>
      </div>
    </div>
  )
}
