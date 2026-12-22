-- ============================================
-- 2026-12-22 拍品新增「序号」(seq) 字段
-- 背景：当天约 15 件拍品，分上半场/下半场，统一编号 1~15，手动填写。
--       盲盒/暗标对外显示「盲盒{序号}」，公开品显示「{序号}」，并按序号排序。
-- 处理：
--   1) auction_items 新增 seq 列（兼容旧数据，可为空）；
--   2) create_auction_item 新增 p_seq 参数并写入；
--   3) 管理员读取接口返回 seq，并按序号排序（旧数据无序号排最后）；
--   4) 对外视图 auction_items_public 返回 seq，盲盒掩码改用「盲盒{seq}」（旧数据回退 blind_no）；
--   5) get_winners_public 返回 seq，盲盒掩码同步改用 seq。
-- 执行：在 Supabase 控制台 SQL Editor 手动执行一次（幂等，可重复执行）。
-- ============================================

-- ============ 1. 新增 seq 列 ============

ALTER TABLE public.auction_items ADD COLUMN IF NOT EXISTS seq INTEGER;

-- ============ 2. 创建拍品：新增 p_seq ============

CREATE OR REPLACE FUNCTION public.create_auction_item(
    p_name TEXT,
    p_base INTEGER,
    p_start TIMESTAMPTZ,
    p_end TIMESTAMPTZ,
    p_is_blind BOOLEAN DEFAULT false,
    p_is_trial BOOLEAN DEFAULT false,
    p_image_url TEXT DEFAULT NULL,
    p_is_sealed BOOLEAN DEFAULT false,
    p_seq INTEGER DEFAULT NULL
)
RETURNS UUID AS $$
DECLARE
    v_id UUID;
    v_blind_no INTEGER;
    v_is_blind BOOLEAN := COALESCE(p_is_blind, false);
    v_is_trial BOOLEAN := COALESCE(p_is_trial, false);
    v_is_sealed BOOLEAN := COALESCE(p_is_sealed, false);
    v_display_name TEXT;
    v_image_url TEXT := NULLIF(trim(COALESCE(p_image_url, '')), '');
BEGIN
    IF p_name IS NULL OR length(trim(p_name)) = 0 THEN
        RAISE EXCEPTION '商品名称不能为空';
    END IF;
    IF p_base IS NULL OR p_base < 0 THEN
        RAISE EXCEPTION '起标积分无效';
    END IF;

    -- 三种模式互斥：试拍 > 暗标 > 盲盒
    IF v_is_trial THEN
        v_is_blind := false;
        v_is_sealed := false;
    ELSIF v_is_sealed THEN
        v_is_blind := false;
    END IF;

    IF v_is_blind THEN
        v_blind_no := nextval('public.auction_blind_no_seq');
        v_display_name := '盲盒' || v_blind_no;
    ELSE
        v_display_name := trim(p_name);
    END IF;

    INSERT INTO public.auction_items(
        item_no, item_name, image_url, base_points, quantity, start_time, end_time,
        status, is_blind, blind_no, is_trial, is_sealed, is_current, seq
    ) VALUES (
        'ITEM' || to_char(now(), 'YYMMDDHH24MISS') ||
            lpad(nextval('public.auction_item_no_seq')::text, 3, '0'),
        v_display_name,
        v_image_url,
        p_base,
        1,
        p_start,
        p_end,
        'active',
        v_is_blind,
        v_blind_no,
        v_is_trial,
        v_is_sealed,
        false,
        p_seq
    ) RETURNING id INTO v_id;

    INSERT INTO public.auction_item_secrets(item_id, real_name)
    VALUES (v_id, trim(p_name));

    RETURN v_id;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;

-- ============ 3. 管理员读取商品：返回 seq + 按序号排序 ============

DROP FUNCTION IF EXISTS public.get_auction_items_admin(UUID);

CREATE OR REPLACE FUNCTION public.get_auction_items_admin(p_operator_id UUID)
RETURNS TABLE(
    id UUID,
    item_no TEXT,
    item_name TEXT,
    image_url TEXT,
    description TEXT,
    base_points INTEGER,
    quantity INTEGER,
    start_time TIMESTAMPTZ,
    end_time TIMESTAMPTZ,
    status TEXT,
    created_at TIMESTAMPTZ,
    is_blind BOOLEAN,
    blind_no INTEGER,
    is_trial BOOLEAN,
    is_current BOOLEAN,
    auto_settle BOOLEAN,
    is_sealed BOOLEAN,
    seq INTEGER
) AS $$
BEGIN
    IF COALESCE((SELECT e.role FROM public.employees e WHERE e.id = p_operator_id), '') <> 'admin' THEN
        RAISE EXCEPTION '只有管理员可以查看商品真实信息';
    END IF;

    RETURN QUERY
    SELECT
        a.id,
        a.item_no,
        COALESCE(s.real_name, a.item_name),
        COALESCE(s.real_image_url, a.image_url),
        COALESCE(s.real_description, a.description),
        a.base_points,
        a.quantity,
        a.start_time,
        a.end_time,
        a.status,
        a.created_at,
        a.is_blind,
        a.blind_no,
        a.is_trial,
        a.is_current,
        a.auto_settle,
        a.is_sealed,
        a.seq
    FROM public.auction_items a
    LEFT JOIN public.auction_item_secrets s ON s.item_id = a.id
    ORDER BY a.seq NULLS LAST, a.created_at DESC;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER STABLE;

