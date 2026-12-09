import { useEffect, useRef, useState } from 'react'

/* 本地照片墙：三层圆柱环绕，原图只在本机读取，不上传服务器 */

function demoSrc(i) {
  const h = (i * 47) % 360
  const svg =
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 300 400">' +
    '<defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1">' +
    '<stop offset="0" stop-color="hsl(' +
    h +
    ',55%,58%)"/>' +
    '<stop offset="1" stop-color="hsl(' +
    ((h + 60) % 360) +
    ',50%,26%)"/></linearGradient></defs>' +
    '<rect width="300" height="400" fill="url(#g)"/>' +
    '<text x="20" y="48" fill="#fff" font-size="34" font-family="sans-serif">' +
    String(i).padStart(2, '0') +
    '</text></svg>'
  return 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg)
}

function isImageName(name) {
  return /\.(jpe?g|png|webp|gif|bmp)$/i.test(name || '')
}

function canvasFrom(src, w) {
  const sw = src.naturalWidth || src.width
  const sh = src.naturalHeight || src.height
  const h = Math.max(1, Math.round((w * sh) / sw))
  const c = document.createElement('canvas')
  c.width = w
  c.height = h
  const g = c.getContext('2d')
  g.imageSmoothingEnabled = true
  g.imageSmoothingQuality = 'high'
  g.drawImage(src, 0, 0, w, h)
  return c
}

function makeFeather(src, featherW) {
  const sw = src.naturalWidth || src.width || 1
  const sh = src.naturalHeight || src.height || 1
  const w = Math.min(featherW, sw)
  const h = Math.max(1, Math.round((w * sh) / sw))
  const c = document.createElement('canvas')
  c.width = w
  c.height = h
  const g = c.getContext('2d')
  g.imageSmoothingEnabled = true
  g.imageSmoothingQuality = 'high'
  g.drawImage(src, 0, 0, w, h)
  g.globalCompositeOperation = 'destination-in'
  const grd = g.createLinearGradient(0, 0, w, 0)
  const FX = [
    [0, 0], [0.04, 0.12], [0.08, 0.4], [0.11, 0.68], [0.14, 0.9], [0.16, 1],
    [0.84, 1], [0.86, 0.9], [0.89, 0.68], [0.92, 0.4], [0.96, 0.12], [1, 0]
  ]
  for (let k = 0; k < FX.length; k++) grd.addColorStop(FX[k][0], 'rgba(0,0,0,' + FX[k][1] + ')')
  g.fillStyle = grd
  g.fillRect(0, 0, w, h)
  const grv = g.createLinearGradient(0, 0, 0, h)
  grv.addColorStop(0, 'rgba(0,0,0,0)')
  grv.addColorStop(0.05, 'rgba(0,0,0,1)')
  grv.addColorStop(0.95, 'rgba(0,0,0,1)')
  grv.addColorStop(1, 'rgba(0,0,0,0)')
  g.fillStyle = grv
  g.fillRect(0, 0, w, h)
  return c
}

async function collectHandles(dir, out, prefix) {
  for await (const [name, handle] of dir.entries()) {
    const path = prefix ? prefix + '/' + name : name
    if (handle.kind === 'file') {
      if (isImageName(name)) out.push({ name: path, getFile: () => handle.getFile() })
    } else if (handle.kind === 'directory') {
      await collectHandles(handle, out, path)
    }
  }
}

// 把选中的文件夹句柄存到 IndexedDB，切换大屏画面后可以自动恢复
const PHOTO_DIR_DB = 'weiya-photowall'
const PHOTO_DIR_STORE = 'handles'

function openPhotoDb() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(PHOTO_DIR_DB, 1)
    req.onupgradeneeded = () => {
      if (!req.result.objectStoreNames.contains(PHOTO_DIR_STORE)) {
        req.result.createObjectStore(PHOTO_DIR_STORE)
      }
    }
    req.onsuccess = () => resolve(req.result)
    req.onerror = () => reject(req.error)
  })
}

async function savePhotoDirHandle(handle) {
  try {
    const db = await openPhotoDb()
    await new Promise((resolve, reject) => {
      const tx = db.transaction(PHOTO_DIR_STORE, 'readwrite')
      tx.objectStore(PHOTO_DIR_STORE).put(handle, 'lastDir')
      tx.oncomplete = resolve
      tx.onerror = () => reject(tx.error)
    })
    db.close()
  } catch {
    // 不支持持久化时忽略，退回手动选择
  }
}

