import { useEffect, useRef, useState } from 'react'
import { useParams, useSearchParams, useNavigate, useLocation } from 'react-router-dom'
import { useAuth } from '../context/AuthContext'
import { supabase, db } from '../lib/supabase'
import { adminItemLabel } from '../lib/itemName'

const fmtTime = (t) =>
  t ? new Date(t).toLocaleString('zh-CN', { hour12: false }) : ''

export default function Bid() {
  const { itemId: pathItemId } = useParams()
  const [searchParams] = useSearchParams()
  const itemId = searchParams.get('id') || pathItemId
  const navigate = useNavigate()
  const location = useLocation()
  const { employee, refreshEmployee } = useAuth()
  const [item, setItem] = useState(null)
  const [bid, setBid] = useState('')
  const [existingBid, setExistingBid] = useState(null)
  const [detail, setDetail] = useState(null)
  const [message, setMessage] = useState('')
  const [bidStep, setBidStep] = useState(0)
  const [bidState, setBidState] = useState({ bid_points: null, revoked_once: false, can_revoke: false })
  // 用户正在改输入框时不覆盖，避免轮询把已输入的数字冲掉
  const bidDirtyRef = useRef(false)

  const isAdmin = employee?.role === 'admin'
  const available = (employee?.current_points || 0) - (employee?.locked_points || 0)
  const oldPoints = existingBid?.bid_points || 0
  // 台阶 > 0 时的最小可选值
  const nextMultiple = (v, step) => (step > 0 ? Math.ceil(v / step) * step : v)
  const minFirstBid = item ? nextMultiple(item.base_points, bidStep) : 0
  const minNextBid = bidStep > 0 ? nextMultiple(oldPoints + 1, bidStep) : oldPoints + 1

  useEffect(() => {
    if (!itemId) {
      navigate('/auction', { replace: true })
      return
    }
    refreshEmployee()
    loadItem()
    loadExistingBid()
    loadBidState()
    loadDetail()
    db.getAuctionRules()
      .then((r) => setBidStep(Number(r?.bid_step) || 0))
      .catch(() => setBidStep(0))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // 竞拍期间自动刷新：停在大屏或别人加价后，本页几秒内同步最新状态
  useEffect(() => {
    if (!item?.status) return
    if (item.status !== 'active') {
      // 结标后拉一次结果，让留在页面的人直接看到得标信息
      loadDetail()
      return
    }
    const refresh = async () => {
      if (document.hidden) return
      if (isAdmin) {
        // 管理员看实时出价
        loadDetail()
        return
      }
      // 员工看拍品状态、自己的出价与是否被撤销
      loadItem()
      loadBidState()
      loadExistingBid()
    }
    const timer = setInterval(refresh, isAdmin ? 5000 : 3000)
    return () => clearInterval(timer)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [item?.status, isAdmin, itemId, employee?.id])

  const loadItem = async () => {
    if (isAdmin) {
      setItem(await db.getAdminItem(itemId, employee.id))
      return
    }
    const { data } = await supabase
      .from('auction_items_public')
      .select('*')
      .eq('id', itemId)
      .single()
    setItem(data)
  }

  const loadExistingBid = async () => {
    const { data } = await supabase
      .from('auction_bids')
      .select('*')
      .eq('item_id', itemId)
      .eq('employee_id', employee.id)
      .eq('status', 'active')
      .maybeSingle()
    if (data) {
      setExistingBid(data)
      if (!bidDirtyRef.current) setBid(String(data.bid_points))
    } else {
      setExistingBid(null)
    }
  }

  const loadBidState = async () => {
    if (!employee?.id) return
    try {
      setBidState(await db.getMyBidState(itemId, employee.id))
    } catch {
      setBidState({ bid_points: null, revoked_once: false, can_revoke: false })
    }
  }

  // 结标后所有人可看；竞拍期间只有管理员可看
  const loadDetail = async () => {
    if (!employee?.id) return
    try {
      const data = await db.getAuctionBidDetail(itemId, employee.id)
      setDetail(data)
    } catch (e) {
      setDetail(null)
    }
  }

  const handleSubmit = async () => {
    const pts = parseInt(bid, 10)
    if (!pts || pts <= 0) {
      setMessage('请输入有效出价')
      return
    }
    if (pts < item.base_points) {
      setMessage(`出价不可低于起标分 ${item.base_points}`)
      return
    }
    if (bidStep > 0 && pts % bidStep !== 0) {
      setMessage(`出价须为 ${bidStep} 分的整数倍，例如 ${nextMultiple(pts, bidStep)} 分`)
      return
    }
    if (bidStep > 0 && !existingBid && pts < minFirstBid) {
      setMessage(`起标 ${item.base_points} 分，首次出价至少 ${minFirstBid} 分（${bidStep} 分台阶）`)
      return
    }
    if (pts <= oldPoints) {
      setMessage(`出价只能上调：新出价必须高于当前出价 ${oldPoints} 分`)
      return
    }
    try {
      await db.submitBid(employee.id, itemId, pts)
      bidDirtyRef.current = false
      setMessage(`✅ ${existingBid ? '出价已上调' : '出价成功'}！${pts} 分`)
      await refreshEmployee()
      await loadExistingBid()
      await loadBidState()
      await loadDetail()
    } catch (e) {
      setMessage('❌ ' + e.message)
    }
  }

  // 撤销出价：每件拍品仅一次（暗标不可撤销）
  const handleRevoke = async () => {
    if (!existingBid) return
    if (!confirm(`确认撤销当前出价 ${existingBid.bid_points} 分？\n冻结积分会退回，但这件拍品不能再撤销第二次。`)) return
    try {
      const msg = await db.revokeBid(employee.id, itemId)
      bidDirtyRef.current = false
      setMessage('✅ ' + msg)
      setBid('')
      await refreshEmployee()
      await loadExistingBid()
      await loadBidState()
      await loadDetail()
    } catch (e) {
      setMessage('❌ ' + e.message)
    }
  }

  if (!item) return <div className="loading">加载中...</div>

  const highestBidders = detail?.highest_bidders || []
  const winner = detail?.winner
  const tiedWinner =
    highestBidders.find((b) => winner && b.employee_no === winner.employee_no) || highestBidders[0]

  return (
    <div className="app-container">
      <div className="navbar">
        <button className="back-btn" onClick={() => navigate(location.state?.from || '/auction')}>←</button>
        <span className="title">竞标</span>
        <span></span>
      </div>

      {message && <div className="toast">{message}</div>}

      <div className="card">
        {item.image_url && (
          <img
            src={item.image_url}
            alt={item.item_name}
            style={{
              width: '100%',
              maxHeight: 280,
              objectFit: 'contain',
              background: '#F3F4F6',
              borderRadius: 12,
              marginBottom: 12,
              display: 'block'
            }}
          />
        )}
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
            <h2 style={{ fontSize: 20 }}>{isAdmin ? adminItemLabel(item) : item.item_name}</h2>
            {item.is_sealed && (
              <span className="badge" style={{ background: '#F3E8FF', color: '#7C3AED' }}>🔒 暗标</span>
            )}
          </div>
          <span className={`badge ${item.status === 'active' ? 'badge-active' : item.status === 'settled' ? 'badge-settled' : 'badge-pending'}`}>
            {item.status === 'active' ? '🔥 进行中' : item.status === 'settled' ? '已结标' : '未开始'}
          </span>
        </div>
        {item.description && <p style={{ color: '#5A6069', marginBottom: 12 }}>{item.description}</p>}
        <div style={{ display: 'flex', justifyContent: 'space-between' }}>
          <div>
            <div style={{ color: '#6B7280', fontSize: 13 }}>起标积分</div>
            <div style={{ fontSize: 22, fontWeight: 700, color: '#C2410C' }}>{item.base_points}</div>
          </div>
          <div style={{ textAlign: 'right' }}>
            <div style={{ color: '#6B7280', fontSize: 13 }}>结束时间</div>
            <div style={{ fontSize: 14 }}>{fmtTime(item.end_time)}</div>
          </div>
        </div>
      </div>

      {item.status === 'active' && (
        <>
          {item.is_trial && (
            <div className="card" style={{ background: '#E8F5E9' }}>
              <div style={{ fontWeight: 700, color: '#0F7B5F', marginBottom: 4 }}>🧪 试拍商品</div>
              <div style={{ fontSize: 13, color: '#5A6069', lineHeight: 1.6 }}>
                本次出价只做演练，和正式拍卖一样会暂时冻结积分；截标后所有冻结积分原路退回，不扣分、不产生得标者。
              </div>
            </div>
          )}

          {item.is_sealed && (
            <div className="card" style={{ background: '#F3E8FF' }}>
              <div style={{ fontWeight: 700, color: '#7C3AED', marginBottom: 4 }}>🔒 暗标拍品</div>
              <div style={{ fontSize: 13, color: '#5A6069', lineHeight: 1.6 }}>
                暗标：每人只能出价一次，出价后不可修改、不可撤销；竞拍期间所有人（含大屏）都看不到最高价，结标后统一揭晓。
              </div>
            </div>
          )}

          <div className="card" style={{ background: '#E8F5E9' }}>
            <div style={{ textAlign: 'center' }}>
              <div style={{ color: '#6B7280', fontSize: 13 }}>您的可用积分</div>
              <div style={{ fontSize: 36, fontWeight: 700, color: '#0F7B5F' }}>{available}</div>
            </div>
          </div>

          {item.is_sealed && existingBid ? (
            <div className="card" style={{ textAlign: 'center' }}>
              <div style={{ fontSize: 13, color: '#6B7280' }}>您已提交暗标出价</div>
              <div style={{ fontSize: 36, fontWeight: 700, color: '#7C3AED', margin: '6px 0' }}>
                {existingBid.bid_points} 分
              </div>
              <div style={{ fontSize: 13, color: '#6B7280' }}>暗标不可修改、不可撤销，请等待结标揭晓</div>
            </div>
          ) : (
            <div className="card">
              <h3 style={{ marginBottom: 4 }}>
                {existingBid ? '修改您的出价' : item.is_sealed ? '输入暗标出价' : '输入您的出价'}
              </h3>
              <p style={{ fontSize: 13, color: '#6B7280', marginBottom: 12 }}>
                {item.is_sealed
                  ? '暗标只能出价一次，提交后不可修改、不可撤销'
                  : '出价可以修改，但只能往上加，不能下调'}
                {bidStep > 0 ? `；每次出价须为 ${bidStep} 分的整数倍` : '；可按 1 分递增'}
              </p>
              <input
                className="input"
                type="number"
                inputMode="numeric"
                min={existingBid ? minNextBid : minFirstBid}
                step={bidStep > 0 ? bidStep : 1}
                placeholder={`起标 ${item.base_points} 分${bidStep > 0 ? `（${bidStep} 分台阶）` : ''}`}
                value={bid}
                onChange={(e) => {
                  bidDirtyRef.current = true
                  setBid(e.target.value)
                }}
              />
              {existingBid && (
                <p style={{ marginTop: 8, fontSize: 13, color: '#5A6069' }}>
                  您当前出价：<b style={{ color: '#C2410C' }}>{existingBid.bid_points}</b> 分
                  （新出价必须高于此金额）
                </p>
              )}
              <button
                className="btn btn-primary"
                style={{ marginTop: 16 }}
                onClick={handleSubmit}
                disabled={item.status !== 'active'}
              >
                {item.is_sealed
                  ? '提交暗标出价'
                  : existingBid
                    ? (item.is_trial ? '提交试拍上调价' : '提交上调出价')
                    : (item.is_trial ? '提交试拍' : '提交竞标')}
              </button>
              {!item.is_sealed && existingBid && (
                bidState.can_revoke ? (
                  <button
                    className="btn btn-outline"
                    style={{ marginTop: 10, color: '#E63946', borderColor: '#E63946' }}
                    onClick={handleRevoke}
                  >
                    撤销出价（每件拍品仅一次）
                  </button>
                ) : (
                  <p style={{ marginTop: 10, fontSize: 13, color: '#6B7280', textAlign: 'center' }}>
                    {bidState.revoked_once ? '该拍品已使用过撤销机会，不能再撤销' : '当前不可撤销出价'}
                  </p>
                )
              )}
            </div>
          )}

          {isAdmin && detail && (
            <BidDetail detail={detail} title="实时出价（仅管理员可见）" />
          )}

          {!isAdmin && (
            <p style={{ textAlign: 'center', color: '#6B7280', fontSize: 13, margin: '12px 20px' }}>
              结标后可查看所有出价记录
            </p>
          )}
        </>
      )}

      {item.status === 'settled' && (
        <>
          <div className="card">
            <h3 style={{ marginBottom: 12 }}>{item.is_trial ? '试拍结果' : '竞标结果'}</h3>

            {item.is_trial ? (
              <>
                <div style={{ padding: 14, background: '#E8F5E9', borderRadius: 10, marginBottom: 10 }}>
                  <div style={{ fontSize: 20, fontWeight: 700, color: '#0F7B5F' }}>🧪 试拍已结束</div>
                  <div style={{ fontSize: 13, color: '#5A6069', marginTop: 6, lineHeight: 1.6 }}>
                    所有冻结积分已原路退回，本次不扣分、不产生得标者。感谢大家参与演练。
                  </div>
                </div>

                <div style={{ display: 'flex', textAlign: 'center' }}>
                  <div style={{ flex: 1 }}>
                    <div style={{ fontSize: 13, color: '#6B7280' }}>试拍最高价</div>
                    <div style={{ fontSize: 26, fontWeight: 700, color: '#C2410C', marginTop: 2 }}>
                      {detail?.highest_bid ?? '-'}
                    </div>
                  </div>
                  <div style={{ flex: 1 }}>
                    <div style={{ fontSize: 13, color: '#6B7280' }}>出价人数</div>
                    <div style={{ fontSize: 26, fontWeight: 700, marginTop: 2 }}>{detail?.bidder_count ?? '-'}</div>
                  </div>
                  <div style={{ flex: 1 }}>
                    <div style={{ fontSize: 13, color: '#6B7280' }}>出价总次数</div>
                    <div style={{ fontSize: 26, fontWeight: 700, marginTop: 2 }}>{detail?.bid_count ?? '-'}</div>
                  </div>
                </div>
              </>
            ) : (
              <>
                <div style={{ padding: 14, background: '#FFF8E1', borderRadius: 10, marginBottom: 10 }}>
                  <div style={{ fontSize: 13, color: '#6B7280', marginBottom: 6 }}>获得物品者</div>
                  {winner ? (
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                      <div>
                        <span style={{ fontSize: 20, fontWeight: 700 }}>{winner.name}</span>
                        <span style={{ fontSize: 13, color: '#6B7280', marginLeft: 6 }}>
                          {winner.department} · {winner.employee_no}
                        </span>
                        {tiedWinner?.created_at && (
                          <div style={{ fontSize: 13, color: '#6B7280', marginTop: 4 }}>
                            出价时间：{fmtTime(tiedWinner.created_at)}
                          </div>
                        )}
                      </div>
                      <span style={{ fontSize: 20, fontWeight: 700, color: '#C2410C' }}>
                        {winner.win_points} 分
                      </span>
                    </div>
                  ) : (
                    <div style={{ color: '#6B7280', fontSize: 14 }}>流标（无人出价）</div>
                  )}
                </div>

                <div style={{ padding: 14, background: '#f5f5f7', borderRadius: 10 }}>
                  <div style={{ fontSize: 13, color: '#6B7280', marginBottom: 6 }}>
                    出价最高者{highestBidders.length > 1 ? `（${highestBidders.length} 人同价）` : ''}
                  </div>
                  {highestBidders.length > 0 ? (
                    <>
                      {highestBidders.map((b) => {
                        const isTieWinner = highestBidders.length > 1 && tiedWinner === b
                        return (
                          <div
                            key={`${b.employee_no}-${b.created_at}`}
                            style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '4px 0' }}
                          >
                            <div>
                              <div>
                                <span style={{ fontSize: 17, fontWeight: 600 }}>{b.name}</span>
                                <span style={{ fontSize: 13, color: '#6B7280', marginLeft: 6 }}>
                                  {b.department} · {b.employee_no}
                                </span>
                              </div>
                              <div style={{ fontSize: 13, color: '#6B7280', marginTop: 4 }}>
                                出价时间：{fmtTime(b.created_at)}
                              </div>
                            </div>
                            <div style={{ textAlign: 'right' }}>
                              <div style={{ fontSize: 17, fontWeight: 700, color: '#C2410C' }}>
                                {b.bid_points} 分
                              </div>
                              {highestBidders.length > 1 && (
                                <span className={`badge ${isTieWinner ? 'badge-active' : 'badge-settled'}`} style={{ marginTop: 4 }}>
                                  {isTieWinner ? '🏆 得标' : '出价较晚'}
                                </span>
                              )}
                            </div>
                          </div>
                        )
                      })}
                      {highestBidders.length > 1 && (
                        <div style={{ marginTop: 8, padding: 10, background: '#FFF8E1', borderRadius: 8, fontSize: 13, color: '#A66300', lineHeight: 1.6 }}>
                          最高出价共有 {highestBidders.length} 人相同（{detail?.highest_bid} 分）。
                          按规则「出价金额相同时，以出价时间较早者得标」，
                          由 <b>{tiedWinner?.name}</b>（{fmtTime(tiedWinner?.created_at)} 出价）获得。
                        </div>
                      )}
                    </>
                  ) : (
                    <div style={{ color: '#6B7280' }}>无</div>
                  )}
                </div>

                <div style={{ display: 'flex', marginTop: 14, textAlign: 'center' }}>
                  <div style={{ flex: 1 }}>
                    <div style={{ fontSize: 13, color: '#6B7280' }}>出价人数</div>
                    <div style={{ fontSize: 26, fontWeight: 700, marginTop: 2 }}>{detail?.bidder_count ?? '-'}</div>
                  </div>
                  <div style={{ flex: 1 }}>
                    <div style={{ fontSize: 13, color: '#6B7280' }}>出价总次数</div>
                    <div style={{ fontSize: 26, fontWeight: 700, marginTop: 2 }}>{detail?.bid_count ?? '-'}</div>
                  </div>
                </div>
              </>
            )}
          </div>

          {detail && (
            <BidDetail
              detail={detail}
              title={item.is_trial ? '试拍出价记录（按时间倒序）' : '出价记录（按时间倒序）'}
              showSummary={false}
            />
          )}
        </>
      )}
    </div>
  )
}

// 管理员实时出价 / 结标后出价明细
function BidDetail({ detail, title, showSummary = true }) {
  const bids = detail.bids || []
  const highest = detail.highest_bid

  return (
    <div className="card">
      <h3 style={{ marginBottom: 12 }}>{title}</h3>

      {showSummary && (
        <div style={{ display: 'flex', textAlign: 'center', marginBottom: 12 }}>
          <div style={{ flex: 1 }}>
            <div style={{ fontSize: 13, color: '#6B7280' }}>最高价</div>
            <div style={{ fontSize: 20, fontWeight: 700, color: '#C2410C' }}>
              {highest ?? '-'}
            </div>
          </div>
          <div style={{ flex: 1 }}>
            <div style={{ fontSize: 13, color: '#6B7280' }}>出价人数</div>
            <div style={{ fontSize: 20, fontWeight: 700 }}>{detail.bidder_count ?? '-'}</div>
          </div>
          <div style={{ flex: 1 }}>
            <div style={{ fontSize: 13, color: '#6B7280' }}>出价总次数</div>
            <div style={{ fontSize: 20, fontWeight: 700 }}>{detail.bid_count ?? '-'}</div>
          </div>
        </div>
      )}

      {bids.length === 0 ? (
        <p style={{ textAlign: 'center', color: '#6B7280', padding: 12 }}>暂无出价</p>
      ) : (
        bids.map((b, idx) => {
          const isHighest = highest !== null && b.bid_points === highest
          return (
            <div className="list-item" key={`${b.employee_no}-${b.created_at}-${idx}`}>
              <div style={{ flex: 1 }}>
                <div style={{ fontWeight: 500, fontSize: 14 }}>
                  {b.name}
                  <span style={{ fontSize: 11, marginLeft: 6, color: '#6B7280' }}>{b.employee_no}</span>
                  {isHighest && <span style={{ marginLeft: 6, fontSize: 13 }}>🏆</span>}
                </div>
                <div style={{ fontSize: 11, color: '#6B7280', marginTop: 2 }}>
                  {fmtTime(b.created_at)}
                </div>
              </div>
              <div style={{ fontSize: 16, fontWeight: 700, color: isHighest ? '#FF6B35' : '#333' }}>
                {b.bid_points} 分
              </div>
            </div>
          )
        })
      )}
    </div>
  )
}
