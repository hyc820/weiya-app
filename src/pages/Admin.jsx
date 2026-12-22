import { useEffect, useState } from 'react'
import { useNavigate, useLocation } from 'react-router-dom'
import { useAuth } from '../context/AuthContext'
import { useBrand, brandText } from '../context/BrandContext'
import { supabase, db } from '../lib/supabase'
import { adminItemLabel } from '../lib/itemName'
import { GAMES } from '../lib/games'

const ROLE_MAP = {
  admin: 'admin',
  管理员: 'admin',
  gamemaster: 'gamemaster',
  关主: 'gamemaster',
  employee: 'employee',
  员工: 'employee',
  display: 'display',
  展示: 'display'
}

function parseEmployeeCsv(text) {
  const lines = text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean)
  if (lines.length === 0) return { rows: [], errors: [] }

  const delim = lines[0].includes('\t') ? '\t' : ','
  const rows = []
  const errors = []

  lines.forEach((line, idx) => {
    const cells = line.split(delim).map((c) => c.trim().replace(/^"(.*)"$/, '$1'))
    if (idx === 0 && /^(工号|employee_?no)$/i.test(cells[0])) return

    const employeeNo = cells[0] || ''
    const name = cells[1] || ''
    const department = cells[2] || ''
    const roleRaw = cells[3] || ''

    if (!employeeNo || !name) {
      errors.push(`第 ${idx + 1} 行：工号或姓名为空`)
      return
    }

    const role =
      ROLE_MAP[roleRaw] ||
      ROLE_MAP[roleRaw.toLowerCase()] ||
      (roleRaw ? '' : 'employee')

    if (!role) {
      errors.push(`第 ${idx + 1} 行：角色「${roleRaw}」无效（admin / gamemaster / employee）`)
      return
    }

    rows.push({
      employee_no: employeeNo.toUpperCase(),
      name,
      department,
      role
    })
  })

  return { rows, errors }
}