async function loadPhotoDirHandle() {
  try {
    const db = await openPhotoDb()
    const handle = await new Promise((resolve, reject) => {
      const tx = db.transaction(PHOTO_DIR_STORE, 'readonly')
      const req = tx.objectStore(PHOTO_DIR_STORE).get('lastDir')
      req.onsuccess = () => resolve(req.result || null)
      req.onerror = () => reject(req.error)
    })
    db.close()
    return handle
  } catch {
    return null
  }
}

const primaryBtn = {
  background: '#FFD166',
  border: '1px solid #FFD166',
  color: '#241a05',
  borderRadius: 8,
  padding: '7px 12px',
  fontSize: 12,
  fontWeight: 600,
  cursor: 'pointer',
  whiteSpace: 'nowrap'
}

const ghostBtn = {
  background: 'rgba(255,255,255,.08)',
  border: '1px solid rgba(255,255,255,.16)',
  color: '#eef3fb',
  borderRadius: 8,
  padding: '7px 11px',
  fontSize: 12,
  cursor: 'pointer',
  whiteSpace: 'nowrap'
}

function Slider({ label, value, min, max, display, onChange }) {
  return (
    <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 12, color: 'rgba(255,255,255,.65)' }}>
      {label}
      <input
        type="range"
        min={min}
        max={max}
        value={value}
        onChange={(e) => onChange(Number(e.target.value))}
        style={{ width: 84, accentColor: '#FFD166' }}
      />
      <b style={{ color: '#fff', fontWeight: 500, minWidth: 34, fontVariantNumeric: 'tabular-nums' }}>{display ?? value}</b>
    </label>
  )
}

