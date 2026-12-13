# 尾牙积分竞技暨竞标平台

> 基于 React + Supabase 构建的尾牙活动互动平台，支持 100+ 人同时在线使用。

## 功能特性

- 🔐 **工号扫码登录**：预导入员工名单，扫工号 QR 码直接登录
- 💰 **积分系统**：签到得 200 分，游戏加分，竞标扣分
- 🎮 **闯关加分**：投壶、瓶安无事、人体计时器、海盗桶、幸运大转盘、双人传乒乓球；每项最多 2 次，6 项全部完成后额外 +10 分通关奖励
- ↩️ **撤销游戏加分**：关主可撤销本人 10 分钟内的加分；若已发全通关奖励，会同步回退 10 分并允许重新获得
- 💴 **积分预算**：管理员设置积分发放上限，实时查看已发放与剩余可发
- 🧹 **活动数据重置**：彩排后一键清空积分、签到、游戏、拍品与出价，保留员工名单、公告和预算上限
- 🎁 **密封竞标**：出价冻结积分，防超额出价；出价台阶由管理员后台设置（默认 10 分一档，可改 0 恢复自由加价）
- 🖼️ **拍品图片**：新增商品时可上传图片，已有拍品可补图/换图；手机端与大屏同步展示，盲盒结标前隐藏
- 🧪 **试拍**：按商品勾选试拍，结标后冻结积分原路退回，不扣分
- 🖥️ **展示账号**：DISPLAY01 登录后进入现场大屏，只读展示游戏、拍卖与照片墙
- 💴 **数钱大作战**：全员手机同局，管理员发起与结算，实时大屏 + 名次积分奖励
- 📸 **大屏照片墙**：`/display` 第 4 个画面，现场选本地照片文件夹，三层圆柱环绕播放；照片不上传服务器
- 💬 **现场弹幕**：员工手机端 `/danmaku` 实名发送，大屏所有画面叠加展示；支持关闭/顶部/底部/全屏，官方高亮、密度速度可调，3 秒限频、单条 50 字、服务端敏感词过滤
- ⚡ **高并发设计**：所有积分操作数据库事务，100 人同时操作不崩溃
- 👑 **多角色**：员工/关主/管理员/展示账号权限分离

## 技术栈

- 前端：React 18 + React Router + Vite
- 后端：Supabase（PostgreSQL + RPC 函数）
- 部署：腾讯云 CloudBase 静态托管（主站，国内直连，实测首页首字节 0.2~0.4 秒）
- 备用站：GitHub Pages（仓库 `main` 分支的 `docs/` 目录，国内访问不稳定，实测偶发超时或主包下载不完整）

## 快速开始

### 1. 注册账号（免费）

1. GitHub 账号：https://github.com/signup
2. Supabase 账号：https://supabase.com（用 GitHub 登录）

### 2. 创建 Supabase 项目

1. 登录 Supabase → New Project
2. 项目名：`尾牙平台`
3. 数据库密码：自己设一个（记下来）
4. 区域：选离你近的（如 Southeast Asia）
5. 创建后等待 2 分钟

### 3. 执行数据库脚本

1. 进入项目 → 左侧菜单 **SQL Editor**
2. 点击 **New query**
3. 打开本项目的 `supabase/schema.sql` 文件，**全部复制粘贴**到 SQL Editor
4. 点击 **Run** 执行
5. 看到「Success. No rows returned」就是成功了
6. 若使用已有数据库，再按文件名顺序执行 `supabase/migration_*.sql` 补齐增量功能

### 4. 获取 API 密钥

1. 左侧菜单 **Project Settings** → **API**
2. 复制 **Project URL**（形如 `https://xxxx.supabase.co`）
3. 复制 **anon public** key

### 5. 本地运行

