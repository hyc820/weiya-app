import fs from 'node:fs'
import path from 'node:path'

// CloudBase 会把 SPA 的未命中路径缓存成旧版 index.html，
// 因此为每个前端路由生成真实的 index.html，避免刷新后加载旧页面。
const routes = [
  'login', 'points', 'my-qr', 'game', 'game-master', 'auction', 'bid',
  'my-bids', 'winners', 'announcement', 'admin', 'money-game', 'stage',
  'display', 'money-demo', 'stage-demo'
]

const dist = path.resolve('dist')
const index = path.join(dist, 'index.html')
if (!fs.existsSync(index)) {
  console.log('未找到 dist/index.html，跳过路由入口生成')
  process.exit(0)
}
for (const route of routes) {
  const dir = path.join(dist, route)
  fs.mkdirSync(dir, { recursive: true })
  fs.copyFileSync(index, path.join(dir, 'index.html'))
}
console.log(`已生成 ${routes.length} 个路由入口`)
