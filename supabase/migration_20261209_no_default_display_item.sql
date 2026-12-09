-- 不再默认把某件拍品放上大屏/员工端
-- 背景：游戏环节已开放浏览与出价，但主持人还没开始拍卖。
--       原逻辑会在没有“当前拍品”时自动挑一件进行中的拍品上屏，
--       新建拍品也会自动设为当前，导致员工端出现“正在拍卖”的误导。
-- 调整：
--   1) 新建拍品不再自动设为当前拍品；
--   2) 大屏只展示管理员显式“设为大屏当前”的拍品；结标结果保留到设置下一件；
--   3) 清理历史停留结果，活动开始前不默认显示上一件拍品。
-- 执行方式：在 Supabase SQL Editor 中执行一次。

CREATE OR REPLACE FUNCTION public.create_auction_item(
    p_name TEXT,
    p_base INTEGER,
    p_start TIMESTAMPTZ,
    p_end TIMESTAMPTZ,
    p_is_blind BOOLEAN DEFAULT false,
    p_is_trial BOOLEAN DEFAULT false,
    p_image_url TEXT DEFAULT NULL,
    p_is_sealed BOOLEAN DEFAULT false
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
        status, is_blind, blind_no, is_trial, is_sealed, is_current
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
        false
    ) RETURNING id INTO v_id;

    INSERT INTO public.auction_item_secrets(item_id, real_name)
    VALUES (v_id, trim(p_name));

    RETURN v_id;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;

CREATE OR REPLACE FUNCTION public.get_display_auction()
RETURNS JSONB AS $$
DECLARE
    v_row RECORD;
    v_mode TEXT;
    v_hold_id UUID;
BEGIN
    -- 结标结果停留，直到管理员设置下一件
    SELECT (value->>'item_id')::uuid INTO v_hold_id
    FROM public.app_settings
    WHERE key = 'display_hold_item';

    IF v_hold_id IS NOT NULL THEN
        SELECT * INTO v_row
        FROM public.auction_items_public
        WHERE id = v_hold_id AND status = 'settled'
        LIMIT 1;

        IF FOUND THEN
            v_mode := 'settled';
        END IF;
    END IF;

    -- 没有停留结果时，只认管理员显式设置的当前拍品，不再自动挑选
    IF v_mode IS NULL THEN
        SELECT * INTO v_row
        FROM public.auction_items_public
        WHERE status = 'active' AND is_current = true
        ORDER BY created_at DESC
        LIMIT 1;

        IF FOUND THEN
            v_mode := 'active';
        ELSE
            v_mode := 'none';
        END IF;
    END IF;

    IF v_mode = 'none' THEN
        RETURN jsonb_build_object('mode', 'none');
    END IF;

    RETURN jsonb_build_object(
        'mode', v_mode,
        'item', jsonb_build_object(
            'id', v_row.id,
            'item_no', v_row.item_no,
            'item_name', v_row.item_name,
            'image_url', v_row.image_url,
            'description', v_row.description,
            'base_points', v_row.base_points,
            'quantity', v_row.quantity,
            'start_time', v_row.start_time,
            'end_time', v_row.end_time,
            'status', v_row.status,
            'is_blind', v_row.is_blind,
            'blind_no', v_row.blind_no,
            'is_trial', v_row.is_trial,
            'is_sealed', v_row.is_sealed,
            'auto_settle', v_row.auto_settle,
            'settled_at', v_row.settled_at,
            'is_current', v_row.is_current
        ),
        'stats', jsonb_build_object(
            'highest_bid', CASE
                WHEN v_row.is_sealed AND v_row.status = 'active' THEN NULL
                ELSE (SELECT MAX(b.bid_points) FROM public.auction_bids b WHERE b.item_id = v_row.id)
            END,
            'tied_highest_count', CASE
                WHEN v_row.is_sealed AND v_row.status = 'active' THEN 0
                ELSE (
                    SELECT COUNT(*)
                    FROM public.auction_bids b
                    WHERE b.item_id = v_row.id
                      AND b.bid_points = (
                          SELECT MAX(x.bid_points)
                          FROM public.auction_bids x
                          WHERE x.item_id = v_row.id
                      )
                )
            END,
            'bidder_count', (
                SELECT COUNT(DISTINCT b.employee_id) FROM public.auction_bids b WHERE b.item_id = v_row.id
            ),
            'bid_count', (
                SELECT COUNT(*) FROM public.auction_bid_logs l WHERE l.item_id = v_row.id
            )
        ),
        'last_bid_at', CASE
            WHEN v_row.is_sealed AND v_row.status = 'active' THEN NULL
            ELSE (SELECT MAX(l.created_at) FROM public.auction_bid_logs l WHERE l.item_id = v_row.id)
        END,
        'winner', (
            SELECT jsonb_build_object(
                'name', e.name,
                'department', e.department,
                'employee_no', e.employee_no,
                'win_points', w.win_points,
                'settled_at', w.settled_at
            )
            FROM public.auction_winners w
            JOIN public.employees e ON e.id = w.employee_id
            WHERE w.item_id = v_row.id
            ORDER BY w.settled_at DESC
            LIMIT 1
        )
    );
END;
$$ LANGUAGE plpgsql SECURITY DEFINER STABLE;

-- 清理历史停留结果，避免活动开始前大屏默认显示上一件拍品的结算画面
DELETE FROM public.app_settings WHERE key = 'display_hold_item';
