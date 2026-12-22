import fs from 'node:fs'
import path from 'node:path'

// 静态托管会把未命中路径回退成缓存的旧 index.html，
// 因此为每个前端路由生成真实的 index.html 入口。
const routes = [
  'login', 'points', 'my-qr', 'game', 'game-master', 'auction', 'bid',
  'my-bids', 'winners', 'announcement', 'admin', 'money-game', 'stage',
  'display', 'money-demo', 'stage-demo', 'danmaku', 'speed'
]

for (const out of ['dist', 'docs']) {
  const root = path.resolve(out)
  const index = path.join(root, 'index.html')
  if (!fs.existsSync(index)) continue
  for (const route of routes) {
    const dir = path.join(root, route)
    fs.mkdirSync(dir, { recursive: true })
    fs.copyFileSync(index, path.join(dir, 'index.html'))
  }
  // 复制一份 404.html，供静态托管配置错误文档时使用
  fs.copyFileSync(index, path.join(root, '404.html'))
  console.log(`已为 ${out} 生成 ${routes.length} 个路由入口和 404.html`)
}
