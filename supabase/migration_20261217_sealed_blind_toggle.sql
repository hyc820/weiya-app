-- ============================================
-- 2026-12-17 暗标拍品：名称可见性切换（公开名称 ↔ 盲盒）
-- 1) 新增 RPC：管理员可在结标前随时切换暗标拍品的名称是否公开
--    - 不公开：转为盲盒，结标前只显示「盲盒N」，隐藏名称/图片/描述；结标后显示「盲盒N（真实名称）」
--    - 公开：恢复真实名称/图片/描述
-- 2) 对外视图：结标盲盒的显示由「盲盒N-真实名称」改为「盲盒N（真实名称）」
-- 仅在 Supabase 控制台 SQL Editor 中手动执行一次。
-- ============================================

-- ============ 1. 暗标名称可见性切换 ============

CREATE OR REPLACE FUNCTION public.set_auction_item_visibility(
    p_item_id UUID,
    p_is_blind BOOLEAN,
    p_operator_id UUID
)
RETURNS TEXT AS $$
DECLARE
    v_role TEXT;
    v_is_sealed BOOLEAN;
    v_status TEXT;
    v_is_blind BOOLEAN;
    v_blind_no INTEGER;
    v_name TEXT;
    v_image TEXT;
    v_desc TEXT;
    v_real_name TEXT;
    v_real_image TEXT;
    v_real_desc TEXT;
BEGIN
    SELECT role INTO v_role FROM public.employees WHERE id = p_operator_id;
    IF COALESCE(v_role, '') <> 'admin' THEN
        RAISE EXCEPTION '只有管理员可以切换拍品名称可见性';
    END IF;

    SELECT is_sealed, status, is_blind, blind_no, item_name, image_url, description
    INTO v_is_sealed, v_status, v_is_blind, v_blind_no, v_name, v_image, v_desc
    FROM public.auction_items WHERE id = p_item_id;

    IF v_name IS NULL THEN
        RAISE EXCEPTION '拍品不存在';
    END IF;
    IF COALESCE(v_is_sealed, false) = false THEN
        RAISE EXCEPTION '仅暗标拍品支持切换名称可见性';
    END IF;
    IF v_status = 'settled' THEN
        RAISE EXCEPTION '已结标，不能切换名称可见性';
    END IF;

    IF COALESCE(p_is_blind, false) THEN
        -- 不公开名称 → 转为盲盒
        IF COALESCE(v_is_blind, false) THEN
            RETURN '该拍品已是不公开名称';
        END IF;
        IF v_blind_no IS NULL THEN
            v_blind_no := nextval('public.auction_blind_no_seq');
        END IF;

        INSERT INTO public.auction_item_secrets(item_id, real_name, real_image_url, real_description)
        VALUES (p_item_id, v_name, v_image, v_desc)
        ON CONFLICT (item_id) DO UPDATE
        SET real_name = EXCLUDED.real_name,
            real_image_url = COALESCE(EXCLUDED.real_image_url, public.auction_item_secrets.real_image_url),
            real_description = COALESCE(EXCLUDED.real_description, public.auction_item_secrets.real_description);

        UPDATE public.auction_items
        SET is_blind = true,
            blind_no = v_blind_no,
            item_name = '盲盒' || v_blind_no,
            image_url = NULL,
            description = NULL
        WHERE id = p_item_id;

        RETURN '已改为不公开名称：盲盒' || v_blind_no;
    ELSE
        -- 公开名称 → 恢复真实信息
        IF NOT COALESCE(v_is_blind, false) THEN
            RETURN '该拍品已是公开名称';
        END IF;

        SELECT real_name, real_image_url, real_description
        INTO v_real_name, v_real_image, v_real_desc
        FROM public.auction_item_secrets WHERE item_id = p_item_id;

        UPDATE public.auction_items
        SET is_blind = false,
            item_name = COALESCE(NULLIF(v_real_name, ''), v_name),
            image_url = COALESCE(NULLIF(v_real_image, ''), v_image),
            description = COALESCE(v_real_desc, v_desc)
        WHERE id = p_item_id;

        RETURN '已改为公开名称：' || COALESCE(NULLIF(v_real_name, ''), v_name);
    END IF;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;

-- ============ 2. 对外视图：结标盲盒显示「盲盒N（真实名称）」 ============

CREATE OR REPLACE VIEW public.auction_items_public AS
SELECT
    a.id,
    a.item_no,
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
    a.is_sealed
FROM public.auction_items a
LEFT JOIN public.auction_item_secrets s ON s.item_id = a.id;

GRANT SELECT ON public.auction_items_public TO anon, authenticated;
