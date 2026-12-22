import { createContext, useContext, useState, useEffect } from 'react'
import { supabase, db, setSessionToken, getSessionToken } from '../lib/supabase'

const AuthContext = createContext(null)

export function AuthProvider({ children }) {
  const [employee, setEmployee] = useState(null)
  const [loading, setLoading] = useState(true)

  // 启动时检查本地存储是否有登录信息
  useEffect(() => {
    const saved = localStorage.getItem('weiya_employee')
    const token = getSessionToken()
    // 有员工信息但没有会话令牌，说明是旧版本残留，要求重新登录
    if (saved && token) {
      try {
        setEmployee(JSON.parse(saved))
      } catch (e) {
        localStorage.removeItem('weiya_employee')
      }
    } else if (saved && !token) {
      localStorage.removeItem('weiya_employee')
    }
    setLoading(false)
  }, [])

  // 工号 + 姓名（+ 管理口令）登录：一次请求完成查询、姓名校验、签到和排名计算
  const login = async (employeeNo, name, pin) => {
    const { data, error } = await supabase.rpc('login_employee', {
      p_employee_no: employeeNo.trim(),
      p_name: (name || '').trim(),
      p_pin: (pin || '').trim() || null
    })

    if (error) {
      const msg = error.message || ''
      if (msg.includes('姓名与工号不匹配')) throw new Error('姓名与工号不匹配，请重新输入')
      if (msg.includes('工号不存在')) throw new Error('工号不存在，请联系管理员')
      if (msg.includes('请输入管理口令')) throw new Error('该账号为管理账号，请填写管理口令')
      if (msg.includes('管理口令不正确')) throw new Error('管理口令不正确')
      if (msg.includes('管理口令尚未初始化')) throw new Error('管理口令尚未初始化，请联系技术负责人')
      if (/abort|aborted|timeout|timed out|failed to fetch|network/i.test(msg)) {
        throw new Error('网络超时或异常，请重试')
      }
      throw new Error(msg || '登录失败')
    }

    const emp = data && data[0]
    if (!emp) throw new Error('工号不存在，请联系管理员')

    if (emp.session_token) setSessionToken(emp.session_token)
    localStorage.setItem('weiya_employee', JSON.stringify(emp))
    setEmployee(emp)
    return emp
  }

  // 退出登录：同时作废服务端令牌
  const logout = () => {
    db.logoutSession()
    setSessionToken('')
    localStorage.removeItem('weiya_employee')
    setEmployee(null)
  }

  // 刷新员工信息（积分变动后调用，一次请求同时刷新排名）
  const refreshEmployee = async () => {
    if (!employee) return
    const { data, error } = await supabase.rpc('get_employee_profile', {
      p_employee_id: employee.id
    })
    if (error) {
      const msg = error.message || ''
      // 会话过期：清除本地登录态，让路由跳回登录页
      if (msg.includes('登录已失效')) {
        logout()
      }
      return
    }
    const emp = data && data[0]
    if (emp) {
      localStorage.setItem('weiya_employee', JSON.stringify({ ...emp, session_token: employee.session_token }))
      setEmployee({ ...emp, session_token: employee.session_token })
    }
  }

  return (
    <AuthContext.Provider value={{ employee, login, logout, refreshEmployee, loading }}>
      {children}
    </AuthContext.Provider>
  )
}

export function useAuth() {
  return useContext(AuthContext)
}
