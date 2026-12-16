import { lazy, Suspense } from 'react'
import { Routes, Route, Navigate } from 'react-router-dom'
import { useAuth } from './context/AuthContext'
import Login from './pages/Login'
import Home from './pages/Home'

// 首屏只加载登录页与首页，其余页面按路由分包
const MyPoints = lazy(() => import('./pages/MyPoints'))
const MyQR = lazy(() => import('./pages/MyQR'))
const Danmaku = lazy(() => import('./pages/Danmaku'))
const Game = lazy(() => import('./pages/Game'))
const GameMaster = lazy(() => import('./pages/GameMaster'))
const Auction = lazy(() => import('./pages/Auction'))
const Bid = lazy(() => import('./pages/Bid'))
const MyBids = lazy(() => import('./pages/MyBids'))
const Winners = lazy(() => import('./pages/Winners'))
const Announcement = lazy(() => import('./pages/Announcement'))
const Admin = lazy(() => import('./pages/Admin'))
const MoneyGame = lazy(() => import('./pages/MoneyGame'))
const StageDemo = lazy(() => import('./pages/StageDemo'))
const Stage = lazy(() => import('./pages/Stage'))
const Display = lazy(() => import('./pages/Display'))

// 路由守卫：未登录跳转到登录页
function ProtectedRoute({ children }) {
  const { employee, loading } = useAuth()
  if (loading) return <div className="loading">加载中...</div>
  if (!employee) return <Navigate to="/login" />
  return children
}

// 管理员路由守卫
function AdminRoute({ children }) {
  const { employee, loading } = useAuth()
  if (loading) return <div className="loading">加载中...</div>
  if (!employee) return <Navigate to="/login" />
  if (employee.role !== 'admin') return <Navigate to="/" />
  return children
}

// 关主路由守卫：仅关主与管理员可加分
function GameMasterRoute({ children }) {
  const { employee, loading } = useAuth()
  if (loading) return <div className="loading">加载中...</div>
  if (!employee) return <Navigate to="/login" />
  if (employee.role !== 'gamemaster' && employee.role !== 'admin') return <Navigate to="/" />
  return children
}

// 展示大屏：展示账号或管理员可进入
function DisplayRoute({ children }) {
  const { employee, loading } = useAuth()
  if (loading) return <div className="loading">加载中...</div>
  if (!employee) return <Navigate to="/login" />
  if (employee.role !== 'display' && employee.role !== 'admin') return <Navigate to="/" />
  return children
}

export default function App() {
  return (
    <Suspense fallback={<div className="loading">加载中...</div>}>
      <Routes>
        <Route path="/login" element={<Login />} />
        <Route path="/" element={<ProtectedRoute><Home /></ProtectedRoute>} />
        <Route path="/points" element={<ProtectedRoute><MyPoints /></ProtectedRoute>} />
        <Route path="/my-qr" element={<ProtectedRoute><MyQR /></ProtectedRoute>} />
        <Route path="/danmaku" element={<ProtectedRoute><Danmaku /></ProtectedRoute>} />
        <Route path="/game" element={<ProtectedRoute><Game /></ProtectedRoute>} />
        <Route path="/game-master" element={<GameMasterRoute><GameMaster /></GameMasterRoute>} />
        <Route path="/auction" element={<ProtectedRoute><Auction /></ProtectedRoute>} />
        <Route path="/bid/:itemId" element={<ProtectedRoute><Bid /></ProtectedRoute>} />
        <Route path="/bid" element={<ProtectedRoute><Bid /></ProtectedRoute>} />
        <Route path="/my-bids" element={<ProtectedRoute><MyBids /></ProtectedRoute>} />
        <Route path="/winners" element={<ProtectedRoute><Winners /></ProtectedRoute>} />
        <Route path="/announcement" element={<ProtectedRoute><Announcement /></ProtectedRoute>} />
        <Route path="/admin" element={<AdminRoute><Admin /></AdminRoute>} />
        <Route path="/money-game" element={<ProtectedRoute><MoneyGame live /></ProtectedRoute>} />
        <Route path="/stage" element={<Stage />} />
        <Route path="/display" element={<DisplayRoute><Display /></DisplayRoute>} />
        <Route path="/money-demo" element={<MoneyGame />} />
        <Route path="/stage-demo" element={<StageDemo />} />
        <Route path="*" element={<Navigate to="/" />} />
      </Routes>
    </Suspense>
  )
}
