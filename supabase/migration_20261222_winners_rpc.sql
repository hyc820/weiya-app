-- ============================================
-- 2026-12-22 得标结果：一次请求返回「得标者 + 员工 + 商品名」
-- 背景：得标结果页原本要发两次串行请求：
--       ① 查 auction_winners（含员工联查）
--       ② 再按 item_id 查 auction_items_public 取商品名
--       两次排队，进入页面要 1.5 秒以上。
-- 处理：用 SECURITY DEFINER 函数（RPC）一次返回全部字段；
--       盲盒名称掩码逻辑与 auction_items_public 保持一致；
--       前端只发一次请求即可。
-- 说明：这里用「函数(RPC)」而非「视图」，是因为函数走 SECURITY DEFINER，
--       以所有者权限读取底层表、不受行级安全(RLS)影响，最稳妥。
-- 执行：在 Supabase 控制台 SQL Editor 手动执行一次（幂等，可重复执行）。
-- ============================================

CREATE OR REPLACE FUNCTION public.get_winners_public()
RETURNS TABLE (
    id UUID,
    item_id UUID,
    employee_id UUID,
    win_points INTEGER,
    settled_at TIMESTAMPTZ,
    employee_name TEXT,
    department TEXT,
    employee_no TEXT,
    item_name TEXT,
    image_url TEXT,
    is_blind BOOLEAN,
    is_trial BOOLEAN
) AS $$
BEGIN
    RETURN QUERY
    SELECT
        w.id,
        w.item_id,
        w.employee_id,
        w.win_points,
        w.settled_at,
        e.name,
        e.department,
        e.employee_no,
        CASE
            WHEN a.is_blind AND a.status <> 'settled' THEN '盲盒' || a.blind_no
            WHEN a.is_blind THEN '盲盒' || a.blind_no || '（' || COALESCE(s.real_name, a.item_name) || '）'
            ELSE a.item_name
        END AS item_name,
        CASE
            WHEN a.is_blind AND a.status <> 'settled' THEN NULL
            WHEN a.is_blind THEN COALESCE(NULLIF(s.real_image_url, ''), a.image_url)
            ELSE a.image_url
        END AS image_url,
        a.is_blind,
        a.is_trial
    FROM public.auction_winners w
    LEFT JOIN public.employees e ON e.id = w.employee_id
    LEFT JOIN public.auction_items a ON a.id = w.item_id
    LEFT JOIN public.auction_item_secrets s ON s.item_id = a.id
    ORDER BY w.settled_at DESC;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;

GRANT EXECUTE ON FUNCTION public.get_winners_public() TO anon, authenticated;