```bash
# 1. 安装 Node.js（如果没有）
# 下载地址：https://nodejs.org/（选 LTS 版本）

# 2. 进入项目目录
cd 尾牙Web应用

# 3. 复制环境变量文件并填入你的密钥
cp .env.example .env
# 编辑 .env 文件，填入 VITE_SUPABASE_URL 和 VITE_SUPABASE_ANON_KEY

# 4. 安装依赖
npm install

# 5. 启动开发服务器
npm run dev
```

浏览器打开 http://localhost:5173 即可看到界面。

### 6. 测试账号

数据库脚本里已插入测试数据，用工号登录：

| 工号 | 姓名 | 角色 |
|------|------|------|
| EMP001 | 黄有超 | 管理员 |
| EMP002 | 张三 | 关主 |
| EMP003 | 李四 | 关主 |
| EMP004 | 王五 | 员工 |
| EMP005 | 赵六 | 员工 |

## 部署到 GitHub Pages（备用入口）

> 备用入口。主入口为腾讯云 CloudBase（见下一节）。

备用站地址：https://hyc820.github.io/weiya-app/

### 一次性配置

1. 仓库 **Settings → Pages**
2. Source 选择 **Deploy from a branch**
3. 分支选 `main`，目录选 `/docs`，保存
4. 等待 1-2 分钟，访问上面的地址即可

### 每次更新发布

```bash
cd weiya-app
GITHUB_PAGES=1 npx vite build --outDir docs --emptyOutDir
cp docs/index.html docs/404.html && touch docs/.nojekyll
git add docs && git commit -m "build: 发布新版本" && git push
```

说明：

- `GITHUB_PAGES=1` 会把资源路径设为 `/weiya-app/`，普通 `npm run build` 输出到 `dist/` 用于其他平台
- `docs/404.html` 用于刷新/直达子路由（如 `/display`）时不出现 404
- `.nojekyll` 防止 GitHub Pages 忽略下划线开头的文件
- 推送后 1-2 分钟自动生效，无需额外操作

### 主站：腾讯云 CloudBase 静态托管（国内直连）

主入口（国内直连），数据连接同一个 Supabase，积分与出价实时同步。仅在 CloudBase 打不开时才切换到 GitHub Pages 备用入口。

1. 本地构建：`npm run build`，产物在 `dist/`
2. 上传方式（任选其一）
   - **CLI（推荐，已授权可用）**：`npx -y -p @cloudbase/cli tcb hosting deploy dist -e weiya-d6gqbdwrh865ec4b4`，只上传文件、无构建步骤，覆盖根目录
   - 控制台「文件管理」：把 `dist` 里的 `index.html` 和 `assets/` 上传到根目录 `/`（同名覆盖；传 zip 不会被解压）
   - 控制台「本地项目部署」：上传 `dist` 的 zip，**安装命令、构建命令都留空**，目标目录填 `./`；项目名称需全小写且不能重名（如 `weiya-app-v1207`），传完确认应用路径为 `/`
3. Supabase 变量在本地构建时已注入，云端无需再配置环境变量
4. 部署完成后访问 `https://weiya-d6gqbdwrh865ec4b4-1553630639.tcloudbaseapp.com/`
5. CLI 凭证存在本机 `~/.config/.cloudbase`；若失效，运行 `npx -y -p @cloudbase/cli tcb login` 扫码重新授权

实测（2026-12-07）：根路径与 `/login`、`/display`、`/admin` 等子路由均正常返回，`DISPLAY01` 登录后大屏实时数据正常，说明子路由回退与数据库连接均已生效。若子路由返回 404，先检查是否误填了构建命令导致产物未完整上传到根目录。

实测（2026-12-09）：CloudBase 与 GitHub Pages 均已更新到照片墙记忆版本（CloudBase `index-BJI1Onv8.js` / GitHub `index-Cg3yjHwC.js`），`DISPLAY01` 登录后两个入口的 `/display` 底部都能看到「照片墙」按钮。

实测（2026-12-09）：两站同步更新到弹幕增强版（CloudBase `index-CuWLYFxz.js` / GitHub `index-BLB1V0QC.js`），`/danmaku`、`/display`、`/admin` 子路由均正常返回 200。