export default function PhotoWall() {
  const wrapRef = useRef(null)
  const canvasRef = useRef(null)
  const fileInputRef = useRef(null)
  const dirInputRef = useRef(null)
  const engineRef = useRef(null)
  const hideTimer = useRef(null)
  const paramsRef = useRef({ speed: 7, radius: 0.51, count: 20, rows: 3, gap: 0.96, tilt: 28, ratio: 1.17, paused: false })

  const [ui, setUi] = useState({ speed: 7, radius: 51, ratio: 117, tilt: 28, count: 20, rows: 3, gap: 96, paused: false })
  const [status, setStatus] = useState('未选择照片 · 原图只在本机读取，不上传服务器')
  const [photoCount, setPhotoCount] = useState(0)
  const [showSettings, setShowSettings] = useState(true)
  const [panelVisible, setPanelVisible] = useState(true)
  const [pendingDir, setPendingDir] = useState(null)

  useEffect(() => {
    const bump = () => {
      setPanelVisible(true)
      clearTimeout(hideTimer.current)
      hideTimer.current = setTimeout(() => setPanelVisible(false), 3000)
    }
    window.addEventListener('mousemove', bump)
    bump()
    return () => {
      window.removeEventListener('mousemove', bump)
      clearTimeout(hideTimer.current)
    }
  }, [])

  useEffect(() => {
    const canvas = canvasRef.current
    const wrap = wrapRef.current
    if (!canvas || !wrap) return
    const ctx = canvas.getContext('2d')
    const params = paramsRef.current

    const bigScreen =
      Math.max(window.screen.width, window.screen.height) >= 2200 || (window.devicePixelRatio || 1) > 1.5
    const IMG_W = bigScreen ? 768 : 560
    const FEATHER_W = Math.round(IMG_W * 0.75)
    const CACHE_MAX = bigScreen ? 84 : 110
    const FEATHER_MAX = bigScreen ? 48 : 64
    const DECODE_CONCURRENCY = 3

    const E = {
      entries: [],
      queue: 0,
      colPh: [],
      colOn: [],
      colFade: [],
      generation: 0,
      bmpCache: new Map(),
      featherCache: new Map(),
      pending: new Set(),
      failed: new Set(),
      decoding: 0,
      spin: 0,
      lastTs: 0,
      raf: 0,
      W: 0,
      H: 0,
      destroyed: false,
      ctx
    }

    const demo = []
    for (let i = 0; i < 36; i++) {
      const im = new Image()
      im.src = demoSrc(i + 1)
      demo.push({ img: im, feather: null })
    }

    function resize() {
      const w = wrap.clientWidth || 1
      const h = wrap.clientHeight || 1
      const dpr = Math.min(2, window.devicePixelRatio || 1)
      canvas.width = Math.round(w * dpr)
      canvas.height = Math.round(h * dpr)
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
      E.W = w
      E.H = h
    }

    async function decodeFile(file) {
      if ('createImageBitmap' in window) {
        let bmp
        try {
          bmp = await createImageBitmap(file, { resizeWidth: IMG_W, resizeQuality: 'medium', imageOrientation: 'from-image' })
        } catch (e) {
          bmp = await createImageBitmap(file)
        }
        if (bmp.width > IMG_W * 1.2) {
          const c = canvasFrom(bmp, IMG_W)
          bmp.close && bmp.close()
          bmp = await createImageBitmap(c)
        }
        return bmp
      }
      const url = URL.createObjectURL(file)
      try {
        const img = new Image()
        img.src = url
        await img.decode()
        return canvasFrom(img, Math.min(IMG_W, img.naturalWidth))
      } finally {
        URL.revokeObjectURL(url)
      }
    }

    function releaseAll() {
      E.bmpCache.forEach((v) => {
        v.close && v.close()
      })
      E.bmpCache.clear()
      E.featherCache.clear()
      E.pending.clear()
      E.failed = new Set()
      E.decoding = 0
    }

    async function runDecode(entry, idx, gen, key) {
      try {
        const file = await entry.getFile()
        const bmp = await decodeFile(file)
        if (gen !== E.generation) {
          bmp.close && bmp.close()
          return
        }
        E.bmpCache.set(idx, bmp)
        while (E.bmpCache.size > CACHE_MAX) {
          const k = E.bmpCache.keys().next().value
          const v = E.bmpCache.get(k)
          E.bmpCache.delete(k)
          v.close && v.close()
        }
      } catch (e) {
        if (gen === E.generation) E.failed.add(idx)
      } finally {
        if (gen === E.generation) {
          E.pending.delete(key)
          E.decoding--
        }
      }
    }

    function getBitmap(idx) {
      if (idx < 0 || idx >= E.entries.length) return null
      const hit = E.bmpCache.get(idx)
      if (hit) {
        E.bmpCache.delete(idx)
        E.bmpCache.set(idx, hit)
        return hit
      }
      if (E.failed.has(idx)) return null
      const gen = E.generation
      const key = gen + ':' + idx
      if (E.pending.has(key) || E.decoding >= DECODE_CONCURRENCY) return null
      E.pending.add(key)
      E.decoding++
      runDecode(E.entries[idx], idx, gen, key)
      return null
    }

    function getFeather(idx) {
      const hit = E.featherCache.get(idx)
      if (hit) {
        E.featherCache.delete(idx)
        E.featherCache.set(idx, hit)
        return hit
      }
      const bmp = getBitmap(idx)
      if (!bmp) return null
      const c = makeFeather(bmp, FEATHER_W)
      E.featherCache.set(idx, c)
      while (E.featherCache.size > FEATHER_MAX) E.featherCache.delete(E.featherCache.keys().next().value)
      return c
    }

    function sourceFor(idx, outer) {
      if (!E.entries.length) {
        const d = demo[idx % demo.length]
        const im = d.img
        if (!im.complete || !im.naturalWidth) return null
        if (outer) {
          if (!d.feather) d.feather = makeFeather(im, FEATHER_W)
          return d.feather
        }
        return im
      }
      return outer ? getFeather(idx) : getBitmap(idx)
    }

    function setEntries(arr) {
      E.generation++
      releaseAll()
      E.entries = arr
      E.queue = 0
      E.colPh = []
      E.colOn = []
      E.colFade = []
      setStatus('已选择 ' + arr.length + ' 张 · 原图直读，正在解码…')
      setPhotoCount(arr.length)
    }

    function draw() {
      const W = E.W
      const H = E.H
      if (!W || !H) return
      const cx = W / 2
      const cy = H / 2
      const bg = ctx.createRadialGradient(cx, cy * 0.98, 0, cx, cy, Math.max(W, H) * 0.66)
      bg.addColorStop(0, '#05070d')
      bg.addColorStop(0.55, '#070c16')
      bg.addColorStop(1, '#02040a')
      ctx.fillStyle = bg
      ctx.fillRect(0, 0, W, H)

      const total = E.entries.length || demo.length
      if (!total) return

      const N = Math.max(6, params.count | 0)
      const rows = Math.max(1, params.rows | 0)
      if (E.colPh.length !== N) {
        E.colPh = new Array(N).fill(-1)
        E.colOn = new Array(N).fill(false)
        E.colFade = new Array(N).fill(0)
      }

      const screenR = Math.min(W * 0.34, H * 0.465) * (params.radius / 0.4)
      const f = screenR * 3
      const cwW = ((2 * Math.PI) / N) * params.gap
      const chW = cwW * params.ratio
      const rowGapW = chW * 1.08
      const p = (params.tilt * Math.PI) / 180
      const cosP = Math.cos(p)
      const sinP = Math.sin(p)
      const yCenter = 0.6366 * sinP
      const cyv = H * 0.44 + (yCenter * f) / 3

      const items = []
      const midRow = (rows - 1) >> 1
      const nowMs = performance.now()
      for (let i = 0; i < N; i++) {
        const ang = (((i / N) * 360 + E.spin) % 360 + 360) % 360
        const th = (ang * Math.PI) / 180
        const nx = Math.sin(th)
        const nz = Math.cos(th)
        if (nz < 0) {
          if (!E.colOn[i]) {
            E.colOn[i] = true
            E.colPh[i] = E.queue++ % total
            E.colFade[i] = nowMs
          }
        } else {
          E.colOn[i] = false
        }
        const srcIdx = nz > 0 ? (i + Math.round(N / 2)) % N : i
        const base = E.colPh[srcIdx] < 0 ? srcIdx % total : E.colPh[srcIdx]
        const outerKill = nz > 0 ? Math.max(0, 1 - nz * 3.2) : 0
        for (let row = 0; row < rows; row++) {
          const idx = (base + row) % total
          const yOff = (row - (rows - 1) / 2) * rowGapW
          const Yw = yOff * cosP - nz * sinP
          const Zw = yOff * sinP + nz * cosP
          const depth = 3 - Zw
          if (depth < 0.4) continue
          const sc = f / depth
          const sx = cx + nx * sc
          const sy = cyv - (Yw + yCenter) * sc
          const bigH = nz > 0 ? 1.72 : 1.1
          const bigW = nz > 0 ? 1.72 : 1.1
          const mx = ((f * nz) / depth) * cwW * bigW
          let my = ((-f * (nx * sinP)) / depth) * cwW * bigW
          let mx2 = mx
          if (nz < 0) {
            mx2 = -mx2
            my = -my
          }
          const vy = ((f * cosP) / depth) * chW * bigH
          if (Math.hypot(mx2, my) < 3) continue
          const ax = Math.abs(nx)
          let alpha = Math.min(1, (1 - ax) / 0.07)
          if (rows >= 3 && row !== midRow && nz > 0) alpha *= outerKill
          alpha *= Math.min(1, (nowMs - (E.colFade[srcIdx] || 0)) / 700)
          if (alpha < 0.02) continue
          const dark = Math.pow(ax, 2.0) * 0.14
          items.push({ idx, sx, sy, mx: mx2, my, vy, d: depth, a: alpha, dk: Math.min(0.6, dark), outer: nz > 0 })
        }
      }
      items.sort((a, b) => b.d - a.d)

      for (let i = 0; i < items.length; i++) {
        const it = items[i]
        const im = sourceFor(it.idx, it.outer)
        if (!im) continue
        ctx.save()
        ctx.globalAlpha = it.a
        ctx.transform(it.mx, it.my, 0, it.vy, it.sx, it.sy)
        if (!it.outer) {
          ctx.fillStyle = '#05080f'
          ctx.fillRect(-0.514, -0.514, 1.028, 1.028)
        }
        ctx.drawImage(im, -0.5, -0.5, 1, 1)
        if (it.dk > 0.01) {
          ctx.fillStyle = 'rgba(0,0,0,' + it.dk.toFixed(3) + ')'
          ctx.fillRect(-0.5, -0.5, 1, 1)
        }
        ctx.restore()
      }

      const vg = ctx.createRadialGradient(cx, cy, Math.min(W, H) * 0.3, cx, cy, Math.max(W, H) * 0.78)
      vg.addColorStop(0, 'rgba(0,0,0,0)')
      vg.addColorStop(1, 'rgba(0,0,0,.26)')
      ctx.fillStyle = vg
      ctx.fillRect(0, 0, W, H)

      if (E.entries.length) {
        const ahead = Math.min(bigScreen ? 16 : 30, total)
        for (let k = 0; k < ahead; k++) getBitmap((E.queue + k) % total)
      }
    }

    function loop(ts) {
      if (E.destroyed) return
      const dt = Math.min((ts - E.lastTs) / 1000, 0.06)
      E.lastTs = ts
      if (!params.paused) E.spin += params.speed * dt
      draw()
      E.raf = requestAnimationFrame(loop)
    }

    E.setEntries = setEntries
    engineRef.current = E

    resize()
    const ro = new ResizeObserver(resize)
    ro.observe(wrap)

    const statusTimer = setInterval(() => {
      if (E.destroyed) return
      setPhotoCount(E.entries.length)
      if (E.entries.length) {
        const fail = E.failed.size
        setStatus(
          '本地 ' + E.entries.length + ' 张 · 解码线程 ' + E.decoding + ' · 缓存 ' + E.bmpCache.size + (fail ? ' · 无法解码 ' + fail : '')
        )
      }
    }, 1000)

    E.raf = requestAnimationFrame((ts) => {
      E.lastTs = ts
      loop(ts)
    })

    return () => {
      E.destroyed = true
      cancelAnimationFrame(E.raf)
      ro.disconnect()
      clearInterval(statusTimer)
      releaseAll()
      engineRef.current = null
    }
  }, [])

  // 切换大屏画面后自动恢复上次选择的文件夹（同一页面会话内通常无需再授权）
  useEffect(() => {
    let cancelled = false
    const restore = async () => {
      const handle = await loadPhotoDirHandle()
      if (!handle || cancelled) return
      try {
        const perm = await handle.queryPermission?.({ mode: 'read' })
        if (cancelled) return
        if (perm !== 'granted') {
          setPendingDir(handle)
          setStatus('上次的文件夹需要重新授权，点击「继续使用上次文件夹」')
          return
        }
        const arr = []
        await collectHandles(handle, arr, '')
        if (cancelled) return
        arr.sort((a, b) => a.name.localeCompare(b.name, 'zh-CN', { numeric: true }))
        if (!arr.length) {
          setStatus('上次的文件夹里没有支持的图片')
          return
        }
        applyEntries(arr)
      } catch {
        if (!cancelled) setStatus('恢复上次文件夹失败，请重新选择')
      }
    }
    restore()
    return () => {
      cancelled = true
    }
  }, [])

  const applyEntries = (arr) => {
    if (!engineRef.current) return
    engineRef.current.setEntries(arr)
    setPhotoCount(arr.length)
  }

  const addFiles = (files) => {
    const arr = []
    for (const f of files) {
      if (!isImageName(f.name)) continue
      arr.push({ name: f.webkitRelativePath || f.name, getFile: async () => f })
    }
    if (!arr.length) {
      setStatus('没有可用的图片（支持 jpg/png/webp/gif/bmp）')
      return
    }
    arr.sort((a, b) => a.name.localeCompare(b.name, 'zh-CN', { numeric: true }))
    applyEntries(arr)
  }

  const loadFromDir = async (dir) => {
    const arr = []
    await collectHandles(dir, arr, '')
    arr.sort((a, b) => a.name.localeCompare(b.name, 'zh-CN', { numeric: true }))
    if (!arr.length) {
      setStatus('这个文件夹里没有支持的图片')
      return false
    }
    applyEntries(arr)
    setPendingDir(null)
    return true
  }

  const chooseFolder = async () => {
    if (!('showDirectoryPicker' in window)) {
      dirInputRef.current && dirInputRef.current.click()
      return
    }
    try {
      const dir = await window.showDirectoryPicker({ mode: 'read' })
      const ok = await loadFromDir(dir)
      if (ok) savePhotoDirHandle(dir)
    } catch (e) {
      if (e && e.name !== 'AbortError') setStatus('读取文件夹失败：' + (e.message || e))
    }
  }

  const resumeLastDir = async () => {
    if (!pendingDir) return
    try {
      const perm = await pendingDir.requestPermission?.({ mode: 'read' })
      if (perm !== 'granted') {
        setStatus('未授权，无法读取上次的文件夹')
        return
      }
      await loadFromDir(pendingDir)
    } catch (e) {
      setStatus('读取上次文件夹失败：' + (e.message || e))
    }
  }

  const onFilesChange = (e) => {
    const files = Array.from(e.target.files || [])
    e.target.value = ''
    addFiles(files)
  }

  const change = (key, raw, transform) => {
    paramsRef.current[key] = transform ? transform(raw) : raw
    setUi((u) => ({ ...u, [key]: raw }))
  }

  const togglePause = () => {
    const next = !paramsRef.current.paused
    paramsRef.current.paused = next
    setUi((u) => ({ ...u, paused: next }))
  }

  const showPanel = panelVisible || photoCount === 0

  return (
    <div ref={wrapRef} style={{ position: 'relative', flex: 1, minHeight: 0, borderRadius: 20, overflow: 'hidden', background: '#04060c' }}>
      <canvas ref={canvasRef} style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', display: 'block' }} />

      {photoCount === 0 && (
        <div
          style={{
            position: 'absolute',
            inset: 0,
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
            justifyContent: 'center',
            textAlign: 'center',
            gap: 14,
            padding: 24
          }}
        >
          <div style={{ fontSize: 'clamp(46px,7vw,90px)' }}>🖼️</div>
          <div style={{ fontSize: 'clamp(20px,2vw,34px)', fontWeight: 900 }}>照片墙等待选图</div>
          <div style={{ fontSize: 'clamp(12px,1vw,16px)', color: 'rgba(255,255,255,.5)', lineHeight: 1.8 }}>
            在大屏这台电脑上选择照片文件夹
            <br />
            照片只在本机读取，不上传服务器
          </div>
          <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', justifyContent: 'center' }}>
            {pendingDir && <button onClick={resumeLastDir} style={primaryBtn}>继续使用上次文件夹</button>}
            <button onClick={chooseFolder} style={pendingDir ? ghostBtn : primaryBtn}>选择文件夹</button>
            <button onClick={() => fileInputRef.current && fileInputRef.current.click()} style={ghostBtn}>选择照片</button>
          </div>
        </div>
      )}

      <div
        style={{
          position: 'absolute',
          left: 16,
          top: 16,
          zIndex: 5,
          maxWidth: 'calc(100% - 32px)',
          opacity: showPanel ? 1 : 0,
          pointerEvents: showPanel ? 'auto' : 'none',
          transition: 'opacity .3s'
        }}
      >
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: 8,
            flexWrap: 'wrap',
            background: 'rgba(13,20,35,.9)',
            border: '1px solid rgba(255,255,255,.14)',
            borderRadius: 12,
            padding: '8px 10px',
            backdropFilter: 'blur(10px)'
          }}
        >
          <button onClick={chooseFolder} style={primaryBtn}>选择文件夹</button>
          <button onClick={() => fileInputRef.current && fileInputRef.current.click()} style={ghostBtn}>选择照片</button>
          <button onClick={() => setShowSettings((s) => !s)} style={ghostBtn}>{showSettings ? '收起参数' : '参数'}</button>
          <button onClick={togglePause} style={ghostBtn}>{ui.paused ? '继续' : '暂停'}</button>
          <span style={{ fontSize: 11, color: '#FFD166', marginLeft: 4 }}>{status}</span>
        </div>

        {showSettings && (
          <div
            style={{
              marginTop: 8,
              display: 'flex',
              alignItems: 'center',
              gap: '8px 14px',
              flexWrap: 'wrap',
              background: 'rgba(13,20,35,.9)',
              border: '1px solid rgba(255,255,255,.14)',
              borderRadius: 12,
              padding: '10px 12px',
              backdropFilter: 'blur(10px)'
            }}
          >
            <Slider label="速度" value={ui.speed} min={1} max={40} onChange={(v) => change('speed', v)} />
            <Slider label="半径" value={ui.radius} min={24} max={58} onChange={(v) => change('radius', v, (x) => x / 100)} />
            <Slider label="比例" value={ui.ratio} min={70} max={145} display={(ui.ratio / 100).toFixed(2)} onChange={(v) => change('ratio', v, (x) => x / 100)} />
            <Slider label="俯仰" value={ui.tilt} min={8} max={72} onChange={(v) => change('tilt', v)} />
            <Slider label="每圈" value={ui.count} min={10} max={40} onChange={(v) => change('count', v)} />
            <Slider label="层数" value={ui.rows} min={1} max={5} onChange={(v) => change('rows', v)} />
            <Slider label="间隙" value={ui.gap} min={62} max={100} onChange={(v) => change('gap', v, (x) => x / 100)} />
          </div>
        )}
      </div>

      <input ref={fileInputRef} type="file" multiple accept="image/*" style={{ display: 'none' }} onChange={onFilesChange} />
      <input
        ref={dirInputRef}
        type="file"
        webkitdirectory="true"
        directory=""
        multiple
        style={{ display: 'none' }}
        onChange={onFilesChange}
      />
    </div>
  )
}
