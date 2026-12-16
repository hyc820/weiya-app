import { createContext, useContext, useCallback, useEffect, useState } from 'react'
import { db } from '../lib/supabase'

const DEFAULT_BRAND = { year: '2027', company: '' }
const STORAGE_KEY = 'weiya_brand'

const BrandContext = createContext(null)

// 文案拼接：年份 + 公司名（可空）+ 固定后缀，自动去掉空项
export function brandText(brand, suffix) {
  return [brand?.year, brand?.company, suffix]
    .map((x) => (x == null ? '' : String(x).trim()))
    .filter(Boolean)
    .join(' ')
}

export function BrandProvider({ children }) {
  const [brand, setBrand] = useState(() => {
    try {
      const saved = JSON.parse(localStorage.getItem(STORAGE_KEY) || 'null')
      if (saved?.year) return { year: String(saved.year), company: saved.company || '' }
    } catch {
      // 本地缓存损坏时用默认值
    }
    return DEFAULT_BRAND
  })

  const applyBrand = useCallback((next) => {
    const value = {
      year: String(next?.year || DEFAULT_BRAND.year),
      company: String(next?.company || '')
    }
    localStorage.setItem(STORAGE_KEY, JSON.stringify(value))
    setBrand(value)
    document.title = brandText(value, '尾牙积分竞技平台')
    return value
  }, [])

  const reloadBrand = useCallback(async () => {
    try {
      const data = await db.getBrandConfig()
      if (data?.year) applyBrand(data)
    } catch {
      // 读取失败时沿用本地缓存，不影响任何页面
    }
  }, [applyBrand])

  useEffect(() => {
    document.title = brandText(brand, '尾牙积分竞技平台')
    reloadBrand()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  return (
    <BrandContext.Provider value={{ brand, applyBrand, reloadBrand }}>
      {children}
    </BrandContext.Provider>
  )
}

export function useBrand() {
  return useContext(BrandContext)
}