注意：切换域名后员工需要重新输入一次工号（无密码）；建议海报和大屏待机页同时展示主备两个入口二维码。

## 现场使用

### 主备入口与切换

| 入口 | 地址 | 用途 |
| --- | --- | --- |
| 主入口 | https://weiya-d6gqbdwrh865ec4b4-1553630639.tcloudbaseapp.com/ | 日常使用（腾讯云 CloudBase，国内直连） |
| 备用入口 | https://hyc820.github.io/weiya-app/ | 主入口打不开时切换（GitHub Pages） |

- 仓库根目录已提供 `尾牙平台-主备双二维码.png`，可直接打印或投到大屏
- 两个入口连接同一个 Supabase，积分、出价、得标、游戏数据完全同步；员工混用两个入口不会产生重复数据
- 切换后员工需在新域名重新输入一次工号（无密码）；登录状态按域名隔离
- 建议管理员固定在一个入口操作后台，大屏固定一个入口展示
- 主站（CloudBase）需重新构建 `dist/` 后手动上传；备用站（GitHub Pages）随 `main` 分支的 `docs/` 推送更新

### 现场播报话术（可直接念）

> 请大家扫描屏幕上的二维码进入「2027 尾牙积分竞技平台」，输入工号后自动获得 200 积分。
> 如果扫码后一直打不开或白屏，请扫右侧的备用二维码，第二个入口数据完全同步，切换后重新输入一次工号即可。
> 玩游戏找关主扫工号加分，积分用来竞标奖品，祝大家好运。

### 生成员工个人工号 QR 码

每个员工的 QR 码内容就是他们的工号（如 `EMP001`）。
- 批量生成：用 Excel CONCATENATE 函数生成工号列表，再用 QR 批量生成工具
- 打印在员工名牌/工牌上

### 现场流程

```
员工手机扫活动大 QR → 打开网页 → 扫自己的工号 QR → 登录成功
    ↓
玩游戏 → 找关主扫工号 QR 加分
    ↓
用积分竞标奖品
    ↓
管理员后台结标 → 公布得标结果
```

## 导入真实员工名单

1. 准备 Excel，列名：`employee_no, name, department, role`
2. role 填：`admin` / `gamemaster` / `employee`
3. 另存为 CSV 文件
4. Supabase 控制台 → **Table Editor** → `employees` 表
5. 点击 **Insert** → **Import data from CSV**
6. 上传 CSV

## 高并发保障说明

| 机制 | 说明 |
|------|------|
| 数据库事务 | 所有积分操作（加分/出价/结标）都在 PostgreSQL 函数内用事务执行，原子性保证 |
| 行锁 `FOR UPDATE` | 出价时锁定员工行，防止并发出价导致积分超扣 |
| UNIQUE 约束 | `(employee_id, game_name)` 防止重复加分；`(item_id, employee_id)` 防止重复出价 |
| 积分冻结 | 出价时冻结对应积分，可用积分 = 总积分 - 冻结积分，防止同一积分多次出价 |
| 自动结标 | 结标函数内一次完成：选最高价、扣分、释放冻结、写记录 |

## 项目结构

