-- ============================================
-- 2026-12-22 彻底去掉拍品「结束时间」：创建时不再填写
-- 背景：现场尾牙拍卖由主持人控场，创建时预设的结束时间几乎不产生作用，
--       实际靠主持人「立即结标」+「一键倒计时」。
-- 处理：
--   1) end_time 改为可空（现场由主持人决定，创建时无结束时间）；
--   2) create_auction_item 去掉 p_end 参数，插入时 end_time 置 NULL；
--   3) 清理历史遗留的多个重载版本，只保留「无 p_end、含 p_seq」的新签名。
-- 说明：「一键倒计时」仍会把 end_time 设为 now()+N秒 并 auto_settle=true，
--       驱动到点自动截标，所以 end_time 列保留，仅创建时不再填写。
-- 执行：在 Supabase 控制台 SQL Editor 手动执行一次（幂等，可重复执行）。
-- ============================================

-- 1. end_time 改为可空
ALTER TABLE public.auction_items ALTER COLUMN end_time DROP NOT NULL;

-- 2. 清理历史重载（5/6/7/8/9 参数版本）
DROP FUNCTION IF EXISTS public.create_auction_item(TEXT, INTEGER, TIMESTAMPTZ, TIMESTAMPTZ, BOOLEAN);
DROP FUNCTION IF EXISTS public.create_auction_item(TEXT, INTEGER, TIMESTAMPTZ, TIMESTAMPTZ, BOOLEAN, BOOLEAN);
DROP FUNCTION IF EXISTS public.create_auction_item(TEXT, INTEGER, TIMESTAMPTZ, TIMESTAMPTZ, BOOLEAN, BOOLEAN, TEXT);
DROP FUNCTION IF EXISTS public.create_auction_item(TEXT, INTEGER, TIMESTAMPTZ, TIMESTAMPTZ, BOOLEAN, BOOLEAN, TEXT, BOOLEAN);
DROP FUNCTION IF EXISTS public.create_auction_item(TEXT, INTEGER, TIMESTAMPTZ, TIMESTAMPTZ, BOOLEAN, BOOLEAN, TEXT, BOOLEAN, INTEGER);

-- 3. 新签名：去掉 p_end，保留 p_seq
CREATE OR REPLACE FUNCTION public.create_auction_item(
    p_name TEXT,
    p_base INTEGER,
    p_start TIMESTAMPTZ,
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
        NULL,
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