export default function Admin() {
  const { employee, refreshEmployee } = useAuth()
  const { brand, applyBrand } = useBrand()
  const navigate = useNavigate()
  const location = useLocation()
  const [tab, setTab] = useState(null)
  const [employees, setEmployees] = useState([])
  const [empKeyword, setEmpKeyword] = useState('')
  const [bidOpenMap, setBidOpenMap] = useState({})
  const [bidGlobalOpen, setBidGlobalOpen] = useState(true)
  const [items, setItems] = useState([])
  const [records, setRecords] = useState([])
  const [gameRecords, setGameRecords] = useState([])
  const [announcements, setAnnouncements] = useState([])
  const [showAnnouncementForm, setShowAnnouncementForm] = useState(false)
  const [announcementForm, setAnnouncementForm] = useState({
    id: null,
    title: '',
    content: '',
    sort: '0',
    active: true
  })
  const [recordKeyword, setRecordKeyword] = useState('')
  const [importText, setImportText] = useState('')
  const [importPreview, setImportPreview] = useState({ rows: [], errors: [] })
  const [importing, setImporting] = useState(false)
  const [showItemForm, setShowItemForm] = useState(false)
  const [showSettledItems, setShowSettledItems] = useState(false)
  const [form, setForm] = useState({ name: '', base: '100', start: '', isBlind: false, isTrial: false, isSealed: false, imageUrl: '', seq: '', deposit: '' })
  const [imageUploading, setImageUploading] = useState(false)
  const [message, setMessage] = useState('')

  // ===== 积分预算 =====
  const [budgetStats, setBudgetStats] = useState(null)
  const [budgetInput, setBudgetInput] = useState('')

  // ===== 拍卖出价台阶 =====
  const [bidStep, setBidStep] = useState(null)
  const [bidStepInput, setBidStepInput] = useState('')

  // ===== 活动数据重置 =====
  const [resetPreview, setResetPreview] = useState(null)
  const [resetConfirm, setResetConfirm] = useState('')
  const [resetBusy, setResetBusy] = useState(false)

  // ===== 热场游戏 =====
  const [gameSessions, setGameSessions] = useState([])
  const [gameCurrent, setGameCurrent] = useState(null)
  const [gameTop, setGameTop] = useState([])
  const [gameStats, setGameStats] = useState({ participant_count: 0, total_score: 0, max_combo: 0 })
  const [gameLobbyCount, setGameLobbyCount] = useState(0)
  const [gameBusy, setGameBusy] = useState(false)

  // ===== 展示大屏遥控 =====
  const [displayMode, setDisplayMode] = useState('idle')
  const [screenBusy, setScreenBusy] = useState(false)

  // ===== 品牌设置（年份 + 公司全称 / 简称） =====
  const [brandYear, setBrandYear] = useState(brand?.year || '2027')
  const [brandCompany, setBrandCompany] = useState(brand?.company || '')
  const [brandCompanyShort, setBrandCompanyShort] = useState(brand?.company_short || '')
  const [brandBusy, setBrandBusy] = useState(false)

  useEffect(() => {
    setBrandYear(brand?.year || '2027')
    setBrandCompany(brand?.company || '')
    setBrandCompanyShort(brand?.company_short || '')
  }, [brand?.year, brand?.company, brand?.company_short])

  // ===== 弹幕管理 =====
  const [danmakuMode, setDanmakuMode] = useState('off')
  const [danmakuList, setDanmakuList] = useState([])
  const [danmakuWords, setDanmakuWords] = useState('')
  const [danmakuBusy, setDanmakuBusy] = useState(false)
  const [officialText, setOfficialText] = useState('')
  const [danmakuConfig, setDanmakuConfig] = useState({ speed: 1, density: 1 })
  const [configBusy, setConfigBusy] = useState(false)
  const [gameForm, setGameForm] = useState({
    title: '数钱大作战',
    duration: 30,
    rewards: [
      { from: 1, to: 1, points: 300 },
      { from: 2, to: 3, points: 200 },
      { from: 4, to: 10, points: 100 }
    ]
  })

  const GAME_STATUS = {
    waiting: '待开始',
    running: '进行中',
    settled: '已结算',
    cancelled: '已取消'
  }

  const TYPE_LABEL = {
    checkin: '签到奖励',
    game: '游戏',
    game_bonus: '游戏通关奖励',
    game_revoke: '撤销游戏加分',
    auction: '竞标',
    admin: '管理员调整',
    refund: '回馈'
  }

  const SCREEN_LABEL = {
    idle: '待机欢迎页',
    game: '游戏画面',
    auction: '拍卖画面',
    photos: '照片墙'
  }

  const DANMAKU_LABEL = {
    off: '关闭',
    top: '顶部',
    bottom: '底部',
    full: '全屏'
  }

  const DENSITY_OPTIONS = [
    { label: '低', value: 0.7 },
    { label: '标准', value: 1 },
    { label: '高', value: 1.4 }
  ]

  const SPEED_OPTIONS = [
    { label: '慢', value: 0.8 },
    { label: '标准', value: 1 },
    { label: '快', value: 1.3 }
  ]

  const TABS = [
    { key: 'employees', icon: '👥', label: '员工管理', desc: '积分调整、名单' },
    { key: 'items', icon: '🎁', label: '商品管理', desc: '新增、结标、删除' },
    { key: 'budget', icon: '💰', label: '积分预算', desc: '上限、发放统计' },
    { key: 'games', icon: '🎮', label: '游戏记录', desc: '撤销加分' },
    { key: 'announcements', icon: '📢', label: '活动公告', desc: '编辑、隐藏' },
    { key: 'danmaku', icon: '💬', label: '弹幕管理', desc: '模式、删单条、清空' },
    { key: 'money', icon: '💴', label: '热场游戏', desc: '发起、结算数钱' },
    { key: 'tools', icon: '🛠️', label: '维护工具', desc: '刷新排名、导入' },
    { key: 'records', icon: '📋', label: '积分记录', desc: '流水查询、导出' }
  ]

  const openTab = (key) => {
    setTab(key)
    if (key === 'employees') loadEmployees()
    if (key === 'items') { loadItems(); loadBidStep() }
    if (key === 'budget') loadBudget()
    if (key === 'records') loadRecords()
    if (key === 'games') loadGameRecords()
    if (key === 'announcements') loadAnnouncements()
    if (key === 'danmaku') loadDanmakuAdmin(true)
    if (key === 'money') loadGameAdmin()
    if (key === 'tools') { loadResetPreview(); loadBidStep() }
  }

  // 从商品详情返回时，按 URL 参数恢复到对应页签
  useEffect(() => {
    const t = new URLSearchParams(location.search).get('tab')
    if (t && TABS.some((x) => x.key === t)) openTab(t)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const showMsg = (msg) => {
    setMessage(msg)
    setTimeout(() => setMessage(''), 2500)
  }

  const fmtCount = (value) => Number(value || 0).toLocaleString('zh-CN')

  // ===== 品牌设置（年份 + 公司全称 / 简称） =====
  const handleSaveBrand = async () => {
    if (brandBusy) return
    setBrandBusy(true)
    try {
      const saved = await db.setBrandConfig(brandYear, brandCompany, brandCompanyShort, employee.id)
      applyBrand(saved || { year: brandYear, company: brandCompany, company_short: brandCompanyShort })
      showMsg('✅ 品牌信息已更新，手机端与大屏已同步')
    } catch (e) {
      showMsg('❌ ' + e.message)
    } finally {
      setBrandBusy(false)
    }
  }

  // ===== 展示大屏遥控 =====
  const loadDisplayMode = async () => {
    try {
      const m = await db.getDisplayMode()
      setDisplayMode(m)
    } catch {
      // 网络抖动时忽略
    }
  }

  // 后台常驻轮询：大屏模式 + 自动截标兜底，合并成一个 4 秒循环，页面隐藏时暂停
  useEffect(() => {
    let settling = false
    loadDisplayMode()
    const timer = setInterval(async () => {
      if (document.hidden) return
      loadDisplayMode()
      if (settling) return
      settling = true
      try {
        const r = await db.autoSettleExpiredAuctions()
        if (r?.settled_count > 0) {
          showMsg('⏱ 自动截标完成：' + (r.messages || []).join('；'))
          loadItems()
        }
      } catch {
        // 忽略网络抖动
      } finally {
        settling = false
      }
    }, 4000)
    return () => clearInterval(timer)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [employee?.id])

  const switchScreen = async (next) => {
    if (screenBusy) return
    setScreenBusy(true)
    setDisplayMode(next)
    try {
      await db.setDisplayMode(employee.id, next)
      showMsg(`✅ 大屏已切换到「${SCREEN_LABEL[next]}」`)
    } catch (e) {
      showMsg('❌ ' + e.message)
      loadDisplayMode()
    } finally {
      setScreenBusy(false)
    }
  }

  // ===== 弹幕管理 =====
  const loadDanmakuAdmin = async (withWords = false) => {
    try {
      if (withWords) {
        const [s, cfg] = await Promise.all([
          db.getDanmakuSettings(employee.id),
          db.getDanmakuConfig()
        ])
        setDanmakuWords(s.words || '')
        setDanmakuConfig({
          speed: Number(cfg.speed) || 1,
          density: Number(cfg.density) || 1
        })
      }
      const [m, list] = await Promise.all([
        db.getDanmakuMode(),
        db.getDanmakuAdmin(employee.id)
      ])
      setDanmakuMode(m)
      setDanmakuList(list)
    } catch (e) {
      showMsg('❌ ' + e.message)
    }
  }

  // 商品管理：停留时每 5 秒同步拍品状态、当前出价与大屏上架情况
  useEffect(() => {
    if (tab !== 'items') return
    const timer = setInterval(() => {
      if (document.hidden) return
      loadItems()
    }, 5000)
    return () => clearInterval(timer)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tab])

  useEffect(() => {
    if (tab !== 'danmaku') return
    loadDanmakuAdmin(true)
    const timer = setInterval(() => {
      if (document.hidden) return
      loadDanmakuAdmin(false)
    }, 3000)
    return () => clearInterval(timer)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tab])

  const switchDanmaku = async (next) => {
    if (danmakuBusy) return
    setDanmakuBusy(true)
    try {
      await db.setDanmakuMode(employee.id, next)
      setDanmakuMode(next)
      showMsg(`✅ 大屏弹幕：${DANMAKU_LABEL[next]}`)
    } catch (e) {
      showMsg('❌ ' + e.message)
    } finally {
      setDanmakuBusy(false)
    }
  }

  const handleDeleteDanmaku = async (m) => {
    if (!confirm(`确认删除「${m.name}：${m.content}」？`)) return
    try {
      const msg = await db.deleteDanmaku(m.id, employee.id)
      showMsg('✅ ' + msg)
      loadDanmakuAdmin(false)
    } catch (e) {
      showMsg('❌ ' + e.message)
    }
  }

  const handleClearDanmaku = async () => {
    if (!confirm('确认清空全部弹幕？此操作不可恢复。')) return
    try {
      const msg = await db.clearDanmaku(employee.id)
      showMsg('✅ ' + msg)
      loadDanmakuAdmin(false)
    } catch (e) {
      showMsg('❌ ' + e.message)
    }
  }

  const handleSaveDanmakuWords = async () => {
    try {
      const msg = await db.setDanmakuBlockedWords(employee.id, danmakuWords)
      showMsg('✅ ' + msg)
    } catch (e) {
      showMsg('❌ ' + e.message)
    }
  }

  const handleSendOfficial = async () => {
    const content = officialText.trim()
    if (!content) {
      showMsg('❌ 请输入官方弹幕内容')
      return
    }
    try {
      await db.sendOfficialDanmaku(employee.id, content)
      setOfficialText('')
      showMsg('✅ 官方弹幕已发送')
      loadDanmakuAdmin(false)
    } catch (e) {
      showMsg('❌ ' + e.message)
    }
  }

  const handleSaveDanmakuConfig = async () => {
    if (configBusy) return
    setConfigBusy(true)
    try {
      await db.setDanmakuConfig(employee.id, danmakuConfig.speed, danmakuConfig.density)
      showMsg('✅ 大屏弹幕节奏已更新')
    } catch (e) {
      showMsg('❌ ' + e.message)
    } finally {
      setConfigBusy(false)
    }
  }

  const blockedWordList = danmakuWords
    .split(/[,，\n\r]+/)
    .map((w) => w.trim().toLowerCase())
    .filter(Boolean)
  const isHitBlockedWord = (content) => {
    const text = (content || '').toLowerCase()
    return blockedWordList.some((w) => text.includes(w))
  }

  // ===== 员工管理 =====
  const loadEmployees = async () => {
    try {
      const list = await db.getEmployeesList(employee.id)
      setEmployees(list)
    } catch (e) {
      // 轮询失败（如会话过期）不打断页面
    }
  }

  // 员工管理页即实时积分排名：每 5 秒自动刷新
  useEffect(() => {
    if (tab !== 'employees') return
    loadEmployees()
    const timer = setInterval(() => {
      if (document.hidden) return
      loadEmployees()
    }, 5000)
    return () => clearInterval(timer)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tab])

  // 强制某位员工退出登录（清空其会话，用于缓存卡死或账号被误登）
  const handleKick = async (emp) => {
    if (!confirm(`确认强制「${emp.name}」退出登录？\n对方需要重新输入工号和姓名才能继续使用。`)) return
    try {
      const msg = await db.kickEmployeeSessions(employee.id, emp.id)
      showMsg('✅ ' + msg)
      loadEmployees()
    } catch (e) {
      showMsg('❌ ' + e.message)
    }
  }

  // 清空除管理员本人外的全部登录态
  const handleKickAll = async () => {
    if (!confirm('确认清空除你之外所有员工的登录状态？\n所有人需要重新登录才能继续操作。')) return
    try {
      const msg = await db.kickAllSessions(employee.id)
      showMsg('✅ ' + msg)
      loadEmployees()
    } catch (e) {
      showMsg('❌ ' + e.message)
    }
  }

  const handleAdjustPoint = async (empId, name) => {    const pts = prompt(`请输入要调整的积分（正数=加分，负数=扣分）\n员工：${name}`)
    if (pts === null) return
    const num = parseInt(pts)
    if (isNaN(num)) {
      showMsg('请输入有效数字')
      return
    }
    const remark = prompt('调整原因（选填）：') || ''
    try {
      await db.adjustPoints(empId, num, employee.name, remark)
      showMsg(`✅ ${name} 积分已调整 ${num > 0 ? '+' : ''}${num}`)
      loadEmployees()
    } catch (e) {
      showMsg('❌ ' + e.message)
    }
  }

  // ===== 游戏记录 =====
  const loadGameRecords = async () => {
    try {
      const list = await db.getGameRecordList(employee.id, 500)
      setGameRecords(
        list.map((r) => ({
          ...r,
          employees: { name: r.emp_name, employee_no: r.emp_no, department: r.emp_dept }
        }))
      )
    } catch (e) {
      // 忽略
    }
  }

  const handleRevokeGame = async (rec) => {
    const empName = rec.employees?.name || '该员工'
    if (!confirm(`确认撤销「${empName}」在「${rec.game_name}」的 +${rec.points} 分？\n撤销后积分扣回，该员工可重新参与此游戏。`)) return
    try {
      const msg = await db.revokeGamePoint(rec.id, employee.id)
      showMsg('✅ ' + msg)
      loadGameRecords()
      loadEmployees()
    } catch (e) {
      showMsg('❌ ' + e.message)
    }
  }

  // ===== 活动公告 =====
  const loadAnnouncements = async () => {
    try {
      const list = await db.getAnnouncementsAdmin(employee.id)
      setAnnouncements(list)
    } catch (e) {
      // 忽略
    }
  }

  const openAnnouncementForm = (a = null) => {
    setAnnouncementForm(
      a
        ? {
            id: a.id,
            title: a.title,
            content: a.content,
            sort: String(a.sort_order),
            active: a.is_active
          }
        : { id: null, title: '', content: '', sort: '0', active: true }
    )
    setShowAnnouncementForm(true)
  }

  const handleSaveAnnouncement = async () => {
    if (!announcementForm.title.trim() || !announcementForm.content.trim()) {
      showMsg('❌ 标题和内容不能为空')
      return
    }
    try {
      await db.saveAnnouncement({
        id: announcementForm.id,
        title: announcementForm.title,
        content: announcementForm.content,
        sortOrder: Number(announcementForm.sort) || 0,
        isActive: announcementForm.active,
        operatorId: employee.id
      })
      showMsg('✅ 公告已保存')
      setShowAnnouncementForm(false)
      loadAnnouncements()
    } catch (e) {
      showMsg('❌ ' + e.message)
    }
  }

  const handleDeleteAnnouncement = async (a) => {
    if (!confirm(`确认删除公告「${a.title}」？删除后不可恢复。`)) return
    try {
      const msg = await db.deleteAnnouncement(a.id, employee.id)
      showMsg('✅ ' + msg)
      loadAnnouncements()
    } catch (e) {
      showMsg('❌ ' + e.message)
    }
  }

  // ===== 积分预算 =====
  const loadBudget = async (syncInput = false) => {
    try {
      const s = await db.getPointsBudgetStats(employee.id)
      setBudgetStats(s)
      if (syncInput) setBudgetInput(String(s.budget ?? 0))
    } catch (e) {
      showMsg('❌ ' + e.message)
    }
  }

  useEffect(() => {
    if (tab !== 'budget') return
    loadBudget(true)
    const timer = setInterval(() => {
      if (document.hidden) return
      loadBudget(false)
    }, 5000)
    return () => clearInterval(timer)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tab])

  const handleSaveBudget = async () => {
    const num = parseInt(budgetInput, 10)
    if (isNaN(num) || num < 0) {
      showMsg('❌ 请输入不小于 0 的整数')
      return
    }
    try {
      await db.setPointsBudget(employee.id, num)
      showMsg('✅ 积分预算上限已更新')
      loadBudget(true)
    } catch (e) {
      showMsg('❌ ' + e.message)
    }
  }

  // ===== 热场游戏 =====
  const loadGameAdmin = async () => {
    try {
      const list = await db.getGameSessionsAdmin(employee.id)
      setGameSessions(list)
      const cur = list[0] || null
      setGameCurrent(cur)
      if (cur) {
        const [top, stats, lobby] = await Promise.all([
          db.getGameLeaderboard(cur.id, 10),
          db.getGameStats(cur.id),
          db.getGameLobbyCount(cur.id)
        ])
        setGameTop(top)
        setGameStats(stats)
        setGameLobbyCount(lobby)
      } else {
        setGameTop([])
        setGameStats({ participant_count: 0, total_score: 0, max_combo: 0 })
        setGameLobbyCount(0)
      }
    } catch (e) {
      showMsg('❌ ' + e.message)
    }
  }

  // 热场游戏页 2 秒轮询
  useEffect(() => {
    if (tab !== 'money') return
    loadGameAdmin()
    const timer = setInterval(() => {
      if (document.hidden) return
      loadGameAdmin()
    }, 2000)
    return () => clearInterval(timer)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tab])

  const runGameAction = async (action, successPrefix, confirmText) => {
    if (confirmText && !confirm(confirmText)) return
    if (gameBusy) return
    setGameBusy(true)
    try {
      const msg = await action()
      showMsg('✅ ' + (successPrefix || '') + (msg || ''))
      await loadGameAdmin()
      loadEmployees()
    } catch (e) {
      showMsg('❌ ' + e.message)
    } finally {
      setGameBusy(false)
    }
  }

  const handleStartGame = () =>
    runGameAction(
      () => db.startGameSession(gameCurrent.id, employee.id),
      '',
      `确认开始「${gameCurrent.title}」？开始后全员手机先进入 3 秒准备倒计时，再进入 ${gameCurrent.duration_seconds} 秒游戏，所有人同时开始、同时结束。`
    )

  const handleEndGame = () =>
    runGameAction(
      () => db.endGameSession(gameCurrent.id, employee.id),
      '',
      '确认提前结束本局？所有人立即停止，随后可结算发奖。'
    )

  const handleSettleGame = () => {
    const bands = (gameCurrent.rewards || [])
      .map((r) => `第 ${r.from}-${r.to} 名 +${r.points} 分`)
      .join('\n')
    return runGameAction(
      () => db.settleGameSession(gameCurrent.id, employee.id),
      '',
      `确认结算并发放积分？\n${bands || '（未配置奖励，不会发放积分）'}\n结算后不可重复发放。`
    )
  }

  const handleCancelGame = () =>
    runGameAction(
      () => db.cancelGameSession(gameCurrent.id, employee.id),
      '',
      '确认取消本局？取消后不发放积分。'
    )

  const handleDeleteGame = (s) => {
    const note =
      s.status === 'settled'
        ? '该局已结算，删除记录不会回收已发放的积分。'
        : '该局成绩记录将一并删除。'
    return runGameAction(
      () => db.deleteGameSession(s.id, employee.id),
      '',
      `确认删除「${s.title}」？\n${note}\n删除后不可恢复。`
    )
  }

  const copyGameConfig = (s) => {
    setGameForm({
      title: s.title,
      duration: s.duration_seconds,
      rewards: (s.rewards || []).map((r) => ({ from: r.from, to: r.to, points: r.points }))
    })
    showMsg('已复制配置，可在下方新建一局')
  }

  const handleCreateGame = async () => {
    if (gameBusy) return
    const title = gameForm.title.trim() || '数钱大作战'
    const rewards = gameForm.rewards.map((r) => ({
      from: Number(r.from),
      to: Number(r.to),
      points: Number(r.points)
    }))
    for (const r of rewards) {
      if (!r.from || !r.to || r.from < 1 || r.to < r.from || r.points < 0) {
        showMsg('❌ 奖励配置有误：名次需为正数，且结束名次不小于开始名次')
        return
      }
    }
    setGameBusy(true)
    try {
      await db.createGameSession(title, gameForm.duration, rewards, employee.id)
      showMsg('✅ 已创建新一局，可在大屏和员工端看到')
      loadGameAdmin()
    } catch (e) {
      showMsg('❌ ' + e.message)
    } finally {
      setGameBusy(false)
    }
  }

  const updateReward = (idx, key, value) => {
    setGameForm((f) => ({
      ...f,
      rewards: f.rewards.map((r, i) => (i === idx ? { ...r, [key]: value } : r))
    }))
  }

  const addReward = () => {
    setGameForm((f) => {
      const last = f.rewards[f.rewards.length - 1]
      const from = last ? Number(last.to) + 1 : 1
      return { ...f, rewards: [...f.rewards, { from, to: from, points: 0 }] }
    })
  }

  const removeReward = (idx) => {
    setGameForm((f) => ({ ...f, rewards: f.rewards.filter((_, i) => i !== idx) }))
  }

  const gameRemaining = (s) => {
    if (!s || s.status !== 'running' || !s.end_at) return 0
    return Math.max(0, Math.ceil((new Date(s.end_at).getTime() - Date.now()) / 1000))
  }

  const rewardTotal = gameForm.rewards.reduce((sum, r) => {
    const count = Math.max(0, (Number(r.to) || 0) - (Number(r.from) || 0) + 1)
    return sum + count * (Number(r.points) || 0)
  }, 0)
  const rewardMaxSingle = Math.max(0, ...gameForm.rewards.map((r) => Number(r.points) || 0))

  // ===== 商品管理 =====
  const loadItems = async () => {
    try {
      setItems(await db.getAdminItems(employee.id))
    } catch (e) {
      setItems([])
      showMsg('❌ ' + e.message)
    }
    try {
      setBidOpenMap(await db.getBidOpenMap())
    } catch {
      setBidOpenMap({})
    }
    try {
      setBidGlobalOpen(await db.getBidGlobalOpen())
    } catch {
      setBidGlobalOpen(true)
    }
  }

  // 全场出价总开关：一次暂停 / 恢复全部拍品
  const handleToggleBidGlobal = async () => {
    const next = !bidGlobalOpen
    const tip = next
      ? '确认开启全场出价？\n开启后所有「进行中」拍品都会复位为允许出价（之前单独暂停的也会一并放开）。'
      : '确认暂停全场出价？\n暂停后员工无法对任何拍品出价，单件「开放出价」按钮同时失效。'
    if (!confirm(tip)) return
    try {
      const msg = await db.setBidGlobalOpen(next)
      showMsg('✅ ' + msg)
      await loadItems()
    } catch (e) {
      showMsg('❌ ' + e.message)
    }
  }

  // 开放 / 暂停某件拍品的出价
  const handleToggleBidOpen = async (item) => {
    if (!bidGlobalOpen) {
      showMsg('全场出价总开关已关闭，请先开启总开关')
      return
    }
    const open = !bidOpenMap[item.id]
    try {
      const msg = await db.setBidOpen(item.id, open)
      showMsg('✅ ' + msg)
      await loadItems()
    } catch (e) {
      showMsg('❌ ' + e.message)
    }
  }

  // ===== 拍卖出价台阶 =====
  const loadBidStep = async () => {
    try {
      const rules = await db.getAuctionRules()
      const step = Number(rules?.bid_step) || 0
      setBidStep(step)
      setBidStepInput(String(step))
    } catch (e) {
      showMsg('❌ ' + e.message)
    }
  }

  const handleSaveBidStep = async () => {
    const num = parseInt(bidStepInput, 10)
    if (isNaN(num) || num < 0 || num > 500) {
      showMsg('❌ 台阶需为 0~500 的整数（0 表示自由加价）')
      return
    }
    try {
      await db.setBidStep(employee.id, num)
      showMsg(num > 0 ? `✅ 出价台阶已设为 ${num} 分` : '✅ 已改为自由加价')
      loadBidStep()
    } catch (e) {
      showMsg('❌ ' + e.message)
    }
  }

  const handleSettle = async (itemId, itemName, isTrial) => {
    const tip = isTrial
      ? `确认结束试拍「${itemName}」？\n结束后公布得标者，但所有冻结积分原路退回、不实际扣分。`
      : `确认结算「${itemName}」？结算后不可撤销。`
    if (!confirm(tip)) return
    try {
      const result = await db.settleAuction(itemId)
      showMsg(result)
      loadItems()
      loadEmployees()
    } catch (e) {
      showMsg('❌ ' + e.message)
    }
  }

  const handleCountdown = async (item, seconds) => {
    try {
      const msg = await db.startAuctionCountdown(item.id, seconds, employee.id)
      showMsg('✅ ' + msg)
      loadItems()
    } catch (e) {
      showMsg('❌ ' + e.message)
    }
  }

  const handleCancelCountdown = async (item) => {
    try {
      const msg = await db.cancelAuctionCountdown(item.id, employee.id)
      showMsg('✅ ' + msg)
      loadItems()
    } catch (e) {
      showMsg('❌ ' + e.message)
    }
  }

  const handleSetDisplayItem = async (item) => {
    try {
      const msg = await db.setDisplayItem(item.id, employee.id)
      showMsg('✅ ' + msg)
      loadItems()
    } catch (e) {
      showMsg('❌ ' + e.message)
    }
  }

  const handleClearDisplayItem = async () => {
    try {
      const msg = await db.clearDisplayItem(employee.id)
      showMsg('✅ ' + msg)
      loadItems()
    } catch (e) {
      showMsg('❌ ' + e.message)
    }
  }

  const handleChangeDisplayItem = async (itemId) => {
    if (!itemId) {
      await handleClearDisplayItem()
      return
    }
    const item = items.find((i) => i.id === itemId)
    if (item) await handleSetDisplayItem(item)
  }

  // 盲盒随时改为公开拍品（显示真实名称与图片）
  const handleRevealItem = async (item) => {
    if (!confirm(`确认把「盲盒${item.blind_no}」改为公开拍品？\n公开后大屏和员工端会立即显示真实名称、图片与描述，不能改回盲盒。`)) return
    try {
      const msg = await db.revealAuctionItem(item.id, employee.id)
      showMsg('✅ ' + msg)
      loadItems()
    } catch (e) {
      showMsg('❌ ' + e.message)
    }
  }

  // 暗标拍品：切换名称可见性（公开名称 ↔ 盲盒），结标前随时可切换
  const handleToggleNameVisibility = async (item) => {
    const nextBlind = !item.is_blind
    const tip = nextBlind
      ? `确认把「${adminItemLabel(item)}」改为不公开名称？\n结标前员工端与大屏只显示「盲盒${item.blind_no || 'N'}」，隐藏名称、图片与描述；结标后显示「盲盒N（真实名称）」。`
      : `确认把「${adminItemLabel(item)}」改为公开名称？\n员工端与大屏将立即显示真实名称、图片与描述。`
    if (!confirm(tip)) return
    try {
      const msg = await db.setAuctionItemVisibility(item.id, nextBlind, employee.id)
      showMsg('✅ ' + msg)
      loadItems()
    } catch (e) {
      showMsg('❌ ' + e.message)
    }
  }

  // 关主绑定游戏
  const handleSetEmployeeGame = async (emp, game) => {
    try {
      const msg = await db.setEmployeeGame(emp.id, game, employee.id)
      showMsg('✅ ' + msg)
      loadEmployees()
    } catch (e) {
      showMsg('❌ ' + e.message)
    }
  }

  const handleDeleteItem = async (item) => {
    const note =
      item.status === 'active'
        ? '该商品竞拍进行中，删除后出价记录将被清除，并释放已冻结的积分。'
        : item.status === 'settled'
          ? '该商品已结标，删除后出价与得标记录将被清除；已扣积分不会自动退回。'
          : '该商品尚未开始。'
    if (!confirm(`确认删除「${item.item_name}」？\n${note}\n删除后不可恢复。`)) return
    try {
      const result = await db.deleteAuctionItem(item.id, employee.id)
      showMsg('✅ ' + result)
      loadItems()
      loadEmployees()
    } catch (e) {
      showMsg('❌ ' + e.message)
    }
  }

  // 转成 datetime-local 需要的本地时间格式
  const toLocalInput = (d) => {
    const p = (n) => String(n).padStart(2, '0')
    return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`
  }

  const openItemForm = () => {
    setForm({
      name: '',
      base: '100',
      start: toLocalInput(new Date()),
      isBlind: false,
      isTrial: false,
      isSealed: false,
      imageUrl: '',
      seq: '',
      deposit: ''
    })
    setShowItemForm(true)
  }

  // 选择图片后立即上传，拿到公开地址再随商品一起提交
  const handleItemImage = async (e) => {
    const file = e.target.files && e.target.files[0]
    e.target.value = ''
    if (!file) return
    if (!file.type.startsWith('image/')) return showMsg('请选择图片文件')
    if (file.size > 5 * 1024 * 1024) return showMsg('图片不能超过 5MB')
    setImageUploading(true)
    try {
      const url = await db.uploadAuctionImage(file)
      setForm((f) => ({ ...f, imageUrl: url }))
    } catch (err) {
      showMsg('❌ 图片上传失败：' + err.message)
    } finally {
      setImageUploading(false)
    }
  }

  // 已有拍品补图/换图
  const handleReplaceImage = async (item) => {
    const input = document.createElement('input')
    input.type = 'file'
    input.accept = 'image/*'
    input.onchange = async () => {
      const file = input.files && input.files[0]
      if (!file) return
      if (!file.type.startsWith('image/')) return showMsg('请选择图片文件')
      if (file.size > 5 * 1024 * 1024) return showMsg('图片不能超过 5MB')
      try {
        const url = await db.uploadAuctionImage(file)
        const msg = await db.updateAuctionItemImage(item.id, url, employee.id)
        showMsg('✅ ' + msg)
        loadItems()
      } catch (err) {
        showMsg('❌ ' + err.message)
      }
    }
    input.click()
  }

  const handleCreateItem = async () => {
    const name = form.name.trim()
    const base = parseInt(form.base)

    if (!name) return showMsg('请输入商品名称')
    if (isNaN(base) || base < 0) return showMsg('请输入有效的起标积分')
    if (!form.start) return showMsg('请选择开始时间')

    const start = new Date(form.start)
    if (isNaN(start.getTime())) return showMsg('时间格式无效')

    try {
      await db.createAuctionItem(name, base, start.toISOString(), form.isBlind, form.isTrial, form.imageUrl || null, form.isSealed, form.seq === '' ? null : parseInt(form.seq), form.deposit === '' ? 0 : parseInt(form.deposit))
      showMsg('✅ 商品已创建')
      setShowItemForm(false)
      loadItems()
    } catch (e) {
      showMsg('❌ ' + e.message)
    }
  }

  // ===== 刷新排行榜 =====
  // ===== 员工导入 =====
  const handleImportTextChange = (value) => {
    setImportText(value)
    setImportPreview(parseEmployeeCsv(value))
  }

  const handleImportFile = (e) => {
    const file = e.target.files && e.target.files[0]
    if (!file) return
    const reader = new FileReader()
    reader.onload = () => {
      const text = String(reader.result || '')
      setImportText(text)
      setImportPreview(parseEmployeeCsv(text))
    }
    reader.readAsText(file, 'UTF-8')
    e.target.value = ''
  }

  const handleImportEmployees = async () => {
    if (importPreview.errors.length > 0) {
      showMsg('❌ 请先修正格式错误')
      return
    }
    if (importPreview.rows.length === 0) {
      showMsg('❌ 没有可导入的数据')
      return
    }
    setImporting(true)
    try {
      const msg = await db.importEmployees(importPreview.rows, employee.id)
      showMsg('✅ ' + msg)
      setImportText('')
      setImportPreview({ rows: [], errors: [] })
      loadEmployees()
    } catch (e) {
      showMsg('❌ ' + e.message)
    } finally {
      setImporting(false)
    }
  }

  const handleRefreshRanking = async () => {
    try {
      await db.refreshRanking()
      showMsg('✅ 排行榜已刷新')
      loadEmployees()
    } catch (e) {
      showMsg('❌ ' + e.message)
    }
  }

  // ===== 活动数据重置 =====
  const loadResetPreview = async () => {
    if (!employee) return
    try {
      const data = await db.getActivityResetPreview(employee.id)
      setResetPreview(data)
    } catch (e) {
      showMsg('❌ ' + e.message)
    }
  }

  const handleResetActivity = async () => {
    if (resetConfirm !== '重置活动') {
      showMsg('❌ 请输入「重置活动」确认')
      return
    }
    if (!window.confirm('确定清空所有试玩数据并重置全员积分？此操作不可恢复。')) return

    setResetBusy(true)
    try {
      const result = await db.resetActivityData(employee.id, resetConfirm)
      showMsg(
        `✅ 已重置：拍品 ${fmtCount(result.auction_items)} 件、出价 ${fmtCount(result.auction_bids)} 条、积分流水 ${fmtCount(result.point_history)} 条`
      )
      setResetConfirm('')
      await Promise.all([loadResetPreview(), refreshEmployee()])
      setItems([])
      setRecords([])
      setGameRecords([])
      setGameSessions([])
      setGameCurrent(null)
      loadDisplayMode()
    } catch (e) {
      showMsg('❌ ' + e.message)
    } finally {
      setResetBusy(false)
    }
  }

  // ===== 积分记录 =====
  const loadRecords = async () => {
    try {
      const list = await db.getPointHistoryList(employee.id, 1000)
      setRecords(
        list.map((r) => ({
          ...r,
          employees: { name: r.emp_name, employee_no: r.emp_no, department: r.emp_dept }
        }))
      )
    } catch (e) {
      // 忽略
    }
  }

  const exportCSV = () => {
    const rows = [
      ['工号', '姓名', '部门', '积分变动', '类型', '来源/游戏', '操作人', '备注', '时间'],
      ...records.map((r) => [
        r.employees?.employee_no || '',
        r.employees?.name || '',
        r.employees?.department || '',
        r.points,
        TYPE_LABEL[r.point_type] || r.point_type,
        r.reference || '',
        r.operator || '',
        r.remark || '',
        new Date(r.created_at).toLocaleString('zh-CN')
      ])
    ]
    const csv = rows
      .map((row) => row.map((c) => `"${String(c).replace(/"/g, '""')}"`).join(','))
      .join('\r\n')
    const blob = new Blob(['\uFEFF' + csv], { type: 'text/csv;charset=utf-8;' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = `积分记录_${new Date().toISOString().slice(0, 10)}.csv`
    a.click()
    URL.revokeObjectURL(url)
  }

  const kw = recordKeyword.trim().toLowerCase()
  const filteredRecords = kw
    ? records.filter((r) =>
        (r.employees?.name || '').toLowerCase().includes(kw) ||
        (r.employees?.employee_no || '').toLowerCase().includes(kw)
      )
    : records

  const bySeq = (a, b) => (a.seq ?? Number.MAX_SAFE_INTEGER) - (b.seq ?? Number.MAX_SAFE_INTEGER)
  const openItems = items.filter((it) => it.status !== 'settled').sort(bySeq)
  const settledItems = items.filter((it) => it.status === 'settled').sort(bySeq)
  const currentItem = items.find((it) => it.is_current) || null

  const renderItemCard = (item) => (
    <div className="card" key={item.id} style={{ margin: 0 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
        <div>
          <div style={{ fontWeight: 600, display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
            {item.seq != null && (
              <span className="badge" style={{ background: '#111827', color: '#fff', fontWeight: 700 }}>#{item.seq}</span>
            )}
            {adminItemLabel(item)}
            {item.is_trial && (
              <span className="badge" style={{ background: '#E8F5E9', color: '#0F7B5F' }}>🧪 试拍</span>
            )}
            {item.is_sealed && (
              <span className="badge" style={{ background: '#F3E8FF', color: '#7C3AED' }}>🔒 暗标</span>
            )}
            {item.is_current && (
              <span className="badge" style={{ background: '#FFF3E0', color: '#B45309' }}>🖥️ 大屏当前</span>
            )}
            {item.auto_settle && (
              <span className="badge" style={{ background: '#FEE2E2', color: '#B91C1C' }}>⏱ 自动截标中</span>
            )}
            {item.status === 'active' && (
              <span className="badge" style={!bidGlobalOpen
                ? { background: '#FEE2E2', color: '#B91C1C' }
                : bidOpenMap[item.id]
                  ? { background: '#DCFCE7', color: '#15803D' }
                  : { background: '#FEF3C7', color: '#B45309' }}>
                {!bidGlobalOpen ? '⛔ 全场暂停' : bidOpenMap[item.id] ? '🔓 已开放出价' : '⏳ 待开放出价'}
              </span>
            )}
          </div>
          <div style={{ fontSize: 13, color: '#6B7280' }}>
            起标 {item.base_points} 分{item.deposit > 0 ? ` · 定金 ${item.deposit} 分` : ''}{item.end_time ? ` · ${new Date(item.end_time).toLocaleString('zh-CN')} 截标` : ''}
          </div>
        </div>
        <span
          className={`badge ${item.status === 'active' ? 'badge-active' : item.status === 'settled' ? 'badge-settled' : 'badge-pending'}`}
          style={{ flexShrink: 0, alignSelf: 'flex-start', whiteSpace: 'nowrap' }}
        >
          {item.status === 'active' ? '进行中' : item.status === 'settled' ? '已结标' : '未开始'}
        </span>
      </div>
      {item.status === 'active' && !item.is_current && (
        <button
          className="btn btn-outline"
          style={{ marginTop: 12 }}
          onClick={() => handleSetDisplayItem(item)}
        >🖥️ 设为大屏当前</button>
      )}
      {item.status === 'active' && (
        <button
          className="btn"
          disabled={!bidGlobalOpen}
          style={{
            marginTop: 12,
            opacity: bidGlobalOpen ? 1 : 0.5,
            background: bidOpenMap[item.id] ? '#F3F4F6' : '#16A34A',
            color: bidOpenMap[item.id] ? '#374151' : '#fff',
            border: bidOpenMap[item.id] ? '1px solid #D1D5DB' : 'none',
          }}
          onClick={() => handleToggleBidOpen(item)}
        >{!bidGlobalOpen ? '⛔ 全场暂停中' : bidOpenMap[item.id] ? '⏸ 暂停出价' : '✅ 开放出价'}</button>
      )}
      {item.status === 'active' && (
        <CountdownControls
          item={item}
          onStart={(seconds) => handleCountdown(item, seconds)}
          onCancel={() => handleCancelCountdown(item)}
        />
      )}
      {item.status === 'active' && (
        <button
          className="btn btn-danger"
          style={{ marginTop: 12 }}
          onClick={() => handleSettle(item.id, item.item_name, item.is_trial)}
        >立即结标</button>
      )}
      {item.is_blind && !item.is_sealed && (
        <button
          className="btn btn-outline"
          style={{ marginTop: 8, color: '#7C3AED', borderColor: '#7C3AED' }}
          onClick={() => handleRevealItem(item)}
        >🔓 改为公开拍品</button>
      )}
      {item.is_sealed && item.status !== 'settled' && (
        <button
          className="btn btn-outline"
          style={{ marginTop: 8, color: '#7C3AED', borderColor: '#7C3AED' }}
          onClick={() => handleToggleNameVisibility(item)}
        >{item.is_blind ? '🔓 公开名称' : '🎁 不公开名称（变盲盒）'}</button>
      )}
      <button
        className="btn btn-outline"
        style={{ marginTop: 8 }}
        onClick={() => handleReplaceImage(item)}
      >🖼️ {item.image_url ? '更换图片' : '上传图片'}</button>
      <button
        className="btn btn-outline"
        style={{ marginTop: 8 }}
        onClick={() => navigate(`/bid/${item.id}`, { state: { from: '/admin?tab=items' } })}
      >查看出价详情</button>
      <button
        className="btn btn-outline"
        style={{ marginTop: 8, color: '#E63946', borderColor: '#E63946' }}
        onClick={() => handleDeleteItem(item)}
      >删除商品</button>
    </div>
  )

  // 员工搜索：按姓名 / 工号 / 部门过滤（名次仍显示原始排名）
  const empKeywordLower = empKeyword.trim().toLowerCase()
  const filteredEmployees = empKeywordLower
    ? employees.filter((e) =>
        [e.name, e.employee_no, e.department].some((v) =>
          String(v || '').toLowerCase().includes(empKeywordLower)
        )
      )
    : employees
  const empRank = (id) => employees.findIndex((e) => e.id === id) + 1

  return (
    <div className="app-container admin-container">
      <div className="navbar">
        <button className="back-btn" onClick={() => navigate('/')}>←</button>
        <span className="title">⚙️ 管理员后台</span>
        <span></span>
      </div>

      {message && <div className="toast">{message}</div>}

      {/* 功能入口 / 子页导航 */}
      {tab === null ? (
        <>
          <div className="card" style={{ margin: 12 }}>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10, flexWrap: 'wrap', marginBottom: 10 }}>
              <div>
                <div style={{ fontWeight: 700, fontSize: 15 }}>🖥️ 大屏遥控</div>
                <div style={{ fontSize: 13, color: '#6B7280', marginTop: 2 }}>
                  当前画面：{SCREEN_LABEL[displayMode]}
                </div>
              </div>
              <a
                href={`${import.meta.env.BASE_URL}display`}
                target="_blank"
                rel="noreferrer"
                style={{ fontSize: 13, color: '#C2410C', fontWeight: 600, textDecoration: 'none' }}
              >
                打开展示大屏 →
              </a>
            </div>
            <ScreenRemote mode={displayMode} onSwitch={switchScreen} disabled={screenBusy} />
          </div>

          <div style={{ padding: 12, display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
            {TABS.map((t) => (
              <button
                key={t.key}
                className="btn"
                style={{
                  padding: '20px 12px',
                  background: 'white',
                  color: '#333',
                  borderRadius: 12,
                  boxShadow: '0 2px 8px rgba(0,0,0,0.06)',
                  display: 'flex',
                  flexDirection: 'column',
                  alignItems: 'center',
                  gap: 4
                }}
                onClick={() => openTab(t.key)}
              >
                <span style={{ fontSize: 30 }}>{t.icon}</span>
                <span style={{ fontSize: 15, fontWeight: 600 }}>{t.label}</span>
                <span style={{ fontSize: 11, color: '#6B7280', fontWeight: 400 }}>{t.desc}</span>
              </button>
            ))}
          </div>
        </>
      ) : (
        <>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '10px 12px', background: 'white' }}>
            <button
              className="btn btn-secondary"
              style={{ width: 'auto', padding: '6px 12px', fontSize: 13 }}
              onClick={() => setTab(null)}
            >← 返回</button>
            <span style={{ fontWeight: 600, fontSize: 15 }}>
              {TABS.find((t) => t.key === tab)?.icon} {TABS.find((t) => t.key === tab)?.label}
            </span>
          </div>

          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: 8,
              padding: '8px 12px',
              background: '#fffdf8',
              borderTop: '1px solid #f2eadf',
              borderBottom: '1px solid #f2eadf',
              flexWrap: 'wrap',
              position: tab === 'items' ? 'static' : 'sticky',
              top: 0,
              zIndex: 10
            }}
          >
            <span style={{ fontSize: 13, color: '#6B7280' }}>大屏：{SCREEN_LABEL[displayMode]}</span>
            <ScreenRemote mode={displayMode} onSwitch={switchScreen} disabled={screenBusy} compact />
            <a
              href={`${import.meta.env.BASE_URL}display`}
              target="_blank"
              rel="noreferrer"
              style={{ fontSize: 13, color: '#C2410C', fontWeight: 600, textDecoration: 'none', marginLeft: 'auto' }}
            >
              打开大屏 →
            </a>
          </div>
        </>
      )}

      {/* 员工管理 / 实时积分排名 */}
      {tab === 'employees' && (
        <>
          <div style={{ padding: '12px 12px 0' }}>
            <div style={{ fontWeight: 700, fontSize: 16 }}>🏆 实时积分排名</div>
            <div style={{ fontSize: 13, color: '#6B7280', marginTop: 2, lineHeight: 1.7 }}>
              <div>按当前积分从高到低排列，每 <b>5 秒</b>自动刷新</div>
              <div>名次变化会直接反映在这里</div>
            </div>
            <button
              className="btn btn-outline"
              style={{ width: 'auto', padding: '6px 12px', fontSize: 13, marginTop: 8 }}
              onClick={handleKickAll}
            >
              清空全员登录态
            </button>
            <input
              type="text"
              value={empKeyword}
              onChange={(e) => setEmpKeyword(e.target.value)}
              placeholder="🔍 搜索姓名 / 工号 / 部门"
              style={{
                width: '100%',
                marginTop: 10,
                padding: '10px 12px',
                borderRadius: 10,
                border: '1px solid #D1D5DB',
                fontSize: 14,
              }}
            />
            {empKeywordLower && (
              <div style={{ fontSize: 12, color: '#6B7280', marginTop: 6 }}>
                找到 {filteredEmployees.length} 人
                {filteredEmployees.length === 0 && '（试试只输入姓或部门关键字）'}
              </div>
            )}
          </div>
          <div className="card">
            {filteredEmployees.map((emp) => (
            <div className="list-item" key={emp.id} style={{ alignItems: 'flex-start' }}>
              <div style={{ flex: 1, minWidth: 0, display: 'flex', alignItems: 'flex-start' }}>
                <span style={{ minWidth: 30, marginRight: 8, flexShrink: 0, textAlign: 'right', whiteSpace: 'nowrap', fontVariantNumeric: 'tabular-nums', fontWeight: 700, color: '#6B7280', lineHeight: '24px' }}>{empRank(emp.id)}.</span>
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div style={{ fontWeight: 500, lineHeight: '24px' }}>
                    {emp.name}
                    <span style={{ fontSize: 11, marginLeft: 6, color: '#6B7280' }}>{emp.employee_no}</span>
                    {emp.role === 'gamemaster' && (
                      <span className="badge badge-pending" style={{ marginLeft: 6 }}>关主</span>
                    )}
                    {emp.is_online && (
                      <span style={{ fontSize: 11, marginLeft: 6, color: '#16A34A', fontWeight: 600 }}>● 在线</span>
                    )}
                  </div>
                  <div style={{ fontSize: 13, color: '#6B7280' }}>
                    {emp.department} · 积分 {emp.current_points}
                  </div>
                  {emp.role === 'gamemaster' && (
                    <div style={{ display: 'flex', alignItems: 'center', gap: 6, marginTop: 6, fontSize: 13, color: '#5A6069' }}>
                      <span>负责游戏</span>
                      <select
                        value={emp.assigned_game || ''}
                        onChange={(e) => handleSetEmployeeGame(emp, e.target.value)}
                        style={{ padding: '4px 8px', borderRadius: 8, border: '1px solid #ddd', fontSize: 13, background: 'white' }}
                      >
                        <option value="">未绑定</option>
                        {GAMES.map((g) => (
                          <option key={g.name} value={g.name}>{g.name}</option>
                        ))}
                      </select>
                    </div>
                  )}
                </div>
              </div>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 6, flexShrink: 0 }}>
                <button
                  className="btn btn-outline"
                  style={{ width: 'auto', padding: '6px 12px', fontSize: 13 }}
                  onClick={() => handleAdjustPoint(emp.id, emp.name)}
                >调整积分</button>
                <button
                  className="btn btn-outline"
                  style={{ width: 'auto', padding: '6px 12px', fontSize: 13, color: '#DC2626', borderColor: '#FCA5A5' }}
                  onClick={() => handleKick(emp)}
                >踢出登录</button>
              </div>
            </div>
          ))}
          </div>
        </>
      )}

      {/* 商品管理 */}
      {tab === 'items' && (
        <>
          {/* 现场操作台：吸顶常驻，操作当前上屏拍品无需滚动 */}
          <div
            style={{
              position: 'sticky',
              top: 0,
              zIndex: 12,
              background: 'rgba(255,255,255,0.97)',
              backdropFilter: 'blur(6px)',
              borderBottom: '1px solid #f2eadf',
              boxShadow: '0 2px 10px rgba(0,0,0,0.06)',
              padding: '10px 12px'
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <button
                className="btn"
                style={{
                  width: 'auto',
                  padding: '8px 10px',
                  fontSize: 13,
                  fontWeight: 700,
                  whiteSpace: 'nowrap',
                  flexShrink: 0,
                  background: bidGlobalOpen ? '#DCFCE7' : '#FEE2E2',
                  color: bidGlobalOpen ? '#15803D' : '#B91C1C',
                  border: bidGlobalOpen ? '1px solid #86EFAC' : '1px solid #FCA5A5'
                }}
                onClick={handleToggleBidGlobal}
              >
                {bidGlobalOpen ? '🟢 出价全开' : '🔴 出价全停'}
              </button>
              <select
                value={currentItem?.id || ''}
                onChange={(e) => handleChangeDisplayItem(e.target.value)}
                style={{ flex: 1, minWidth: 0, padding: '8px 10px', borderRadius: 10, border: '1px solid #E5E7EB', fontSize: 14, background: '#fff', outline: 'none', color: '#111827' }}
              >
                <option value="">无（等待上架）</option>
                {items.filter((i) => i.status === 'active').map((item) => (
                  <option key={item.id} value={item.id}>{adminItemLabel(item)}</option>
                ))}
              </select>
            </div>
            {!bidGlobalOpen && (
              <div style={{ fontSize: 12, color: '#B91C1C', marginTop: 6 }}>
                全场出价已暂停：员工暂时无法出价，单件「开放出价」按钮同时失效（点上方按钮可一次全部开启）。
              </div>
            )}

            {currentItem ? (
              <>
                <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap', marginTop: 8, fontSize: 13 }}>
                  <span style={{ fontWeight: 600 }}>{adminItemLabel(currentItem)}</span>
                  <span className={`badge ${currentItem.status === 'active' ? 'badge-active' : currentItem.status === 'settled' ? 'badge-settled' : 'badge-pending'}`}>
                    {currentItem.status === 'active' ? '进行中' : currentItem.status === 'settled' ? '已结标' : '未开始'}
                  </span>
                  {currentItem.status === 'active' && (
                    <span className="badge" style={!bidGlobalOpen
                      ? { background: '#FEE2E2', color: '#B91C1C' }
                      : bidOpenMap[currentItem.id]
                        ? { background: '#DCFCE7', color: '#15803D' }
                        : { background: '#FEF3C7', color: '#B45309' }}>
                      {!bidGlobalOpen ? '⛔ 全场暂停' : bidOpenMap[currentItem.id] ? '🔓 已开放出价' : '⏳ 待开放出价'}
                    </span>
                  )}
                  {currentItem.auto_settle && (
                    <span className="badge" style={{ background: '#FEE2E2', color: '#B91C1C' }}>⏱ 自动截标中</span>
                  )}
                </div>

                {currentItem.status === 'active' ? (
                  <>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap', marginTop: 8 }}>
                      <button
                        className="btn"
                        disabled={!bidGlobalOpen}
                        style={{
                          width: 'auto',
                          padding: '8px 14px',
                          fontSize: 13,
                          opacity: bidGlobalOpen ? 1 : 0.5,
                          background: bidOpenMap[currentItem.id] ? '#F3F4F6' : '#16A34A',
                          color: bidOpenMap[currentItem.id] ? '#374151' : '#fff',
                          border: bidOpenMap[currentItem.id] ? '1px solid #D1D5DB' : 'none'
                        }}
                        onClick={() => handleToggleBidOpen(currentItem)}
                      >{bidOpenMap[currentItem.id] ? '⏸ 暂停出价' : '✅ 开放出价'}</button>
                      <button
                        className="btn btn-danger"
                        style={{ width: 'auto', padding: '8px 14px', fontSize: 13 }}
                        onClick={() => handleSettle(currentItem.id, currentItem.item_name, currentItem.is_trial)}
                      >立即结标</button>
                      {currentItem.is_blind && !currentItem.is_sealed && (
                        <button
                          className="btn btn-outline"
                          style={{ width: 'auto', padding: '8px 14px', fontSize: 13, color: '#7C3AED', borderColor: '#7C3AED' }}
                          onClick={() => handleRevealItem(currentItem)}
                        >🔓 公开名称</button>
                      )}
                      {currentItem.is_sealed && (
                        <button
                          className="btn btn-outline"
                          style={{ width: 'auto', padding: '8px 14px', fontSize: 13, color: '#7C3AED', borderColor: '#7C3AED' }}
                          onClick={() => handleToggleNameVisibility(currentItem)}
                        >{currentItem.is_blind ? '🔓 公开名称' : '🎁 不公开名称'}</button>
                      )}
                    </div>
                    <CountdownControls
                      item={currentItem}
                      compact
                      onStart={(seconds) => handleCountdown(currentItem, seconds)}
                      onCancel={() => handleCancelCountdown(currentItem)}
                    />
                  </>
                ) : (
                  <div style={{ fontSize: 12, color: '#6B7280', marginTop: 6 }}>
                    该拍品已结标，在上方选择下一件拍品即可继续上屏。
                  </div>
                )}
              </>
            ) : (
              <div style={{ fontSize: 12, color: '#6B7280', marginTop: 6 }}>
                当前没有拍品上屏。在上方选择一件拍品即可推送到大屏，页面滚动时本操作台始终固定在顶部。
              </div>
            )}
          </div>

          <div style={{ margin: 12 }}>
            {!showItemForm && (
              <button className="btn btn-success" onClick={openItemForm}>+ 新增商品</button>
            )}

            {showItemForm && (
              <div className="card" style={{ margin: 0 }}>
                <div style={{ fontWeight: 600, marginBottom: 12 }}>新增竞标商品</div>

                <label style={{ fontSize: 13, color: '#5A6069' }}>序号（选填，1~15，用于排序与对外编号）</label>
                <input
                  className="input"
                  type="number"
                  inputMode="numeric"
                  min="1"
                  placeholder="例如：3"
                  value={form.seq}
                  onChange={(e) => setForm({ ...form, seq: e.target.value })}
                />

                <label style={{ fontSize: 13, color: '#5A6069' }}>商品名称</label>
                <input
                  className="input"
                  placeholder="例如：Nintendo Switch"
                  value={form.name}
                  onChange={(e) => setForm({ ...form, name: e.target.value })}
                />

                <label style={{ fontSize: 13, color: '#5A6069' }}>商品图片（选填）</label>
                <div style={{ display: 'flex', gap: 10, alignItems: 'center', marginBottom: 10 }}>
                  {form.imageUrl ? (
                    <img
                      src={form.imageUrl}
                      alt="拍品预览"
                      style={{ width: 84, height: 84, objectFit: 'cover', borderRadius: 10, border: '1px solid #eee' }}
                    />
                  ) : (
                    <div
                      style={{
                        width: 84,
                        height: 84,
                        borderRadius: 10,
                        border: '1px dashed #ccc',
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        fontSize: 24,
                        color: '#ccc'
                      }}
                    >🎁</div>
                  )}
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                    <label
                      className="btn btn-outline"
                      style={{ width: 'auto', padding: '6px 14px', fontSize: 13, margin: 0, cursor: imageUploading ? 'wait' : 'pointer' }}
                    >
                      {imageUploading ? '上传中…' : form.imageUrl ? '更换图片' : '上传图片'}
                      <input
                        type="file"
                        accept="image/*"
                        style={{ display: 'none' }}
                        disabled={imageUploading}
                        onChange={handleItemImage}
                      />
                    </label>
                    {form.imageUrl && (
                      <button
                        type="button"
                        className="btn btn-outline"
                        style={{ width: 'auto', padding: '4px 12px', fontSize: 13, margin: 0, color: '#6B7280' }}
                        onClick={() => setForm({ ...form, imageUrl: '' })}
                      >移除图片</button>
                    )}
                  </div>
                </div>
                <p style={{ fontSize: 13, color: '#6B7280', marginTop: -4, marginBottom: 10 }}>
                  建议正方形或横图，JPG/PNG/WebP，不超过 5MB。未上传时大屏显示礼盒占位图。
                </p>

                <label style={{ fontSize: 13, color: '#5A6069' }}>起标积分</label>
                <input
                  className="input"
                  type="number"
                  inputMode="numeric"
                  value={form.base}
                  onChange={(e) => setForm({ ...form, base: e.target.value })}
                />

                <label style={{ fontSize: 13, color: '#5A6069' }}>竞拍类型</label>
                <div style={{ display: 'flex', gap: 8, marginBottom: 8, flexWrap: 'wrap' }}>
                  <button
                    type="button"
                    className="btn"
                    style={{
                      flex: '1 0 40%',
                      padding: 10,
                      fontSize: 13,
                      background: !form.isBlind && !form.isTrial && !form.isSealed ? '#C2410C' : '#f0f0f0',
                      color: !form.isBlind && !form.isTrial && !form.isSealed ? 'white' : '#333'
                    }}
                    onClick={() => setForm({ ...form, isBlind: false, isTrial: false, isSealed: false })}
                  >公开竞拍</button>
                  <button
                    type="button"
                    className="btn"
                    style={{
                      flex: '1 0 40%',
                      padding: 10,
                      fontSize: 13,
                      background: form.isBlind ? '#C2410C' : '#f0f0f0',
                      color: form.isBlind ? 'white' : '#333'
                    }}
                    onClick={() => setForm({ ...form, isBlind: true, isTrial: false, isSealed: false })}
                  >盲盒竞拍</button>
                  <button
                    type="button"
                    className="btn"
                    style={{
                      flex: '1 0 40%',
                      padding: 10,
                      fontSize: 13,
                      background: form.isSealed ? '#7C3AED' : '#f0f0f0',
                      color: form.isSealed ? 'white' : '#333'
                    }}
                    onClick={() => setForm({ ...form, isBlind: true, isTrial: false, isSealed: true })}
                  >🔒 暗标</button>
                  <button
                    type="button"
                    className="btn"
                    style={{
                      flex: '1 0 40%',
                      padding: 10,
                      fontSize: 13,
                      background: form.isTrial ? '#0F7B5F' : '#f0f0f0',
                      color: form.isTrial ? 'white' : '#333'
                    }}
                    onClick={() => setForm({ ...form, isBlind: false, isTrial: true, isSealed: false })}
                  >🧪 试拍</button>
                </div>
                <div style={{ fontSize: 13, color: '#6B7280', marginBottom: 12, lineHeight: 1.7 }}>
                  {form.isTrial ? (
                    <>
                      <div>试拍：员工照常冻结积分出价，结标后公布得标者（与正式拍卖一致）</div>
                      <div>所有冻结积分原路退回，<b>不实际扣分</b></div>
                    </>
                  ) : form.isSealed ? (
                    <>
                      <div>暗标：每名员工<b>只能出价一次</b>，出价后不可修改、不可撤销</div>
                      <div>竞拍期间大屏不显示最高价，结标后统一揭晓</div>
                      <div>默认不公开名称（对外显示「盲盒N」），结标前可随时改为公开</div>
                    </>
                  ) : form.isBlind ? (
                    <>
                      <div>盲盒结标前对外只显示「盲盒N」，隐藏图片与描述</div>
                      <div>结标后显示「盲盒N-真实名称」，管理员可随时改为公开拍品</div>
                    </>
                  ) : (
                    <div>公开竞拍：名称、图片、描述对所有员工可见，出价可多次上调</div>
                  )}
                </div>

                {!form.isTrial && !form.isSealed && (
                  <>
                    <label style={{ fontSize: 13, color: '#5A6069' }}>定金（选填，0 = 无需想要）</label>
                    <input
                      className="input"
                      type="number"
                      inputMode="numeric"
                      min="0"
                      placeholder="例如：50"
                      value={form.deposit}
                      onChange={(e) => setForm({ ...form, deposit: e.target.value })}
                    />
                    <div style={{ fontSize: 12, color: '#6B7280', margin: '6px 0 10px', lineHeight: 1.7 }}>
                      <div>员工点「想要」交定金后才能出价，定金算入出价、未中标退回</div>
                      <div>暗标 / 试拍不收定金</div>
                    </div>
                  </>
                )}

                <label style={{ fontSize: 13, color: '#5A6069' }}>开始时间</label>
                <input
                  className="input"
                  type="datetime-local"
                  value={form.start}
                  onChange={(e) => setForm({ ...form, start: e.target.value })}
                />
                <div style={{ fontSize: 12, color: '#6B7280', margin: '6px 0 0', lineHeight: 1.7 }}>
                  <div>结束时间由主持人现场控场决定，无需预设</div>
                  <div>可用「立即结标」或「一键倒计时」截标</div>
                </div>

                <div style={{ display: 'flex', gap: 8 }}>
                  <button className="btn btn-success" disabled={imageUploading} onClick={handleCreateItem}>
                    {imageUploading ? '图片上传中…' : '确定创建'}
                  </button>
                  <button className="btn btn-outline" onClick={() => setShowItemForm(false)}>取消</button>
                </div>
              </div>
            )}
          </div>
          <div style={{ margin: '0 12px 8px', fontSize: 13, color: '#A66300', background: '#FFF8E1', padding: '8px 10px', borderRadius: 8, lineHeight: 1.7 }}>
            <div>大屏只显示顶部「现场操作台」选中的拍品，切换不用滚动列表</div>
            <div>多件同时进行中时，也可点卡片上的「设为大屏当前」切换</div>
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(320px, 1fr))', alignItems: 'start', gap: 12, padding: '0 12px 12px' }}>
            {openItems.map(renderItemCard)}
          </div>
          {settledItems.length > 0 && (
            <div style={{ padding: '0 12px 12px' }}>
              <button
                className="btn btn-outline"
                style={{ width: '100%' }}
                onClick={() => setShowSettledItems((v) => !v)}
              >
                📦 已结标拍品（{settledItems.length} 件）{showSettledItems ? '▲' : '▼'}
              </button>
              {showSettledItems && (
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(320px, 1fr))', alignItems: 'start', gap: 12, marginTop: 12 }}>
                  {settledItems.map(renderItemCard)}
                </div>
              )}
            </div>
          )}
        </>
      )}

      {/* 积分预算 */}
      {tab === 'budget' && (
        <div style={{ padding: 12 }}>
          <div className="card">
            <h3 style={{ fontSize: 16, marginBottom: 8 }}>积分发放上限</h3>
            <p style={{ fontSize: 13, color: '#6B7280', lineHeight: 1.6, marginBottom: 10 }}>
              设置本次活动最多可发放的积分总额。已发放累计达到上限后，剩余可发会显示为 0 或负数，请及时控制后续加分。
            </p>
            <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
              <input
                id="budget-input"
                className="input"
                type="number"
                inputMode="numeric"
                style={{ marginBottom: 0, flex: 1 }}
                value={budgetInput}
                onChange={(e) => setBudgetInput(e.target.value)}
                placeholder="例如：50000"
              />
              <button className="btn btn-primary" style={{ width: 'auto', padding: '0 16px' }} onClick={handleSaveBudget}>
                保存上限
              </button>
            </div>
            {budgetStats && Number(budgetStats.budget) === 0 && (
              <div style={{ marginTop: 10, fontSize: 13, color: '#A66300', lineHeight: 1.6 }}>
                尚未设置上限。请先填入本次活动计划发放的积分总额，保存后即可看到剩余可发。
              </div>
            )}
          </div>

          {budgetStats && (
            <>
              <div className="card">
                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
                  <BudgetItem label="预算上限" value={budgetStats.budget} />
                  <BudgetItem label="已发放累计" value={budgetStats.issued} color="#FF6B35" />
                  <BudgetItem
                    label="剩余可发"
                    value={budgetStats.remaining}
                    color={budgetStats.remaining < 0 ? '#E63946' : '#0F7B5F'}
                  />
                  <BudgetItem label="员工当前持有" value={budgetStats.holdings} />
                  <BudgetItem label="拍卖冻结中" value={budgetStats.locked} color="#F9A826" />
                  <BudgetItem label="拍卖已消耗" value={budgetStats.auction_spent} color="#E63946" />
                  <BudgetItem label="撤销扣回" value={budgetStats.revoked} />
                  <BudgetItem label="参与员工数" value={budgetStats.players} />
                </div>
              </div>

              <div className="card" style={{ background: '#FFF8E1' }}>
                <div style={{ fontSize: 13, color: '#A66300', lineHeight: 1.8 }}>
                  · 已发放累计：所有正面积分流水（签到奖励、游戏、管理员加分等）之和。<br />
                  · 剩余可发 = 预算上限 − 已发放累计。<br />
                  · 员工当前持有：员工现有积分总和；拍卖冻结中：出价暂时冻结、尚未结标的积分。<br />
                  · 拍卖已消耗：已经结标扣除的积分；试拍结标退回的积分不计入消耗。
                </div>
              </div>
            </>
          )}
        </div>
      )}

      {/* 游戏记录 */}
      {tab === 'games' && (
        <>
          <div style={{ padding: '12px 12px 0', fontSize: 13, color: '#6B7280' }}>
            共 {gameRecords.length} 条记录（最多显示最近 500 条）
          </div>
          <div className="card">
            {gameRecords.map((r) => (
              <div className="list-item" key={r.id}>
                <div style={{ flex: 1 }}>
                  <div style={{ fontWeight: 500, fontSize: 14 }}>
                    {r.employees?.name || '未知'}
                    <span style={{ fontSize: 11, marginLeft: 6, color: '#6B7280' }}>
                      {r.employees?.employee_no}
                    </span>
                    <span style={{ marginLeft: 8, fontSize: 13, fontWeight: 600, color: '#0F7B5F' }}>
                      +{r.points}
                    </span>
                  </div>
                  <div style={{ fontSize: 13, color: '#6B7280', marginTop: 2 }}>
                    {r.game_name} · 操作人 {r.operator} · {new Date(r.created_at).toLocaleString('zh-CN')}
                  </div>
                </div>
                <button
                  className="btn btn-outline"
                  style={{ width: 'auto', padding: '6px 10px', fontSize: 13, color: '#E63946', borderColor: '#E63946' }}
                  onClick={() => handleRevokeGame(r)}
                >撤销</button>
              </div>
            ))}
            {gameRecords.length === 0 && (
              <p style={{ textAlign: 'center', color: '#6B7280', padding: 20 }}>暂无游戏加分记录</p>
            )}
          </div>
        </>
      )}

      {/* 活动公告 */}
      {tab === 'announcements' && (
        <>
          <div style={{ padding: '12px 12px 0' }}>
            <button
              className="btn btn-primary"
              style={{ padding: '10px', fontSize: 14 }}
              onClick={() => openAnnouncementForm()}
            >+ 新增公告</button>
          </div>

          {showAnnouncementForm && (
            <div className="card">
              <h3 style={{ marginBottom: 12 }}>
                {announcementForm.id ? '编辑公告' : '新增公告'}
              </h3>

              <label style={{ fontSize: 13, color: '#5A6069' }}>标题</label>
              <input
                className="input"
                value={announcementForm.title}
                placeholder="例如：活动流程"
                onChange={(e) => setAnnouncementForm({ ...announcementForm, title: e.target.value })}
              />

              <label style={{ fontSize: 13, color: '#5A6069' }}>内容</label>
              <textarea
                className="input"
                rows={5}
                style={{ resize: 'vertical', fontFamily: 'inherit', lineHeight: 1.6 }}
                value={announcementForm.content}
                placeholder="支持换行，例如：18:00 签到 → 18:30 闯关游戏"
                onChange={(e) => setAnnouncementForm({ ...announcementForm, content: e.target.value })}
              />

              <div style={{ display: 'flex', gap: 12, alignItems: 'flex-end' }}>
                <div style={{ flex: 1 }}>
                  <label style={{ fontSize: 13, color: '#5A6069' }}>排序（越小越靠前）</label>
                  <input
                    className="input"
                    type="number"
                    inputMode="numeric"
                    value={announcementForm.sort}
                    onChange={(e) => setAnnouncementForm({ ...announcementForm, sort: e.target.value })}
                  />
                </div>
                <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 13, paddingBottom: 12 }}>
                  <input
                    type="checkbox"
                    checked={announcementForm.active}
                    onChange={(e) => setAnnouncementForm({ ...announcementForm, active: e.target.checked })}
                  />
                  显示中
                </label>
              </div>

              <div style={{ display: 'flex', gap: 8, marginTop: 12 }}>
                <button className="btn btn-primary" style={{ flex: 1 }} onClick={handleSaveAnnouncement}>
                  保存
                </button>
                <button className="btn btn-secondary" style={{ flex: 1 }} onClick={() => setShowAnnouncementForm(false)}>
                  取消
                </button>
              </div>
            </div>
          )}

          <div className="card">
            {announcements.map((a) => (
              <div className="list-item" key={a.id}>
                <div style={{ flex: 1 }}>
                  <div style={{ fontWeight: 600, fontSize: 14 }}>
                    {a.title}
                    {!a.is_active && (
                      <span className="badge badge-settled" style={{ marginLeft: 6 }}>已隐藏</span>
                    )}
                  </div>
                  <div style={{ fontSize: 13, color: '#6B7280', marginTop: 4, whiteSpace: 'pre-line', lineHeight: 1.5 }}>
                    {a.content}
                  </div>
                  <div style={{ fontSize: 11, color: '#6B7280', marginTop: 4 }}>排序 {a.sort_order}</div>
                </div>
                <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                  <button
                    className="btn btn-outline"
                    style={{ width: 'auto', padding: '6px 10px', fontSize: 13 }}
                    onClick={() => openAnnouncementForm(a)}
                  >编辑</button>
                  <button
                    className="btn btn-outline"
                    style={{ width: 'auto', padding: '6px 10px', fontSize: 13, color: '#E63946', borderColor: '#E63946' }}
                    onClick={() => handleDeleteAnnouncement(a)}
                  >删除</button>
                </div>
              </div>
            ))}
            {announcements.length === 0 && (
              <p style={{ textAlign: 'center', color: '#6B7280', padding: 20 }}>暂无公告</p>
            )}
          </div>
        </>
      )}

      {/* 热场游戏 */}
      {tab === 'money' && (
        <div style={{ padding: 12 }}>
          <button
            className="btn btn-primary"
            onClick={() => window.open(`${import.meta.env.BASE_URL}display`, '_blank')}
          >
            🖥️ 打开展示大屏（游戏 + 拍卖）
          </button>
          <button
            className="btn btn-outline"
            style={{ marginTop: 8 }}
            onClick={() => window.open(`${import.meta.env.BASE_URL}stage`, '_blank')}
          >
            仅数钱游戏大屏
          </button>

          {gameCurrent ? (
            <div className="card" style={{ marginTop: 12 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start' }}>
                <div>
                  <div style={{ fontSize: 17, fontWeight: 700 }}>{gameCurrent.title}</div>
                  <div style={{ fontSize: 13, color: '#6B7280', marginTop: 4 }}>
                    {gameCurrent.duration_seconds} 秒 ·{' '}
                    {new Date(gameCurrent.created_at).toLocaleString('zh-CN')}
                  </div>
                </div>
                <span
                  className="badge"
                  style={{
                    background:
                      gameCurrent.status === 'running' ? '#C2410C' :
                      gameCurrent.status === 'settled' ? '#0F7B5F' :
                      gameCurrent.status === 'cancelled' ? '#6B7280' : '#FFB703',
                    color: 'white'
                  }}
                >
                  {GAME_STATUS[gameCurrent.status] || gameCurrent.status}
                </span>
              </div>

              {gameCurrent.status === 'running' && (
                <div style={{ marginTop: 14, textAlign: 'center' }}>
                  <div
                    style={{
                      fontSize: 44,
                      fontWeight: 900,
                      color: gameRemaining(gameCurrent) <= 5 ? '#E63946' : '#C2410C',
                      fontVariantNumeric: 'tabular-nums',
                      lineHeight: 1.1
                    }}
                  >
                    {gameRemaining(gameCurrent)}s
                  </div>
                  <div style={{ fontSize: 13, color: '#6B7280' }}>
                    {gameRemaining(gameCurrent) > 0 ? '剩余时间' : '时间到，请结算发奖'}
                  </div>
                </div>
              )}

              <div style={{ display: 'flex', gap: 8, marginTop: 14, textAlign: 'center', flexWrap: 'wrap' }}>
                {gameCurrent.status === 'waiting' && (
                  <div style={{ flex: 1, minWidth: 90, background: '#E8F5E9', borderRadius: 8, padding: '8px 4px' }}>
                    <div style={{ fontSize: 18, fontWeight: 700, color: '#0F7B5F' }}>{gameLobbyCount}</div>
                    <div style={{ fontSize: 11, color: '#5A6069' }}>已进入等待</div>
                  </div>
                )}
                <div style={{ flex: 1, minWidth: 90, background: '#fafafa', borderRadius: 8, padding: '8px 4px' }}>
                  <div style={{ fontSize: 18, fontWeight: 700 }}>{Number(gameStats.participant_count || 0)}</div>
                  <div style={{ fontSize: 11, color: '#6B7280' }}>参与人数</div>
                </div>
                <div style={{ flex: 1, minWidth: 90, background: '#fafafa', borderRadius: 8, padding: '8px 4px' }}>
                  <div style={{ fontSize: 18, fontWeight: 700 }}>¥{Number(gameStats.total_score || 0).toLocaleString('zh-CN')}</div>
                  <div style={{ fontSize: 11, color: '#6B7280' }}>累计金额</div>
                </div>
                <div style={{ flex: 1, minWidth: 90, background: '#fafafa', borderRadius: 8, padding: '8px 4px' }}>
                  <div style={{ fontSize: 18, fontWeight: 700 }}>x{Number(gameStats.max_combo || 0)}</div>
                  <div style={{ fontSize: 11, color: '#6B7280' }}>最高连击</div>
                </div>
              </div>

              <div style={{ fontSize: 13, color: '#5A6069', lineHeight: 1.7, marginTop: 12 }}>
                {(gameCurrent.rewards || []).length > 0
                  ? gameCurrent.rewards.map((r) => `第 ${r.from}-${r.to} 名 +${r.points} 分`).join(' · ')
                  : '未配置奖励'}
              </div>

              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, marginTop: 14 }}>
                {gameCurrent.status === 'waiting' && (
                  <button className="btn btn-success" style={{ flex: 1, minWidth: 120 }} disabled={gameBusy} onClick={handleStartGame}>
                    ▶ 开始游戏
                  </button>
                )}
                {gameCurrent.status === 'running' && (
                  <>
                    <button className="btn btn-danger" style={{ flex: 1, minWidth: 120 }} disabled={gameBusy} onClick={handleEndGame}>
                      ⏹ 提前结束
                    </button>
                    <button className="btn btn-success" style={{ flex: 1, minWidth: 120 }} disabled={gameBusy} onClick={handleSettleGame}>
                      💰 结算发奖
                    </button>
                  </>
                )}
                {(gameCurrent.status === 'waiting' || gameCurrent.status === 'cancelled') && (
                  <button className="btn btn-outline" style={{ flex: 1, minWidth: 120 }} onClick={() => copyGameConfig(gameCurrent)}>
                    复制配置
                  </button>
                )}
                {gameCurrent.status === 'waiting' && (
                  <button className="btn btn-outline" style={{ flex: 1, minWidth: 120 }} disabled={gameBusy} onClick={handleCancelGame}>
                    取消本局
                  </button>
                )}
                {gameCurrent.status === 'settled' && (
                  <button className="btn btn-outline" style={{ flex: 1, minWidth: 120 }} onClick={() => copyGameConfig(gameCurrent)}>
                    复制配置再来一局
                  </button>
                )}
                <button
                  className="btn btn-outline"
                  style={{ flex: 1, minWidth: 120, color: '#E63946', borderColor: '#E63946' }}
                  disabled={gameBusy}
                  onClick={() => handleDeleteGame(gameCurrent)}
                >
                  删除记录
                </button>
              </div>

              {gameTop.length > 0 && (
                <div style={{ marginTop: 16, borderTop: '1px solid #f0f0f0', paddingTop: 10 }}>
                  <div style={{ fontSize: 13, fontWeight: 600, marginBottom: 6 }}>实时前 10</div>
                  {gameTop.map((p) => (
                    <div key={p.employee_id} style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '5px 0', fontSize: 13 }}>
                      <span style={{ minWidth: 22, flexShrink: 0, whiteSpace: 'nowrap', textAlign: 'right', color: '#6B7280', fontWeight: 700 }}>{p.rank_no}</span>
                      <span style={{ flex: 1 }}>
                        {p.name}
                        <span style={{ color: '#6B7280', fontSize: 11, marginLeft: 6 }}>{p.department}</span>
                      </span>
                      <span style={{ color: '#C2410C', fontWeight: 700 }}>¥{p.score.toLocaleString('zh-CN')}</span>
                      <span style={{ color: '#6B7280', width: 42, textAlign: 'right' }}>x{p.max_combo}</span>
                      {p.reward_points > 0 && (
                        <span style={{ color: '#0F7B5F', width: 52, textAlign: 'right' }}>+{p.reward_points}</span>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>
          ) : (
            <div className="card" style={{ marginTop: 12, textAlign: 'center', color: '#6B7280' }}>
              还没有比赛，先在下方创建一局
            </div>
          )}

          <div className="card">
            <h3 style={{ fontSize: 16, marginBottom: 12 }}>新建一局</h3>

            <label style={{ fontSize: 13, color: '#5A6069' }}>标题</label>
            <input
              className="input"
              value={gameForm.title}
              onChange={(e) => setGameForm({ ...gameForm, title: e.target.value })}
              placeholder="数钱大作战"
            />

            <label style={{ fontSize: 13, color: '#5A6069' }}>时长</label>
            <div style={{ display: 'flex', gap: 8, marginBottom: 10 }}>
              {[20, 30, 60].map((d) => (
                <button
                  key={d}
                  type="button"
                  className="btn"
                  style={{
                    flex: 1,
                    padding: 10,
                    fontSize: 13,
                    background: gameForm.duration === d ? '#C2410C' : '#f0f0f0',
                    color: gameForm.duration === d ? 'white' : '#333'
                  }}
                  onClick={() => setGameForm({ ...gameForm, duration: d })}
                >
                  {d} 秒
                </button>
              ))}
            </div>

            <label style={{ fontSize: 13, color: '#5A6069' }}>奖励配置（按名次区间）</label>
            {gameForm.rewards.map((r, idx) => (
              <div key={idx} style={{ display: 'flex', gap: 6, alignItems: 'center', marginBottom: 6 }}>
                <span style={{ fontSize: 13, color: '#6B7280' }}>第</span>
                <input
                  className="input"
                  type="number"
                  inputMode="numeric"
                  style={{ marginBottom: 0, width: 56 }}
                  value={r.from}
                  onChange={(e) => updateReward(idx, 'from', e.target.value)}
                />
                <span style={{ fontSize: 13, color: '#6B7280' }}>-</span>
                <input
                  className="input"
                  type="number"
                  inputMode="numeric"
                  style={{ marginBottom: 0, width: 56 }}
                  value={r.to}
                  onChange={(e) => updateReward(idx, 'to', e.target.value)}
                />
                <span style={{ fontSize: 13, color: '#6B7280' }}>名 +</span>
                <input
                  className="input"
                  type="number"
                  inputMode="numeric"
                  style={{ marginBottom: 0, flex: 1 }}
                  value={r.points}
                  onChange={(e) => updateReward(idx, 'points', e.target.value)}
                />
                <span style={{ fontSize: 13, color: '#6B7280' }}>分</span>
                <button
                  type="button"
                  className="btn btn-outline"
                  style={{ width: 'auto', padding: '4px 8px', fontSize: 13, color: '#E63946', borderColor: '#E63946' }}
                  onClick={() => removeReward(idx)}
                >
                  ✕
                </button>
              </div>
            ))}
            <button
              type="button"
              className="btn btn-outline"
              style={{ padding: 8, fontSize: 13, marginTop: 4 }}
              onClick={addReward}
            >
              + 添加奖励档位
            </button>

            <div style={{ fontSize: 13, color: '#5A6069', margin: '10px 0', lineHeight: 1.6 }}>
              最高单人 <b style={{ color: '#C2410C' }}>{rewardMaxSingle}</b> 分 · 全部发放合计{' '}
              <b style={{ color: '#C2410C' }}>{rewardTotal}</b> 分
            </div>

            <button className="btn btn-success" disabled={gameBusy} onClick={handleCreateGame}>
              {gameBusy ? '处理中…' : '创建比赛'}
            </button>
          </div>

          <div className="card">
            <h3 style={{ fontSize: 16, marginBottom: 10 }}>历史记录</h3>
            {gameSessions.length === 0 && (
              <p style={{ textAlign: 'center', color: '#6B7280', padding: 12 }}>暂无记录</p>
            )}
            {gameSessions.map((s) => (
              <div className="list-item" key={s.id}>
                <div style={{ flex: 1 }}>
                  <div style={{ fontWeight: 600, fontSize: 14 }}>
                    {s.title}
                    <span style={{ fontSize: 11, marginLeft: 6, color: '#6B7280' }}>
                      {GAME_STATUS[s.status] || s.status}
                    </span>
                  </div>
                  <div style={{ fontSize: 13, color: '#6B7280', marginTop: 2 }}>
                    {s.duration_seconds} 秒 · {Number(s.participant_count)} 人 · 最高 ¥{Number(s.top_score).toLocaleString('zh-CN')} ·{' '}
                    {new Date(s.created_at).toLocaleString('zh-CN')}
                  </div>
                </div>
                <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                  <button
                    className="btn btn-outline"
                    style={{ width: 'auto', padding: '5px 10px', fontSize: 13 }}
                    onClick={() => copyGameConfig(s)}
                  >复制</button>
                  <button
                    className="btn btn-outline"
                    style={{ width: 'auto', padding: '5px 10px', fontSize: 13, color: '#E63946', borderColor: '#E63946' }}
                    disabled={gameBusy}
                    onClick={() => handleDeleteGame(s)}
                  >删除</button>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* 弹幕管理 */}
      {tab === 'danmaku' && (
        <>
          <div className="card">
            <h4 style={{ fontSize: 15, marginBottom: 6 }}>📢 官方高亮弹幕</h4>
            <p style={{ fontSize: 13, color: '#6B7280', lineHeight: 1.7, marginBottom: 8 }}>
              以管理员身份发送，大屏金色高亮显示，不受 3 秒限频和敏感词限制。适合「拍卖 1 分钟后开始」等现场通知。
            </p>
            <div style={{ display: 'flex', gap: 8 }}>
              <input
                className="input"
                style={{ flex: 1, minWidth: 0, marginBottom: 0 }}
                maxLength={50}
                placeholder="例如：拍卖 1 分钟后开始"
                value={officialText}
                onChange={(e) => setOfficialText(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') handleSendOfficial()
                }}
              />
              <button
                className="btn btn-primary"
                style={{ width: 'auto', padding: '10px 14px', whiteSpace: 'nowrap' }}
                onClick={handleSendOfficial}
              >发送</button>
            </div>
          </div>

          <div className="card">
            <h4 style={{ fontSize: 15, marginBottom: 6 }}>🎚️ 大屏弹幕节奏</h4>
            <div style={{ fontSize: 13, color: '#6B7280', lineHeight: 1.7, marginBottom: 10 }}>
              <div>弹幕多时调低密度、调快速度；冷场时反之</div>
              <div>保存后大屏 <b>1.5 秒</b>内生效</div>
            </div>

            <div style={{ fontSize: 13, color: '#5A6069', marginBottom: 6 }}>密度</div>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 8, marginBottom: 12 }}>
              {DENSITY_OPTIONS.map((o) => (
                <button
                  key={o.label}
                  className="btn"
                  onClick={() => setDanmakuConfig((c) => ({ ...c, density: o.value }))}
                  style={{
                    padding: 10,
                    fontSize: 13,
                    background: Math.abs(danmakuConfig.density - o.value) < 0.01 ? '#C2410C' : '#f3f3f5',
                    color: Math.abs(danmakuConfig.density - o.value) < 0.01 ? '#fff' : '#333'
                  }}
                >{o.label}</button>
              ))}
            </div>

            <div style={{ fontSize: 13, color: '#5A6069', marginBottom: 6 }}>速度</div>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 8, marginBottom: 12 }}>
              {SPEED_OPTIONS.map((o) => (
                <button
                  key={o.label}
                  className="btn"
                  onClick={() => setDanmakuConfig((c) => ({ ...c, speed: o.value }))}
                  style={{
                    padding: 10,
                    fontSize: 13,
                    background: Math.abs(danmakuConfig.speed - o.value) < 0.01 ? '#C2410C' : '#f3f3f5',
                    color: Math.abs(danmakuConfig.speed - o.value) < 0.01 ? '#fff' : '#333'
                  }}
                >{o.label}</button>
              ))}
            </div>

            <button
              className="btn btn-primary"
              style={{ padding: 10, fontSize: 14 }}
              disabled={configBusy}
              onClick={handleSaveDanmakuConfig}
            >{configBusy ? '保存中…' : '保存节奏'}</button>
          </div>

          <div className="card">
            <h4 style={{ fontSize: 15, marginBottom: 6 }}>🖥️ 大屏显示方式</h4>
            <p style={{ fontSize: 13, color: '#6B7280', lineHeight: 1.7, marginBottom: 10 }}>
              切换后大屏 1.5 秒内生效，大屏底部「弹幕」按钮也可以循环切换。
            </p>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
              {['off', 'top', 'bottom', 'full'].map((key) => (
                <button
                  key={key}
                  className="btn"
                  disabled={danmakuBusy}
                  onClick={() => switchDanmaku(key)}
                  style={{
                    padding: 12,
                    fontSize: 14,
                    background: danmakuMode === key ? '#C2410C' : '#f3f3f5',
                    color: danmakuMode === key ? '#fff' : '#333'
                  }}
                >
                  {DANMAKU_LABEL[key]}
                </button>
              ))}
            </div>
            <div style={{ fontSize: 13, color: '#6B7280', lineHeight: 1.7, marginTop: 10 }}>
              <div>关闭：不显示弹幕</div>
              <div>顶部 / 底部：只在上 / 下方滚动；全屏：整屏滚动</div>
            </div>
          </div>

          <div className="card">
            <h4 style={{ fontSize: 15, marginBottom: 6 }}>🚫 敏感词库</h4>
            <div style={{ fontSize: 13, color: '#6B7280', lineHeight: 1.7, marginBottom: 8 }}>
              <div>每行一个词，或用逗号分隔；留空表示不过滤</div>
              <div>命中的弹幕会被服务端直接拒绝</div>
            </div>
            <textarea
              className="input"
              rows={5}
              style={{ resize: 'vertical', fontFamily: 'inherit', lineHeight: 1.6 }}
              value={danmakuWords}
              placeholder={'例如：\n不文明词1\n不文明词2'}
              onChange={(e) => setDanmakuWords(e.target.value)}
            />
            <button
              className="btn btn-primary"
              style={{ marginTop: 10, padding: 10, fontSize: 14 }}
              onClick={handleSaveDanmakuWords}
            >保存敏感词库</button>
          </div>

          <div className="card">
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 8 }}>
              <h4 style={{ fontSize: 15 }}>💬 最新弹幕（{danmakuList.length}）</h4>
              <button
                className="btn"
                style={{ width: 'auto', padding: '6px 10px', fontSize: 13, background: '#E63946', color: '#fff' }}
                onClick={handleClearDanmaku}
              >清空全部</button>
            </div>
            {danmakuList.length === 0 ? (
              <p style={{ textAlign: 'center', color: '#6B7280', padding: 20 }}>还没有弹幕</p>
            ) : (
              danmakuList.map((m) => (
                <div className="list-item" key={m.id} style={{ alignItems: 'flex-start' }}>
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div style={{ fontSize: 14, lineHeight: 1.5 }}>
                      <span style={{ color: '#C2410C', fontWeight: 600 }}>{m.name}</span>
                      <span style={{ color: '#333' }}>：{m.content}</span>
                      {m.is_highlight && (
                        <span style={{ marginLeft: 6, fontSize: 10, fontWeight: 700, color: '#B26A00', background: '#FFF3E0', borderRadius: 999, padding: '1px 6px' }}>官方</span>
                      )}
                      {isHitBlockedWord(m.content) && (
                        <span style={{ marginLeft: 6, fontSize: 10, fontWeight: 700, color: '#C62828', background: '#FFEBEE', borderRadius: 999, padding: '1px 6px' }}>命中敏感词</span>
                      )}
                    </div>
                    <div style={{ fontSize: 11, color: '#6B7280', marginTop: 2 }}>
                      {m.department || '—'} · {new Date(m.created_at).toLocaleString('zh-CN')}
                    </div>
                  </div>
                  <button
                    className="btn btn-outline"
                    style={{ width: 'auto', padding: '6px 10px', fontSize: 13, color: '#E63946', borderColor: '#E63946' }}
                    onClick={() => handleDeleteDanmaku(m)}
                  >删除</button>
                </div>
              ))
            )}
          </div>
        </>
      )}

      {/* 工具 */}
      {tab === 'tools' && (
        <div className="card">
          <div
            style={{
              marginBottom: 16,
              padding: 16,
              borderRadius: 12,
              border: '1px solid #E5E7EB',
              background: '#FFFFFF'
            }}
          >
            <h4 style={{ fontSize: 15, marginBottom: 8 }}>📶 网络测速</h4>
            <div style={{ fontSize: 13, color: '#6B7280', lineHeight: 1.7, marginBottom: 10 }}>
              <div>测手机到数据库的实际耗时，用来判断现场网络够不够快</div>
              <div>建议在会场用 WiFi 与手机流量各测一次</div>
            </div>
            <button
              className="btn btn-outline"
              style={{ width: 'auto', padding: '8px 16px' }}
              onClick={() => navigate('/speed')}
            >
              打开测速页 →
            </button>
          </div>
          <div
            style={{
              marginBottom: 16,
              padding: 16,
              borderRadius: 12,
              border: '1px solid #E5E7EB',
              background: '#FFFFFF'
            }}
          >
            <h4 style={{ fontSize: 15, marginBottom: 8 }}>🔢 出价台阶</h4>
            <div style={{ fontSize: 13, color: '#6B7280', lineHeight: 1.7, marginBottom: 10 }}>
              <div>每次出价必须是设置数字的整数倍，例如设为 <b>10</b>，则只能出 50、60、70 这类金额</div>
              <div>填 0 表示自由加价（每次可加 1 分）；一般开场前设定一次即可</div>
            </div>
            <div style={{ display: 'flex', gap: 10, alignItems: 'stretch' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 6, flex: '0 0 auto', border: '1px solid #E5E7EB', borderRadius: 10, padding: '0 12px', background: '#fff' }}>
                <input
                  type="number"
                  min={0}
                  max={500}
                  value={bidStepInput}
                  onChange={(e) => setBidStepInput(e.target.value)}
                  placeholder="10"
                  style={{ width: 64, border: 'none', outline: 'none', fontSize: 16, textAlign: 'center', padding: '12px 0', background: 'transparent' }}
                />
                <span style={{ fontSize: 14, color: '#6B7280' }}>分</span>
              </div>
              <button
                className="btn btn-primary"
                style={{ width: 'auto', flex: '0 0 auto', padding: '0 22px', whiteSpace: 'nowrap' }}
                onClick={handleSaveBidStep}
              >
                保存
              </button>
            </div>
            {bidStep !== null && (
              <div style={{ fontSize: 13, color: '#5A6069', marginTop: 10 }}>
                当前：{bidStep > 0 ? `${bidStep} 分台阶` : '自由加价（+1 起）'}
              </div>
            )}
          </div>

          <div
            style={{
              marginBottom: 16,
              padding: 16,
              borderRadius: 12,
              border: '1px solid #F3E1B5',
              background: '#FFFDF5'
            }}
          >
            <h4 style={{ fontSize: 15, marginBottom: 8 }}>🏷 品牌设置</h4>
            <div style={{ fontSize: 13, color: '#6B7280', lineHeight: 1.7, marginBottom: 10 }}>
              <div>公司全称用于现场大屏（字号大、单独一行）</div>
              <div>公司简称用于员工手机端（登录页、首页导航、浏览器标签）</div>
              <div>简称留空时自动取全称前 6 字加省略号</div>
            </div>
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
              <input
                className="input"
                style={{ width: 110, marginBottom: 0 }}
                placeholder="年份"
                value={brandYear}
                onChange={(e) => setBrandYear(e.target.value.replace(/[^0-9]/g, '').slice(0, 4))}
              />
              <input
                className="input"
                style={{ flex: 1, minWidth: 200, marginBottom: 0 }}
                placeholder="公司全称（大屏显示，可留空）"
                value={brandCompany}
                onChange={(e) => setBrandCompany(e.target.value)}
              />
              <input
                className="input"
                style={{ flex: 1, minWidth: 150, marginBottom: 0 }}
                placeholder="公司简称（手机端显示，可留空）"
                value={brandCompanyShort}
                onChange={(e) => setBrandCompanyShort(e.target.value)}
              />
              <button
                className="btn btn-primary"
                style={{ width: 'auto', padding: '10px 16px' }}
                disabled={brandBusy}
                onClick={handleSaveBrand}
              >
                {brandBusy ? '保存中…' : '保存'}
              </button>
            </div>
            <div style={{ fontSize: 12, color: '#8A6D3B', marginTop: 8, lineHeight: 1.7 }}>
              手机端预览：登录页「
              {brandText({ year: brandYear, company: brandCompany, company_short: brandCompanyShort }, '尾牙', { short: true })}」 ·
              首页「
              {brandText({ year: brandYear, company: brandCompany, company_short: brandCompanyShort }, '尾牙积分竞技平台', { short: true })}」
              <br />
              大屏预览：待机页第一行「{brandCompany || '（未填公司全称）'}」 · 角标「{brandYear} 尾牙现场」
            </div>
          </div>

          <div
            style={{
              marginBottom: 16,
              padding: 16,
              borderRadius: 12,
              border: '1px solid #FFCDD2',
              background: '#FFF8F8'
            }}
          >
            <h4 style={{ fontSize: 15, marginBottom: 8, color: '#C62828' }}>🧹 活动数据重置</h4>
            <p style={{ fontSize: 13, color: '#777', lineHeight: 1.7, marginBottom: 10 }}>
              试玩/彩排结束后使用，让正式活动从 0 分开始。会保留员工名单与角色、活动公告、积分预算上限。
            </p>

            {resetPreview ? (
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8, marginBottom: 12 }}>
                {[
                  ['员工账号', `${fmtCount(resetPreview.employees)} 个（已签到 ${fmtCount(resetPreview.checked_in)} 人）`],
                  ['员工持有积分', `${fmtCount(resetPreview.total_points)} 分`],
                  ['积分流水', `${fmtCount(resetPreview.point_history)} 条`],
                  ['闯关记录', `${fmtCount(resetPreview.game_record)} 条`],
                  ['热场游戏', `${fmtCount(resetPreview.game_sessions)} 局 / 成绩 ${fmtCount(resetPreview.game_scores)} 条`],
                  ['拍品', `${fmtCount(resetPreview.auction_items)} 件（试拍 ${fmtCount(resetPreview.trial_items)} 件）`],
                  ['出价记录', `${fmtCount(resetPreview.auction_bids)} 条 / 流水 ${fmtCount(resetPreview.auction_bid_logs)} 条`],
                  ['得标记录', `${fmtCount(resetPreview.auction_winners)} 条`],
                  ['弹幕', `${fmtCount(resetPreview.danmaku)} 条`]
                ].map(([label, value]) => (
                  <div key={label} style={{ background: '#fff', borderRadius: 8, padding: '8px 10px', border: '1px solid #F5DCDC' }}>
                    <div style={{ fontSize: 11, color: '#6B7280', marginBottom: 2 }}>{label}</div>
                    <div style={{ fontSize: 14, fontWeight: 700, color: '#333' }}>{value}</div>
                  </div>
                ))}
              </div>
            ) : (
              <p style={{ fontSize: 13, color: '#6B7280', marginBottom: 12 }}>正在读取统计...</p>
            )}

            <div style={{ padding: 10, background: '#FFF3E0', borderRadius: 8, fontSize: 13, color: '#B26A00', lineHeight: 1.6, marginBottom: 10 }}>
              ⚠️ 此操作不可恢复：员工积分归 0、签到状态清空、所有拍品、游戏记录和弹幕删除，大屏回到待机。建议先在「积分记录」导出备份。
            </div>

            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
              <input
                className="input"
                style={{ flex: 1, minWidth: 160, marginBottom: 0 }}
                placeholder="输入「重置活动」确认"
                value={resetConfirm}
                onChange={(e) => setResetConfirm(e.target.value)}
              />
              <button
                className="btn"
                style={{
                  width: 'auto',
                  padding: '10px 14px',
                  background: resetConfirm === '重置活动' ? '#E63946' : '#E8B4B8',
                  color: '#fff'
                }}
                disabled={resetBusy || resetConfirm !== '重置活动'}
                onClick={handleResetActivity}
              >
                {resetBusy ? '重置中...' : '确认清空并重置'}
              </button>
              <button
                className="btn btn-secondary"
                style={{ width: 'auto', padding: '10px 14px' }}
                disabled={resetBusy}
                onClick={loadResetPreview}
              >刷新统计</button>
            </div>
          </div>

          <button className="btn btn-primary" onClick={handleRefreshRanking}>
            🔄 重算排行榜字段
          </button>
          <p style={{ fontSize: 13, color: '#6B7280', marginTop: 6, lineHeight: 1.6 }}>
            仅重算数据库里的排名缓存字段，平时无需点击；查看实时名次请到「员工管理」，那里就是实时积分排名。
          </p>
          <div style={{ marginTop: 16, paddingTop: 16, borderTop: '1px solid #f0f0f0' }}>
            <h4 style={{ fontSize: 15, marginBottom: 8 }}>💴 数钱大作战</h4>
            <p style={{ fontSize: 13, color: '#6B7280', lineHeight: 1.6, marginBottom: 10 }}>
              已整合为正式版：在「热场游戏」中创建并发起，员工从首页进入，大屏打开 /display（展示账号）
              或 /stage（仅游戏）。原型页 /money-demo 与 /stage-demo 仍保留，可用于演示或回滚。
            </p>
            <div style={{ padding: 10, background: '#E8F5E9', borderRadius: 8, fontSize: 13, color: '#2A7F72', lineHeight: 1.7, marginBottom: 10 }}>
              展示账号：<b>DISPLAY01</b>（现场大屏）<br />
              用该工号在大屏设备登录后会自动进入 /display，只读展示游戏与拍卖，不计积分、不参与排名。
            </div>
            <div style={{ display: 'flex', gap: 8 }}>
              <a
                href={`${import.meta.env.BASE_URL}money-game`}
                target="_blank"
                rel="noreferrer"
                style={{
                  flex: 1,
                  padding: 10,
                  background: '#C2410C',
                  color: 'white',
                  borderRadius: 8,
                  textAlign: 'center',
                  fontSize: 13,
                  textDecoration: 'none'
                }}
              >
                员工端入口
              </a>
              <a
                href={`${import.meta.env.BASE_URL}display`}
                target="_blank"
                rel="noreferrer"
                style={{
                  flex: 1,
                  padding: 10,
                  background: '#f0f0f0',
                  color: '#333',
                  borderRadius: 8,
                  textAlign: 'center',
                  fontSize: 13,
                  textDecoration: 'none'
                }}
              >
                展示大屏
              </a>
            </div>
          </div>

          <div style={{ marginTop: 16, paddingTop: 16, borderTop: '1px solid #f0f0f0' }}>
            <h4 style={{ fontSize: 15, marginBottom: 8 }}>📥 导入员工名单</h4>
            <p style={{ fontSize: 13, color: '#6B7280', lineHeight: 1.6, marginBottom: 8 }}>
              每行一人，格式：工号,姓名,部门,角色。
              角色可填 admin / gamemaster / employee，也可填 管理员 / 关主 / 员工。
              部门用于个人页与大屏展示，可留空；员工登录时需输入工号 + 姓名，姓名必须与此处一致。
              已存在的工号只更新姓名、部门、角色，不影响积分和签到状态。
            </p>

            <textarea
              className="input"
              rows={6}
              style={{ resize: 'vertical', fontFamily: 'monospace', fontSize: 13, lineHeight: 1.6 }}
              placeholder={'EMP006,周七,财务部,employee\nEMP007,孙八,市场部,gamemaster'}
              value={importText}
              onChange={(e) => handleImportTextChange(e.target.value)}
            />

            <div style={{ display: 'flex', gap: 8, marginTop: 8 }}>
              <label
                style={{
                  flex: 1,
                  padding: 10,
                  background: '#f0f0f0',
                  borderRadius: 8,
                  textAlign: 'center',
                  fontSize: 13,
                  cursor: 'pointer'
                }}
              >
                选择 CSV 文件
                <input
                  type="file"
                  accept=".csv,text/csv"
                  style={{ display: 'none' }}
                  onChange={handleImportFile}
                />
              </label>
              <button
                className="btn btn-primary"
                style={{ flex: 1, padding: 10, fontSize: 13 }}
                disabled={importing}
                onClick={handleImportEmployees}
              >
                {importing ? '导入中…' : `导入 ${importPreview.rows.length} 人`}
              </button>
            </div>

            {importPreview.errors.length > 0 && (
              <div style={{ marginTop: 8, fontSize: 13, color: '#E63946', lineHeight: 1.6 }}>
                {importPreview.errors.slice(0, 5).map((err, i) => (
                  <div key={i}>{err}</div>
                ))}
                {importPreview.errors.length > 5 && (
                  <div>… 共 {importPreview.errors.length} 处错误</div>
                )}
              </div>
            )}

            {importPreview.rows.length > 0 && importPreview.errors.length === 0 && (
              <div style={{ marginTop: 8, fontSize: 13, color: '#16A34A' }}>
                已解析 {importPreview.rows.length} 人，可导入
              </div>
            )}
          </div>
        </div>
      )}

      {/* 积分记录 */}
      {tab === 'records' && (
        <>
          <div style={{ padding: '12px 12px 0', display: 'flex', gap: 8 }}>
            <input
              className="input"
              placeholder="搜索姓名或工号"
              value={recordKeyword}
              onChange={(e) => setRecordKeyword(e.target.value)}
              style={{ marginBottom: 0, flex: 1 }}
            />
            <button
              className="btn btn-success"
              style={{ width: 'auto', padding: '0 16px' }}
              onClick={exportCSV}
            >导出 CSV</button>
          </div>

          <div style={{ padding: '8px 12px', fontSize: 13, color: '#6B7280' }}>
            共 {filteredRecords.length} 条记录（最多显示最近 1000 条）
          </div>

          <div className="card">
            {filteredRecords.map((r) => (
              <div className="list-item" key={r.id}>
                <div style={{ flex: 1 }}>
                  <div style={{ fontWeight: 500, fontSize: 14 }}>
                    {r.employees?.name || '未知'}
                    <span style={{ fontSize: 11, marginLeft: 6, color: '#6B7280' }}>
                      {r.employees?.employee_no}
                    </span>
                    <span
                      style={{
                        marginLeft: 8,
                        fontSize: 13,
                        fontWeight: 600,
                        color: r.points >= 0 ? '#0F7B5F' : '#E63946'
                      }}
                    >
                      {r.points >= 0 ? '+' : ''}{r.points}
                    </span>
                  </div>
                  <div style={{ fontSize: 13, color: '#6B7280', marginTop: 2 }}>
                    {TYPE_LABEL[r.point_type] || r.point_type}
                    {r.reference ? ` · ${r.reference}` : ''}
                    {r.operator ? ` · 操作人 ${r.operator}` : ''}
                    {r.remark ? ` · ${r.remark}` : ''}
                  </div>
                  <div style={{ fontSize: 11, color: '#6B7280', marginTop: 2 }}>
                    {new Date(r.created_at).toLocaleString('zh-CN')}
                  </div>
                </div>
              </div>
            ))}
            {filteredRecords.length === 0 && (
              <p style={{ textAlign: 'center', color: '#6B7280', padding: 20 }}>暂无记录</p>
            )}
          </div>
        </>
      )}
    </div>
  )
}