```
尾牙Web应用/
├── src/
│   ├── lib/supabase.js        # Supabase 客户端 + 数据库函数封装
│   ├── context/AuthContext.jsx # 登录认证上下文
│   ├── components/
│   │   └── PhotoWall.jsx      # 大屏照片墙（本地原图直读、懒加载）
│   ├── pages/                 # 页面
│   │   ├── Login.jsx          # 登录
│   │   ├── Home.jsx           # 首页
│   │   ├── MyPoints.jsx       # 我的积分
│   │   ├── MyQR.jsx           # 我的工号二维码
│   │   ├── Game.jsx           # 闯关游戏
│   │   ├── GameMaster.jsx     # 关主加分
│   │   ├── MoneyGame.jsx      # 数钱大作战（手机端）
│   │   ├── Stage.jsx          # 数钱大作战大屏
│   │   ├── Display.jsx        # 现场展示大屏（/display）
│   │   ├── Auction.jsx        # 竞标中心
│   │   ├── Bid.jsx            # 出价页
│   │   ├── MyBids.jsx         # 我的出价
│   │   ├── Winners.jsx        # 得标结果
│   │   ├── Announcement.jsx   # 活动公告
│   │   ├── Danmaku.jsx        # 员工端弹幕墙（/danmaku）
│   │   └── Admin.jsx          # 管理员后台
│   ├── App.jsx                # 路由配置
│   ├── main.jsx               # 入口
│   └── index.css              # 样式
├── docs/                      # GitHub Pages 构建产物（main 分支 /docs 发布）
├── supabase/
│   ├── schema.sql             # 数据库建表脚本（含事务函数）
│   └── migration_*.sql        # 按日期命名的增量迁移脚本
├── package.json
├── vite.config.js
└── .env.example
```

## 常见问题

**Q: 扫码登录怎么实现？**
A: 当前版本是手动输入工号。如需扫码，可在 `Login.jsx` 中接入 `html5-qrcode` 库，扫到工号后调用 `login(工号)` 即可。

**Q: 100 人同时用会卡吗？**
A: 不会。所有积分操作用数据库事务保证原子性，Supabase 是托管的 PostgreSQL，支持上千并发。

**Q: 竞标结标是自动的吗？**
A: 支持。商品管理里可设置 30 秒 / 1 分钟 / 2 分钟或自定义分钟的倒计时，到点自动结标；大屏和后台也会轮询兜底。也可以手动点「立即结标」。

**Q: 怎么加商品？**
A: 管理员登录 → 后台 → 商品管理 → 新增商品，可同时上传拍品图片。已有拍品也可在列表里「上传/更换图片」。

## 数钱大作战（正式版）

- 员工端：首页 →「💴 数钱大作战」，或直接访问 `/weiya-app/money-game`（登录后可见）
- 大屏：`/weiya-app/stage`（公开，无需登录；建议全屏并保持 1.5 秒轮询）
- 管理员：后台 →「💴 热场游戏」→ 新建一局（20/30/60 秒、奖励区间）→ 开始游戏 → 时间到后「结算发奖」
- 计分：同局每人只能提交一次，按「金额 → 最高连击 → 提交时间」排名，结算时按名次区间写积分流水
- 数据库脚本：`supabase/migration_20261128_money_game.sql`
- 原型页仍保留：`/weiya-app/money-demo`（单机试玩）、`/weiya-app/stage-demo`（模拟大屏），不计积分

## 2026-12-05 功能升级

数据库脚本：`supabase/migration_20261205_features.sql`、`supabase/migration_20261205_display_mode.sql`、`supabase/migration_20261205_current_display_item.sql`、`supabase/migration_20261205_auto_settle.sql`（在 Supabase SQL Editor 各执行一次）。

