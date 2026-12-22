import { supabase, db } from './supabase'

// 拍品列表 / 我的出价：模块级缓存 + 并发去重
// 目的：从首页点进「竞标中心」「我的出价」时直接命中缓存，省掉一次网络往返
const TTL = 30000

let itemsCache = null
let itemsAt = 0
let itemsInflight = null

let bidsCache = null
let bidsAt = 0
let bidsKey = ''
let bidsInflight = null

export async function getPublicItemsCached({ force = false } = {}) {
  const fresh = itemsCache && Date.now() - itemsAt < TTL
  if (!force && fresh) return itemsCache
  if (itemsInflight) return itemsInflight
  itemsInflight = supabase
    .from('auction_items_public')
    .select('*')
    .order('created_at', { ascending: false })
    .then(({ data }) => {
      itemsCache = data || []
      itemsAt = Date.now()
      itemsInflight = null
      return itemsCache
    })
    .catch((e) => {
      itemsInflight = null
      throw e
    })
  return itemsInflight
}

export async function getMyBidsCached(employeeId, { force = false } = {}) {
  if (!employeeId) return []
  const fresh = bidsCache && bidsKey === employeeId && Date.now() - bidsAt < TTL
  if (!force && fresh) return bidsCache
  if (bidsInflight) return bidsInflight
  bidsInflight = db
    .getMyBids()
    .then((data) => {
      bidsCache = data || []
      bidsAt = Date.now()
      bidsKey = employeeId
      bidsInflight = null
      return bidsCache
    })
    .catch((e) => {
      bidsInflight = null
      throw e
    })
  return bidsInflight
}

// 首页预热：用户还在首页时先把拍品与我的出价拉好
export function prefetchHomeData(employeeId) {
  getPublicItemsCached().catch(() => {})
  if (employeeId) getMyBidsCached(employeeId).catch(() => {})
}
