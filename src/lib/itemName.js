// 盲盒/暗标编号优先取「序号」，旧数据无序号时回退到 blind_no
const blindLabel = (item) => item.seq ?? item.blind_no

// 管理员视角：盲盒显示「盲盒N（真实名称）」
export function adminItemLabel(item) {
  if (!item) return ''
  return item.is_blind ? `盲盒${blindLabel(item)}（${item.item_name}）` : item.item_name
}

// 已结标视角：盲盒显示「盲盒N-真实名称」
export function settledItemLabel(item) {
  if (!item) return ''
  return item.is_blind ? `盲盒${blindLabel(item)}-${item.item_name}` : item.item_name
}