- **一键倒计时自动截标**：商品管理里可用「30 秒 / 1 分钟 / 2 分钟」快捷时长，也可自定义分钟数（如 1.5 分钟）；到点自动结标，也可取消。大屏和后台都会轮询兜底结算。
- **多拍品当前展示**：允许多件拍品同时进行中；管理员在商品管理点「🖥️ 设为大屏当前」，大屏拍卖只显示这一件。结标后大屏停留在得标结果，设置下一件当前拍品后才切换。
- **展示大屏单画面**：`/display` 默认显示待机欢迎页，同一时刻只显示「待机 / 游戏 / 拍卖」中的一个。大屏底部控制条、快捷键 `0/1/2`，以及管理员后台「🖥️ 大屏遥控」都可以切换；所有大屏同步。拍卖结标后全屏揭晓得标者并停留，试拍显示积分已退回；游戏结算后保持最终榜单。
- **闯关游戏 2 次**：套圈圈、飞镖、九宫格投球、神射手、趣味闯关，每人每项最多 2 次；员工端和关主端显示 0/2、1/2、2/2，满 2 次置灰。
- **试拍**：管理员新增商品时选择「🧪 试拍」。出价照常冻结积分，管理员结标后冻结积分原路退回，不扣分、不产生得标者。
- **积分预算**：管理员后台 →「💰 积分预算」，设置发放上限，实时查看已发放累计、剩余可发、员工持有、拍卖冻结与拍卖消耗。
- **展示账号**：工号 `DISPLAY01`（现场大屏），登录后自动进入 `/display`，只读展示数钱游戏与当前拍品；实时显示最高价、出价人数、出价总次数。该账号不计积分、不参与排名、不能出价。
- **等待人数**：数钱大作战等待阶段，员工端 5 秒心跳；管理员后台和 `/stage` 大屏显示「已进入等待 N 人」。
- **列表排序**：竞拍中心、管理员商品列表按最新在前；出价记录与得标结果保持倒序。
- **排行榜**：员工端首页不再显示即时排名，`/ranking` 页面与入口已移除；管理员后台仍可按积分查看员工。

## 2026-12-06 功能升级

数据库脚本（在 Supabase SQL Editor 各执行一次）：

- `supabase/migration_20261206_game_bonus.sql`：闯关 6 项、每项 2 次、全通关 +10
- `supabase/migration_20261206_game_bonus_revoke.sql`：撤销记录时回退通关奖励
- `supabase/migration_20261206_reset_activity.sql`：活动数据重置
- `supabase/migration_20261206_auction_tie.sql`：拍卖结算同价并列人数
- `supabase/migration_20261206_auction_image_upload.sql`：拍品图片存储桶与相关函数

- **闯关游戏改版**：投壶、瓶安无事、人体计时器、海盗桶、幸运大转盘、双人传乒乓球共 6 项，每项最多 2 次，单次积分档位 10/20/25；6 项全部完成后额外 +10 分通关奖励（仅一次）。
- **撤销回退通关奖励**：撤销游戏记录时，若已发通关奖励且撤销后不再满足全完成，自动回退 10 分并允许重新获得。
- **关主端操作顺序**：加分选项移到加分记录上方，加分记录按时间最新在前。
- **活动数据重置**：管理员输入「重置活动」后清空积分、签到、游戏、拍品与出价，保留员工名单、公告和预算上限。
- **数钱大作战文案**：明确数钱金额仅用于排名、不兑换积分；结算后主位显示「本局获得积分 +X 积分」；等待文案改为「等待开始」；大屏移除累计金额，放大参与人数/最高连击并显示场次名。
- **拍卖结算大屏**：高亮卡标签改为「得标价」；同价时显示「同价 X 分 · N 人并列 · 先出价者得标」（结标规则为 `bid_points DESC, created_at ASC`）；统计卡拉开间距并按位数缩放字号，三位数不溢出。
- **拍品图片**：新增商品时可上传图片（JPG/PNG/WebP/GIF，≤5MB，带预览和移除）；商品管理列表里每件拍品可「上传/更换图片」；手机端竞拍中心与大屏展示图片，未上传时显示礼盒占位图；盲盒结标前仍隐藏图片与描述。
- **存储桶**：`auction-images`（公开读，匿名可上传，仅限图片、5MB 上限）。

## 2026-12-07 功能升级（正式测试前收尾）

数据库脚本（在 Supabase SQL Editor 各执行一次，均已执行）：

- `supabase/migration_20261207_checkin_200.sql`：报到积分 100 → 200
- `supabase/migration_20261207_reset_activity_fix.sql`：修复活动数据重置失败（safeupdate 要求 DELETE/UPDATE 带 WHERE），并补回 `game_bonus_awarded` 标记
- `supabase/migration_20261207_money_zero_taps.sql`：数钱大作战 0 次点击不参与排名、不发奖
- `supabase/migration_20261207_bid_step.sql`：拍卖出价台阶（管理员后台可配置）
- `supabase/migration_20261208_checkin_label.sql`：签到流水文案「报到」改为「签到奖励」