DROP FUNCTION IF EXISTS public.get_auction_item_admin(UUID, UUID);

CREATE OR REPLACE FUNCTION public.get_auction_item_admin(
    p_item_id UUID,
    p_operator_id UUID
)
RETURNS TABLE(
    id UUID,
    item_no TEXT,
    item_name TEXT,
    image_url TEXT,
    description TEXT,
    base_points INTEGER,
    quantity INTEGER,
    start_time TIMESTAMPTZ,
    end_time TIMESTAMPTZ,
    status TEXT,
    created_at TIMESTAMPTZ,
    is_blind BOOLEAN,
    blind_no INTEGER,
    is_trial BOOLEAN,
    is_sealed BOOLEAN,
    seq INTEGER
) AS $$
BEGIN
    IF COALESCE((SELECT e.role FROM public.employees e WHERE e.id = p_operator_id), '') <> 'admin' THEN
        RAISE EXCEPTION '只有管理员可以查看商品真实信息';
    END IF;

    RETURN QUERY
    SELECT
        a.id,
        a.item_no,
        COALESCE(s.real_name, a.item_name),
        COALESCE(s.real_image_url, a.image_url),
        COALESCE(s.real_description, a.description),
        a.base_points,
        a.quantity,
        a.start_time,
        a.end_time,
        a.status,
        a.created_at,
        a.is_blind,
        a.blind_no,
        a.is_trial,
        a.is_sealed,
        a.seq
    FROM public.auction_items a
    LEFT JOIN public.auction_item_secrets s ON s.item_id = a.id
    WHERE a.id = p_item_id;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER STABLE;

-- ============ 4. 对外视图：返回 seq，盲盒掩码改用序号 ============

CREATE OR REPLACE VIEW public.auction_items_public AS
SELECT
    a.id,
    a.item_no,
    CASE
        WHEN a.is_blind AND a.status <> 'settled' THEN '盲盒' || COALESCE(a.seq, a.blind_no)
        WHEN a.is_blind THEN '盲盒' || COALESCE(a.seq, a.blind_no) || '（' || COALESCE(s.real_name, a.item_name) || '）'
        ELSE a.item_name
    END AS item_name,
    CASE
        WHEN a.is_blind AND a.status <> 'settled' THEN NULL
        WHEN a.is_blind THEN COALESCE(NULLIF(s.real_image_url, ''), a.image_url)
        ELSE a.image_url
    END AS image_url,
    CASE
        WHEN a.is_blind AND a.status <> 'settled' THEN NULL
        WHEN a.is_blind THEN COALESCE(s.real_description, a.description)
        ELSE a.description
    END AS description,
    a.base_points,
    a.quantity,
    a.start_time,
    a.end_time,
    a.status,
    a.created_at,
    a.is_blind,
    a.blind_no,
    a.is_trial,
    a.settled_at,
    a.is_current,
    a.auto_settle,
    a.is_sealed,
    a.seq
FROM public.auction_items a
LEFT JOIN public.auction_item_secrets s ON s.item_id = a.id;

GRANT SELECT ON public.auction_items_public TO anon, authenticated;

-- ============ 5. 得标结果：返回 seq + 盲盒掩码改用序号 ============

DROP FUNCTION IF EXISTS public.get_winners_public();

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
    is_trial BOOLEAN,
    seq INTEGER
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
            WHEN a.is_blind AND a.status <> 'settled' THEN '盲盒' || COALESCE(a.seq, a.blind_no)
            WHEN a.is_blind THEN '盲盒' || COALESCE(a.seq, a.blind_no) || '（' || COALESCE(s.real_name, a.item_name) || '）'
            ELSE a.item_name
        END AS item_name,
        CASE
            WHEN a.is_blind AND a.status <> 'settled' THEN NULL
            WHEN a.is_blind THEN COALESCE(NULLIF(s.real_image_url, ''), a.image_url)
            ELSE a.image_url
        END AS image_url,
        a.is_blind,
        a.is_trial,
        a.seq
    FROM public.auction_winners w
    LEFT JOIN public.employees e ON e.id = w.employee_id
    LEFT JOIN public.auction_items a ON a.id = w.item_id
    LEFT JOIN public.auction_item_secrets s ON s.item_id = a.id
    ORDER BY w.settled_at DESC;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;

GRANT EXECUTE ON FUNCTION public.get_winners_public() TO anon, authenticated;