function BudgetItem({ label, value, color = '#333' }) {
  return (
    <div style={{ background: '#fafafa', borderRadius: 10, padding: '12px 10px', textAlign: 'center' }}>
      <div style={{ fontSize: 13, color: '#6B7280', marginBottom: 4 }}>{label}</div>
      <div style={{ fontSize: 22, fontWeight: 800, color, fontVariantNumeric: 'tabular-nums' }}>
        {Number(value || 0).toLocaleString('zh-CN')}
      </div>
    </div>
  )
}

function ScreenRemote({ mode, onSwitch, disabled, compact = false }) {
  const options = [
    { key: 'idle', label: '待机' },
    { key: 'game', label: '游戏' },
    { key: 'auction', label: '拍卖' },
    { key: 'photos', label: '照片墙' }
  ]

  return (
    <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
      {options.map((o) => (
        <button
          key={o.key}
          className="btn"
          disabled={disabled}
          onClick={() => onSwitch(o.key)}
          style={{
            width: 'auto',
            padding: compact ? '5px 12px' : '9px 18px',
            fontSize: compact ? 12 : 14,
            background: mode === o.key ? '#C2410C' : '#f0f0f0',
            color: mode === o.key ? 'white' : '#333',
            borderRadius: 999,
            fontWeight: 600,
            opacity: disabled ? 0.6 : 1
          }}
        >
          {o.label}
        </button>
      ))}
    </div>
  )
}

