import { createClient } from '@supabase/supabase-js'

// 替换成你的 Supabase 项目信息
// 在 Supabase 控制台 → Project Settings → API 里找到
const supabaseUrl = import.meta.env.VITE_SUPABASE_URL || 'https://your-project.supabase.co'
const supabaseAnonKey = import.meta.env.VITE_SUPABASE_ANON_KEY || 'your-anon-key'

// 统一请求超时：现场网络/数据库抖动时让请求快速失败并提示重试，
// 避免请求无限挂起导致「登录一直转圈无法登录」「数钱大作战卡住」。
const REQUEST_TIMEOUT_MS = 20000
const fetchWithTimeout = (url, options) => {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS)
  return fetch(url, { ...options, signal: controller.signal }).finally(() => clearTimeout(timer))
}

export const supabase = createClient(supabaseUrl, supabaseAnonKey, {
  global: { fetch: fetchWithTimeout }
})

// 数据库函数调用封装（保证事务原子性）
export const db = {
  // 签到
  checkIn: async (employeeId) => {
    const { data, error } = await supabase.rpc('check_in', { emp_id: employeeId })
    if (error) throw error
    return data[0]
  },

  // 游戏加分
  addGamePoint: async (employeeId, gameName, points, operator) => {
    const { data, error } = await supabase.rpc('add_game_point', {
      emp_id: employeeId,
      game: gameName,
      pts: points,
      operator_name: operator
    })
    if (error) throw error
    return data[0]
  },

  // 撤销游戏加分（管理员不限；关主限本人 10 分钟内）
  revokeGamePoint: async (gameRecordId, operatorId) => {
    const { data, error } = await supabase.rpc('revoke_game_point', {
      p_game_record_id: gameRecordId,
      p_operator_id: operatorId
    })
    if (error) throw error
    return data
  },

  // 提交出价
  submitBid: async (employeeId, itemId, bidPoints) => {
    const { data, error } = await supabase.rpc('submit_bid', {
      emp_id: employeeId,
      itm_id: itemId,
      bid_pts: bidPoints
    })
    if (error) throw error
    return data[0]
  },

  // 拍卖规则（当前出价台阶）
  getAuctionRules: async () => {
    const { data, error } = await supabase.rpc('get_auction_rules')
    if (error) throw error
    return data || { bid_step: 0 }
  },

  // 管理员设置出价台阶（0 = 自由加价）
  setBidStep: async (operatorId, step) => {
    const { data, error } = await supabase.rpc('set_bid_step', {
      p_operator_id: operatorId,
      p_step: step
    })
    if (error) throw error
    return data
  },

  // 结标
  settleAuction: async (itemId) => {
    const { data, error } = await supabase.rpc('settle_auction', { itm_id: itemId })
    if (error) throw error
    return data
  },

  // 出价详情（结标后所有人可看，管理员竞拍期间即可看）
  getAuctionBidDetail: async (itemId, viewerId) => {
    const { data, error } = await supabase.rpc('get_auction_bid_detail', {
      p_item_id: itemId,
      p_viewer_id: viewerId
    })
    if (error) throw error
    return data
  },

  // 管理员调整积分
  adjustPoints: async (employeeId, points, operator, remark) => {
    const { data, error } = await supabase.rpc('adjust_points', {
      emp_id: employeeId,
      pts: points,
      operator_name: operator,
      remark: remark
    })
    if (error) throw error
    return data[0]
  },

  // 刷新排行榜
  refreshRanking: async () => {
    const { error } = await supabase.rpc('refresh_ranking')
    if (error) throw error
  },

  // 上传拍品图片到公开存储桶，返回可访问的图片地址
  uploadAuctionImage: async (file) => {
    const ext = (file.name.split('.').pop() || 'jpg').toLowerCase()
    const path = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}.${ext}`
    const { error } = await supabase.storage
      .from('auction-images')
      .upload(path, file, { cacheControl: '31536000', contentType: file.type || undefined })
    if (error) throw error
    const { data } = supabase.storage.from('auction-images').getPublicUrl(path)
    return data.publicUrl
  },

  // 创建竞标商品（isBlind 为 true 时自动分配盲盒编号；isTrial 为试拍；isSealed 为暗标）
  createAuctionItem: async (name, basePoints, startTime, endTime, isBlind = false, isTrial = false, imageUrl = null, isSealed = false) => {
    const { data, error } = await supabase.rpc('create_auction_item', {
      p_name: name,
      p_base: basePoints,
      p_start: startTime,
      p_end: endTime,
      p_is_blind: isBlind,
      p_is_trial: isTrial,
      p_image_url: imageUrl,
      p_is_sealed: isSealed
    })
    if (error) throw error
    return data
  },

  // 撤销本人出价（每件拍品仅一次，暗标不可撤销）
  revokeBid: async (employeeId, itemId) => {
    const { data, error } = await supabase.rpc('revoke_bid', {
      p_employee_id: employeeId,
      p_item_id: itemId
    })
    if (error) throw error
    return data
  },

  // 本人出价与撤销机会
  getMyBidState: async (itemId, employeeId) => {
    const { data, error } = await supabase.rpc('get_my_bid_state', {
      p_item_id: itemId,
      p_employee_id: employeeId
    })
    if (error) throw error
    return (data && data[0]) || { bid_points: null, revoked_once: false, can_revoke: false }
  },

  // 管理员把盲盒改为公开拍品
  revealAuctionItem: async (itemId, operatorId) => {
    const { data, error } = await supabase.rpc('reveal_auction_item', {
      p_item_id: itemId,
      p_operator_id: operatorId
    })
    if (error) throw error
    return data
  },

  // 暗标拍品：切换名称可见性（公开名称 ↔ 盲盒），结标前随时可切换
  setAuctionItemVisibility: async (itemId, isBlind, operatorId) => {
    const { data, error } = await supabase.rpc('set_auction_item_visibility', {
      p_item_id: itemId,
      p_is_blind: isBlind,
      p_operator_id: operatorId
    })
    if (error) throw error
    return data
  },

  // 管理员给关主绑定游戏项目
  setEmployeeGame: async (employeeId, game, operatorId) => {
    const { data, error } = await supabase.rpc('set_employee_game', {
      p_employee_id: employeeId,
      p_game: game,
      p_operator_id: operatorId
    })
    if (error) throw error
    return data
  },

  // 已有拍品补图/换图（仅管理员）
  updateAuctionItemImage: async (itemId, imageUrl, operatorId) => {
    const { data, error } = await supabase.rpc('update_auction_item_image', {
      p_item_id: itemId,
      p_image_url: imageUrl,
      p_operator_id: operatorId
    })
    if (error) throw error
    return data
  },

  // 删除竞拍商品（仅管理员）
  deleteAuctionItem: async (itemId, operatorId) => {
    const { data, error } = await supabase.rpc('delete_auction_item', {
      p_item_id: itemId,
      p_operator_id: operatorId
    })
    if (error) throw error
    return data
  },

  // 管理员读取商品列表（含盲盒真实信息）
  getAdminItems: async (operatorId) => {
    const { data, error } = await supabase.rpc('get_auction_items_admin', {
      p_operator_id: operatorId
    })
    if (error) throw error
    return data || []
  },

  // 管理员读取单个商品（含盲盒真实信息）
  getAdminItem: async (itemId, operatorId) => {
    const { data, error } = await supabase.rpc('get_auction_item_admin', {
      p_item_id: itemId,
      p_operator_id: operatorId
    })
    if (error) throw error
    return (data && data[0]) || null
  },

  // 保存活动公告（id 为空表示新增）
  saveAnnouncement: async ({ id, title, content, sortOrder, isActive, operatorId }) => {
    const { data, error } = await supabase.rpc('save_announcement', {
      p_id: id || null,
      p_title: title,
      p_content: content,
      p_sort: sortOrder,
      p_active: isActive,
      p_operator_id: operatorId
    })
    if (error) throw error
    return data
  },

  // 删除活动公告
  deleteAnnouncement: async (id, operatorId) => {
    const { data, error } = await supabase.rpc('delete_announcement', {
      p_id: id,
      p_operator_id: operatorId
    })
    if (error) throw error
    return data
  },

  // 批量导入员工（按工号更新姓名/部门/角色，不影响积分）
  importEmployees: async (rows, operatorId) => {
    const { data, error } = await supabase.rpc('import_employees', {
      p_rows: rows,
      p_operator_id: operatorId
    })
    if (error) throw error
    return data
  },

  // ===== 数钱大作战（热场游戏） =====

  // 创建一局（管理员）
  createGameSession: async (title, duration, rewards, operatorId) => {
    const { data, error } = await supabase.rpc('create_game_session', {
      p_title: title,
      p_duration: duration,
      p_rewards: rewards,
      p_operator_id: operatorId
    })
    if (error) throw error
    return data
  },

  // 开始（管理员）
  startGameSession: async (sessionId, operatorId) => {
    const { data, error } = await supabase.rpc('start_game_session', {
      p_session_id: sessionId,
      p_operator_id: operatorId
    })
    if (error) throw error
    return data
  },

  // 提前结束（管理员）
  endGameSession: async (sessionId, operatorId) => {
    const { data, error } = await supabase.rpc('end_game_session', {
      p_session_id: sessionId,
      p_operator_id: operatorId
    })
    if (error) throw error
    return data
  },

  // 结算发奖（管理员，幂等）
  settleGameSession: async (sessionId, operatorId) => {
    const { data, error } = await supabase.rpc('settle_game_session', {
      p_session_id: sessionId,
      p_operator_id: operatorId
    })
    if (error) throw error
    return data
  },

  // 取消（管理员）
  cancelGameSession: async (sessionId, operatorId) => {
    const { data, error } = await supabase.rpc('cancel_game_session', {
      p_session_id: sessionId,
      p_operator_id: operatorId
    })
    if (error) throw error
    return data
  },

  // 删除（管理员）
  deleteGameSession: async (sessionId, operatorId) => {
    const { data, error } = await supabase.rpc('delete_game_session', {
      p_session_id: sessionId,
      p_operator_id: operatorId
    })
    if (error) throw error
    return data
  },

  // 当前/最近一局（含服务器时间，公开）
  getCurrentGameSession: async () => {
    const { data, error } = await supabase.rpc('get_current_game_session')
    if (error) throw error
    return (data && data[0]) || null
  },

  // 实时榜单（公开）
  getGameLeaderboard: async (sessionId, limit = 20) => {
    const { data, error } = await supabase.rpc('get_game_leaderboard', {
      p_session_id: sessionId,
      p_limit: limit
    })
    if (error) throw error
    return data || []
  },

  // 本局统计（公开）
  getGameStats: async (sessionId) => {
    const { data, error } = await supabase.rpc('get_game_stats', {
      p_session_id: sessionId
    })
    if (error) throw error
    return (data && data[0]) || { participant_count: 0, total_score: 0, max_combo: 0 }
  },

  // 提交成绩
  submitGameScore: async (sessionId, employeeId, score, taps, maxCombo) => {
    const { data, error } = await supabase.rpc('submit_game_score', {
      p_session_id: sessionId,
      p_employee_id: employeeId,
      p_score: score,
      p_taps: taps,
      p_max_combo: maxCombo
    })
    if (error) throw error
    return (data && data[0]) || null
  },

  // 我的本局结果
  getMyGameResult: async (sessionId, employeeId) => {
    const { data, error } = await supabase.rpc('get_my_game_result', {
      p_session_id: sessionId,
      p_employee_id: employeeId
    })
    if (error) throw error
    return (data && data[0]) || null
  },

  // 管理员比赛列表
  getGameSessionsAdmin: async (operatorId) => {
    const { data, error } = await supabase.rpc('get_game_sessions_admin', {
      p_operator_id: operatorId
    })
    if (error) throw error
    return data || []
  },

  // 游戏等待人数：进入页面时每 5 秒心跳一次
  heartbeatGameLobby: async (sessionId, employeeId) => {
    const { data, error } = await supabase.rpc('heartbeat_game_lobby', {
      p_session_id: sessionId,
      p_employee_id: employeeId
    })
    if (error) throw error
    return Number(data || 0)
  },

  // 游戏等待人数（公开）
  getGameLobbyCount: async (sessionId) => {
    const { data, error } = await supabase.rpc('get_game_lobby_count', {
      p_session_id: sessionId
    })
    if (error) throw error
    return Number(data || 0)
  },

  // 展示大屏：当前/下一件拍品 + 实时出价统计（公开）
  getDisplayAuction: async () => {
    const { data, error } = await supabase.rpc('get_display_auction')
    if (error) throw error
    return data || { mode: 'none' }
  },

  // 展示大屏当前画面模式：idle / game / auction / photos
  getDisplayMode: async () => {
    const { data, error } = await supabase.rpc('get_display_mode')
    if (error) throw error
    return ['idle', 'game', 'auction', 'photos'].includes(data) ? data : 'idle'
  },

  // 切换展示大屏画面（管理员或展示账号）
  setDisplayMode: async (operatorId, mode) => {
    const { data, error } = await supabase.rpc('set_display_mode', {
      p_mode: mode,
      p_operator_id: operatorId
    })
    if (error) throw error
    return data
  },

  // 品牌信息（年份 + 公司名）
  getBrandConfig: async () => {
    const { data, error } = await supabase.rpc('get_brand_config')
    if (error) throw error
    return data || {}
  },

  setBrandConfig: async (year, company, companyShort, operatorId) => {
    const { data, error } = await supabase.rpc('set_brand_config', {
      p_year: year,
      p_company: company,
      p_company_short: companyShort,
      p_operator_id: operatorId
    })
    if (error) throw error
    return data
  },

  // 一键倒计时自动截标（管理员）
  startAuctionCountdown: async (itemId, seconds, operatorId) => {
    const { data, error } = await supabase.rpc('start_auction_countdown', {
      p_item_id: itemId,
      p_seconds: seconds,
      p_operator_id: operatorId
    })
    if (error) throw error
    return data
  },

  cancelAuctionCountdown: async (itemId, operatorId) => {
    const { data, error } = await supabase.rpc('cancel_auction_countdown', {
      p_item_id: itemId,
      p_operator_id: operatorId
    })
    if (error) throw error
    return data
  },

  // 结算已到时间的自动截标拍品（大屏轮询时调用）
  autoSettleExpiredAuctions: async () => {
    const { data, error } = await supabase.rpc('auto_settle_expired_auctions')
    if (error) throw error
    return data || { settled_count: 0, messages: [] }
  },

  // 设置大屏当前拍品（管理员）
  setDisplayItem: async (itemId, operatorId) => {
    const { data, error } = await supabase.rpc('set_display_item', {
      p_item_id: itemId,
      p_operator_id: operatorId
    })
    if (error) throw error
    return data
  },

  // 清除大屏当前拍品，回到等待上架（管理员）
  clearDisplayItem: async (operatorId) => {
    const { data, error } = await supabase.rpc('clear_display_item', {
      p_operator_id: operatorId
    })
    if (error) throw error
    return data
  },

  // 积分预算统计（管理员）
  getPointsBudgetStats: async (operatorId) => {
    const { data, error } = await supabase.rpc('get_points_budget_stats', {
      p_operator_id: operatorId
    })
    if (error) throw error
    return data || {}
  },

  // 设置积分发放上限（管理员）
  setPointsBudget: async (operatorId, budget) => {
    const { data, error } = await supabase.rpc('set_points_budget', {
      p_operator_id: operatorId,
      p_budget: budget
    })
    if (error) throw error
    return data
  },

  // 活动数据重置预览（管理员）
  getActivityResetPreview: async (operatorId) => {
    const { data, error } = await supabase.rpc('get_activity_reset_preview', {
      p_operator_id: operatorId
    })
    if (error) throw error
    return data || {}
  },

  // 清空试玩数据并重置全员积分（管理员）
  resetActivityData: async (operatorId, confirmText) => {
    const { data, error } = await supabase.rpc('reset_activity_data', {
      p_operator_id: operatorId,
      p_confirm: confirmText
    })
    if (error) throw error
    return data || {}
  },

  // ===== 现场弹幕 =====

  // 发送弹幕（单条最多 50 字，同一员工 3 秒限频）
  sendDanmaku: async (employeeId, content) => {
    const { data, error } = await supabase.rpc('send_danmaku', {
      p_employee_id: employeeId,
      p_content: content
    })
    if (error) throw error
    return data
  },

  // 增量拉取弹幕：afterId 为空时返回最近 limit 条
  getDanmaku: async (afterId = null, limit = 50) => {
    const { data, error } = await supabase.rpc('get_danmaku', {
      p_after_id: afterId,
      p_limit: limit
    })
    if (error) throw error
    return data || []
  },

  // 大屏弹幕模式：off / top / bottom / full
  getDanmakuMode: async () => {
    const { data, error } = await supabase.rpc('get_danmaku_mode')
    if (error) throw error
    return ['off', 'top', 'bottom', 'full'].includes(data) ? data : 'off'
  },

  // 敏感词库版本号（词库保存时间），用于大屏/员工端发现变更后重新过滤
  getDanmakuVersion: async () => {
    const { data, error } = await supabase.rpc('get_danmaku_version')
    if (error) throw error
    return data || ''
  },

  // 大屏弹幕节奏：speed 滚动速度、density 同时展示数量
  getDanmakuConfig: async () => {
    const { data, error } = await supabase.rpc('get_danmaku_config')
    if (error) throw error
    return data || { speed: 1, density: 1 }
  },

  // 管理员保存大屏弹幕节奏
  setDanmakuConfig: async (operatorId, speed, density) => {
    const { data, error } = await supabase.rpc('set_danmaku_config', {
      p_operator_id: operatorId,
      p_speed: speed,
      p_density: density
    })
    if (error) throw error
    return data
  },

  // 管理员发送官方高亮弹幕
  sendOfficialDanmaku: async (operatorId, content) => {
    const { data, error } = await supabase.rpc('send_official_danmaku', {
      p_operator_id: operatorId,
      p_content: content
    })
    if (error) throw error
    return data
  },

  // 切换大屏弹幕模式（管理员或展示账号）
  setDanmakuMode: async (operatorId, mode) => {
    const { data, error } = await supabase.rpc('set_danmaku_mode', {
      p_mode: mode,
      p_operator_id: operatorId
    })
    if (error) throw error
    return data
  },

  // 管理员弹幕列表（最近 200 条）
  getDanmakuAdmin: async (operatorId) => {
    const { data, error } = await supabase.rpc('get_danmaku_admin', {
      p_operator_id: operatorId
    })
    if (error) throw error
    return data || []
  },

  // 管理员删除单条弹幕
  deleteDanmaku: async (id, operatorId) => {
    const { data, error } = await supabase.rpc('delete_danmaku', {
      p_id: id,
      p_operator_id: operatorId
    })
    if (error) throw error
    return data
  },

  // 管理员清空全部弹幕
  clearDanmaku: async (operatorId) => {
    const { data, error } = await supabase.rpc('clear_danmaku', {
      p_operator_id: operatorId
    })
    if (error) throw error
    return data
  },

  // 管理员读取弹幕设置（模式 + 敏感词）
  getDanmakuSettings: async (operatorId) => {
    const { data, error } = await supabase.rpc('get_danmaku_settings', {
      p_operator_id: operatorId
    })
    if (error) throw error
    return data || { mode: 'off', words: '' }
  },

  // 管理员保存敏感词库
  setDanmakuBlockedWords: async (operatorId, words) => {
    const { data, error } = await supabase.rpc('set_danmaku_blocked_words', {
      p_operator_id: operatorId,
      p_words: words
    })
    if (error) throw error
    return data
  }
}