- **签到奖励 200**：首次登录自动 +200 并写流水（明细显示「签到奖励」）；展示账号 `DISPLAY01` 仍不领分；已签到的人不会补分
- **出价台阶**：后台「🎁 商品管理」顶部设置，默认 **10 分**；填 `0` 恢复自由加价（+1 起）。首次出价不低于起标且为台阶整数倍；上调须高于自己上次出价；不强制超过别人的最高价（保持半盲拍），同价仍先出价者得标
- **数钱 0 点击**：提交 0 次点击直接被拒（提示「本局未点击钞票，不计入排名」）；榜单、参与人数、统计与结算统一只算 `taps > 0`
- **活动重置修复**：可正常执行，清空积分/流水/闯关/热场/拍品与出价，保留员工名单、公告、预算上限与出价台阶
- **行动清单**：彩排覆盖 6 个账号的角色与全部功能；已修复问题并回归验证（见下）

## 2026-12-08 功能升级：大屏照片墙

- 数据库：`supabase/migration_20261208_photo_wall_mode.sql`（已在 Supabase SQL Editor 执行），`get_display_mode` / `set_display_mode` 白名单加入 `photos`
- 大屏：`/display` 新增第 4 个画面「照片墙」，底部控制条、快捷键 `3`、管理员「🖥️ 大屏遥控」均可切换
- 照片来源：只在大屏那台电脑本地读取，不上传、不复制、不批量处理；首次点「选择文件夹」
- 文件夹记忆：选中的文件夹保存在本机 IndexedDB，切换到其他画面再回来会自动恢复；刷新浏览器后如权限失效，点一次「继续使用上次文件夹」即可，只有主动换文件夹才需要重新选择
- 性能：逐张按需解码到显示尺寸，LRU 缓存 + 最多 3 张并发解码，支持 1000 张原图；建议使用 Chrome/Edge
- 格式：JPG / PNG / WebP / GIF / BMP；HEIC（iPhone 默认格式）不支持
- 参数：速度、半径、比例、俯仰、每圈、层数、间隙可在照片墙左上角面板调整；设置面板无操作 3 秒后自动隐藏

## 2026-12-09 功能升级：现场弹幕

- 数据库：`supabase/migration_20261209_danmaku.sql`（已在 Supabase SQL Editor 执行）；新增 `danmaku` 表，开启 RLS 且不开放匿名直读直写，全部通过 SECURITY DEFINER 函数访问
- 员工端：首页「💬 现场弹幕」或直接访问 `/danmaku`，实时列表 + 输入框，实名显示「张三：内容」
- 规则：单条最多 **50 字**；同一员工 **3 秒**内限发 1 条；服务端敏感词过滤；不内置表情面板，手机系统输入法的任意 emoji 均可发送
- 敏感词：发送时拦截；保存词库后，命中词库的历史弹幕也会从大屏和员工端隐藏（后台仍保留记录，可手动删除；移除该词后恢复可见）
- 实时过滤：保存词库后，大屏和员工端正在展示的命中弹幕会在约 1.5 秒内自动移除，其余弹幕继续滚动、不打断
- 大屏：`/display` 所有画面（待机/游戏/拍卖/照片墙）都可叠加弹幕，模式为 **关闭 / 顶部 / 底部 / 全屏**
- 切换：大屏底部「弹幕」按钮循环切换；管理员后台「💬 弹幕管理」可切模式、查看最近 200 条、删单条、清空全部、维护敏感词库
- 重置：活动数据重置时会一并清空弹幕，并把弹幕模式恢复为关闭
- 同步：大屏 2 秒轮询增量拉取，不使用 Realtime；模式随大屏 1.5 秒轮询同步
- 大屏观感：同轨防重叠（按轨道占用自动排队）、长弹幕自动缩小字号、密度 / 速度三档可调（后台「弹幕管理」）