function CountdownControls({ item, onStart, onCancel, compact = false }) {
  const [minutes, setMinutes] = useState('1.5')

  const seconds = Math.round(Number(minutes) * 60)
  const valid = Number.isFinite(seconds) && seconds >= 5 && seconds <= 3600
  const minPart = Math.floor(seconds / 60)
  const secPart = seconds % 60
  const hint = valid
    ? [minPart > 0 ? `${minPart} 分` : '', secPart > 0 ? `${secPart} 秒` : ''].filter(Boolean).join(' ') || `${seconds} 秒`
    : '请输入 5 秒～60 分钟之间的时长'

  const smallBtn = { width: 'auto', padding: '6px 11px', fontSize: 13 }

  return (
    <div style={compact
      ? { marginTop: 8, display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap', fontSize: 13 }
      : { marginTop: 12, padding: '10px 12px', background: '#fafafa', borderRadius: 10, border: '1px solid #f0f0f0' }}>
      {!compact && <div style={{ fontSize: 13, color: '#6B7280', marginBottom: 8 }}>⏱ 自动截标时长</div>}
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
        <button className="btn btn-secondary" style={smallBtn} onClick={() => onStart(10)}>10 秒</button>
        <button className="btn btn-secondary" style={smallBtn} onClick={() => onStart(20)}>20 秒</button>
        <button className="btn btn-secondary" style={smallBtn} onClick={() => onStart(30)}>30 秒</button>
        <span style={{ width: 1, height: 20, background: '#e5e5e5' }} />
        <span style={{ fontSize: 13, color: '#5A6069' }}>自定义</span>
        <input
          type="number"
          min="0.1"
          max="60"
          step="0.5"
          value={minutes}
          onChange={(e) => setMinutes(e.target.value)}
          style={{
            width: 64,
            padding: '6px 8px',
            fontSize: 13,
            border: '1px solid #ddd',
            borderRadius: 8,
            textAlign: 'center'
          }}
        />
        <span style={{ fontSize: 13, color: '#5A6069' }}>分钟</span>
        <button
          className="btn"
          disabled={!valid}
          style={{ ...smallBtn, opacity: valid ? 1 : 0.5 }}
          onClick={() => onStart(seconds)}
        >开始倒计时</button>
        {item.auto_settle && (
          <button className="btn btn-outline" style={smallBtn} onClick={onCancel}>取消自动截标</button>
        )}
      </div>
      {(compact ? !valid : true) && (
        <div style={{ fontSize: 11, color: valid ? '#6B7280' : '#d33', marginTop: compact ? 0 : 6 }}>
          {valid ? `= ${hint}` : hint}
        </div>
      )}
    </div>
  )
}