## 2026-12-09 修复：实时出价隐藏已撤销记录

- 数据库：`supabase/migration_20261209_bid_detail_exclude_revoked.sql`（需在 Supabase SQL Editor 执行一次）
- 撤销出价后，管理员「实时出价」列表与「出价总次数」不再包含该笔出价，避免展示已失效的报价
- 撤销流水仍保留在 `auction_bid_logs` / `auction_bid_revocations` 中，仅从实时视图隐藏；撤销后重新出价产生的新记录正常显示

## 2026-12-09 优化：员工端快速找到当前拍品

- 列表顶部新增吸顶「正在拍卖」条，直接复用大屏当前拍品（`get_display_auction`），主持人换品后约 5 秒内同步，点「去出价」直达竞标页
- 员工端拍品改为双列缩略图网格：当前拍品优先，其次进行中，已结标默认折叠置底
- 后台「商品管理 → 查看出价详情」返回时回到商品管理页签，不再跳回员工端拍卖列表
- 不再默认上屏：新建拍品不会自动成为当前拍品，大屏与员工端只显示管理员显式「设为大屏当前」的拍品；没有当前拍品时大屏显示「等待上架拍品」，员工端不显示「正在拍卖」条
- 数据库：`supabase/migration_20261209_no_default_display_item.sql`（需在 Supabase SQL Editor 执行一次，会清理历史停留结果）

## 2026-12-13 修复：列表排版与管理员拍卖页统一

- 「现场闯关游戏」每关改为两段式布局：上排「游戏名 + 参与次数徽章」，下排「积分奖励」独占整行
- 徽章加 `nowrap` 且不参与压缩，不再出现「优秀」「1/2 还可参加 1 次」被折成两行的情况（390px 视口实测无换行）
- 管理员账号进入「积分拍卖会」改为与员工完全一致的双列缩略图网格（图片 / 名称 / 起标分 / 出价→），不再显示单列大卡片；盲盒仍显示「盲盒N（真实名称）」

## 2026-12-10 优化：拍卖设置与后台体验

- 商品管理「拍卖设置」卡片整合出价台阶与大屏上架物品：出价台阶输入框改为「数字 + 分」组合，保存按钮紧凑、文字不换行
- 大屏上架物品改为下拉选择，可上架任意进行中拍品，或选「无（等待上架）」让大屏回到等待状态；与商品卡片上的「设为大屏当前」等效
- 管理员商品列表改为双列卡片，与员工端网格一致
- 大屏空状态文案简化为「等待上架拍品」
- 数据库：`supabase/migration_20261210_clear_display_item.sql`（需在 Supabase SQL Editor 执行一次，提供 `clear_display_item` 函数）

## 2026-12-09 弹幕补充：官方弹幕与结算降密

- 官方弹幕：管理员可发送金色高亮弹幕（📢），不受 3 秒限频和敏感词限制（发送和展示均不经过滤），大屏和员工端弹幕墙都会高亮显示，适合「拍卖 1 分钟后开始」等现场通知
- 结算降密：拍卖结标、游戏结算画面自动降低弹幕密度，避免遮挡得标者和排名
- 后台标记：弹幕列表标出「官方」和「命中敏感词」，方便管理员核对和清理

## 当前状态（2026-12-10）

- 线上地址（主入口）：https://weiya-d6gqbdwrh865ec4b4-1553630639.tcloudbaseapp.com/
- 部署方式：腾讯云 CloudBase 静态托管；已接入 CLI，`tcb hosting deploy dist -e weiya-d6gqbdwrh865ec4b4` 一条命令覆盖根目录（也可在控制台手动上传）
- 备用入口：https://hyc820.github.io/weiya-app/ （GitHub Pages，仓库 `main` 分支 `/docs`，连接同一个 Supabase）
- 实测（2026-12-07，上海网络，各 6 次）：CloudBase 首页首字节 200~429 ms、主包 557 KB 稳定 203~357 ms；GitHub Pages 首字节 399 ms~9.7 s、主包 6 次中 1 次失败且多次下载不完整，故主备互换
- 两个入口构建产物同源同版本（CloudBase `index-Ddwr3Aia.js` / GitHub `index-DjZsCej-.js`），切换仅需重新输入工号
- 已弃用：Cloudflare Workers（国内网络无法访问）、Netlify（账号被封）
- 主备双二维码：`尾牙平台-主备双二维码.png`（仓库根目录，CloudBase 为左主入口）
- 当前规则：签到奖励 +200；出价台阶 10（后台可改 0 或 50）；预算上限 50,000
- 大屏：`DISPLAY01` 登录后进入 `/display`，快捷键 `0/1/2/3` 切换待机/游戏/拍卖/照片墙；弹幕快捷键 `4` 循环切换、`5` 关闭、`6` 顶部、`7` 底部、`8` 全屏（底部「弹幕」按钮同样可循环切换）
- 管理员：`EMP001`；数据库当前保留测试拍品与出价用于联调，正式活动前可在「维护工具」重置活动数据（保留账号与公告）
- 正式活动前无需再改表结构；若要调台阶或切换上屏拍品，后台直接操作即可，无需重新发布前端

## 版本与回滚

| 版本 | 说明 |
| --- | --- |
| `v1.0-proto-20261128`（tag） | 未整合热场游戏的原型版，`/money-demo`、`/stage-demo` 可用 |
| `backup/pre-game`（分支） | 无游戏版本（d3d5b76），用于演示前兜底 |
| `backup/before-photo-wall-20261208`（分支） | 照片墙接入前备份，用于回滚照片墙 |
| `v1.1-demo-20261128`（tag） | 数钱大作战正式版（715384b） |
| `v1.2-features-20261205`（tag） | 积分预算、试拍、展示账号、闯关 2 次、等待人数、列表倒序、移除员工排行榜 |
| `v1.3-display-20261205`（tag） | 展示大屏改为单画面（待机/游戏/拍卖），后台遥控 + 结标停留 |
| `v1.4-auction-step-20261207`（tag） | 正式测试前收尾：报到 200、出价台阶、数钱 0 点击、重置修复（`4e9556f`） |
| `v1.5-visual-20261209`（tag） | 视觉改版 v1：设计 token、浅色端对比度修复、大屏暖黑基底提亮分层、登录页全屏背景、后台桌面响应式；改版前备份 `backup/before-visual-refresh-20261209` |
| 当前 main（`8a587d2`，2026-12-09 弹幕版本） | 新增现场弹幕（员工端 `/danmaku`、大屏四种模式、后台弹幕管理）；含 12-08 照片墙及此前全部功能 |

回滚方式（不 force push）：

```bash
# 方式一：保留历史，撤销整合提交
git revert <整合提交的 commit id>
GITHUB_PAGES=1 npx vite build --outDir docs --emptyOutDir
cp docs/index.html docs/404.html && touch docs/.nojekyll
git add docs && git commit -m "build: 回滚到无游戏版本" && git push
npm run build && npx -y -p @cloudbase/cli tcb hosting deploy dist -e weiya-d6gqbdwrh865ec4b4

# 方式二：基于备份分支重新构建
git checkout backup/pre-game
GITHUB_PAGES=1 npx vite build --outDir docs --emptyOutDir
cp docs/index.html docs/404.html && touch docs/.nojekyll
git add docs && git commit -m "build: 无游戏版本" && git push origin HEAD:main
npm run build && npx -y -p @cloudbase/cli tcb hosting deploy dist -e weiya-d6gqbdwrh865ec4b4
```

说明：回滚只影响前端；已发放的游戏积分不会自动回收，如需清理请用后台「活动数据重置」。
