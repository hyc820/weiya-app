-- ============================================
-- 2026-12-05 管理员一键倒计时自动截标
-- 1) auction_items 增加 auto_settle
-- 2) 管理员可设置 30 秒 / 1 分钟后自动结标
-- 3) 大屏轮询时自动结算已到时间的拍品
-- ============================================

ALTER TABLE public.auction_items
    ADD COLUMN IF NOT EXISTS auto_settle BOOLEAN NOT NULL DEFAULT false;

CREATE OR REPLACE VIEW public.auction_items_public AS
SELECT
    a.id,
    a.item_no,
    CASE
        WHEN a.is_blind AND a.status <> 'settled' THEN '盲盒' || a.blind_no
        WHEN a.is_blind THEN '盲盒' || a.blind_no || '-' || s.real_name
        ELSE a.item_name
    END AS item_name,
    CASE
        WHEN a.is_blind AND a.status <> 'settled' THEN NULL
        WHEN a.is_blind THEN s.real_image_url
        ELSE a.image_url
    END AS image_url,
    CASE
        WHEN a.is_blind AND a.status <> 'settled' THEN NULL
        WHEN a.is_blind THEN s.real_description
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
    a.auto_settle
FROM public.auction_items a
LEFT JOIN public.auction_item_secrets s ON s.item_id = a.id;

GRANT SELECT ON public.auction_items_public TO anon, authenticated;

-- 管理员一键倒计时
CREATE OR REPLACE FUNCTION public.start_auction_countdown(
    p_item_id UUID,
    p_seconds INTEGER,
    p_operator_id UUID
)
RETURNS TEXT AS $$
DECLARE
    v_role TEXT;
    v_status TEXT;
    v_name TEXT;
BEGIN
    SELECT role INTO v_role FROM public.employees WHERE id = p_operator_id;
    IF COALESCE(v_role, '') <> 'admin' THEN
        RAISE EXCEPTION '只有管理员可以设置自动截标';
    END IF;
    IF p_seconds IS NULL OR p_seconds < 1 OR p_seconds > 3600 THEN
        RAISE EXCEPTION '倒计时秒数需在 1 到 3600 之间';
    END IF;

    SELECT status, COALESCE(s.real_name, a.item_name)
    INTO v_status, v_name
    FROM public.auction_items a
    LEFT JOIN public.auction_item_secrets s ON s.item_id = a.id
    WHERE a.id = p_item_id;

    IF v_status IS NULL THEN
        RAISE EXCEPTION '拍品不存在';
    END IF;
    IF v_status <> 'active' THEN
        RAISE EXCEPTION '只能对进行中的拍品设置自动截标';
    END IF;

    UPDATE public.auction_items
    SET is_current = (id = p_item_id)
    WHERE is_current = true OR id = p_item_id;

    UPDATE public.auction_items
    SET end_time = now() + make_interval(secs => p_seconds),
        auto_settle = true
    WHERE id = p_item_id;

    DELETE FROM public.app_settings WHERE key = 'display_hold_item';

    RETURN v_name || ' 将在 ' || p_seconds || ' 秒后自动截标';
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;

-- 取消自动截标（拍品继续竞拍，不自动结算）
CREATE OR REPLACE FUNCTION public.cancel_auction_countdown(
    p_item_id UUID,
    p_operator_id UUID
)
RETURNS TEXT AS $$
DECLARE
    v_role TEXT;
BEGIN
    SELECT role INTO v_role FROM public.employees WHERE id = p_operator_id;
    IF COALESCE(v_role, '') <> 'admin' THEN
        RAISE EXCEPTION '只有管理员可以取消自动截标';
    END IF;

    UPDATE public.auction_items
    SET auto_settle = false
    WHERE id = p_item_id AND status = 'active';

    IF NOT FOUND THEN
        RAISE EXCEPTION '只能取消进行中拍品的自动截标';
    END IF;

    RETURN '已取消自动截标，拍品继续进行中';
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;

-- 结标时同时关闭自动截标标记
CREATE OR REPLACE FUNCTION public.settle_auction(itm_id UUID)
RETURNS TEXT AS $$
DECLARE
    v_winner_id UUID;
    v_win_pts INTEGER;
    v_name TEXT;
    v_is_trial BOOLEAN;
BEGIN
    SELECT is_trial INTO v_is_trial
    FROM public.auction_items
    WHERE id = itm_id AND status = 'active';

    IF NOT FOUND THEN
        RETURN '该商品无需结标';
    END IF;

    UPDATE public.auction_items
    SET is_current = false,
        auto_settle = false
    WHERE id = itm_id;

    INSERT INTO public.app_settings(key, value, updated_at)
    VALUES ('display_hold_item', jsonb_build_object('item_id', itm_id), now())
    ON CONFLICT (key) DO UPDATE
    SET value = EXCLUDED.value,
        updated_at = now();

    IF v_is_trial THEN
        UPDATE public.employees e
        SET locked_points = GREATEST(e.locked_points - sub.pts, 0)
        FROM (
            SELECT employee_id, SUM(bid_points) AS pts
            FROM public.auction_bids
            WHERE item_id = itm_id AND status = 'active'
            GROUP BY employee_id
        ) sub
        WHERE e.id = sub.employee_id;

        UPDATE public.auction_bids SET status = 'lost' WHERE item_id = itm_id;
        UPDATE public.auction_items
        SET status = 'settled', settled_at = now()
        WHERE id = itm_id;
        RETURN '试拍结束：冻结积分已原路退回（不扣分、不产生得标者）';
    END IF;

    SELECT employee_id, bid_points INTO v_winner_id, v_win_pts
    FROM public.auction_bids
    WHERE item_id = itm_id AND status = 'active'
    ORDER BY bid_points DESC, created_at ASC
    LIMIT 1;

    IF v_winner_id IS NULL THEN
        UPDATE public.auction_items
        SET status = 'settled', settled_at = now()
        WHERE id = itm_id;
        RETURN '流标（无人出价）';
    END IF;

    UPDATE public.auction_bids
    SET status = 'won'
    WHERE item_id = itm_id AND employee_id = v_winner_id;

    UPDATE public.auction_bids
    SET status = 'lost'
    WHERE item_id = itm_id AND employee_id != v_winner_id;

    UPDATE public.employees
    SET current_points = current_points - v_win_pts,
        locked_points = locked_points - v_win_pts
    WHERE id = v_winner_id;

    SELECT name INTO v_name FROM public.employees WHERE id = v_winner_id;
    INSERT INTO public.point_history(employee_id, points, point_type, reference, operator)
    VALUES (v_winner_id, -v_win_pts, 'auction',
            (SELECT COALESCE(s.real_name, a.item_name)
             FROM public.auction_items a
             LEFT JOIN public.auction_item_secrets s ON s.item_id = a.id
             WHERE a.id = itm_id), '系统');

    INSERT INTO public.auction_winners(item_id, employee_id, win_points)
    VALUES (itm_id, v_winner_id, v_win_pts);

    UPDATE public.employees e
    SET locked_points = e.locked_points - b.bid_points
    FROM public.auction_bids b
    WHERE b.item_id = itm_id
      AND b.status = 'lost'
      AND e.id = b.employee_id;

    UPDATE public.auction_items
    SET status = 'settled', settled_at = now()
    WHERE id = itm_id;

    RETURN '结标完成，得标者：' || v_name || '，出价：' || v_win_pts || '分';
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;

-- 大屏/后台轮询时调用：自动结算已到时间的拍品
CREATE OR REPLACE FUNCTION public.auto_settle_expired_auctions()
RETURNS JSONB AS $$
DECLARE
    v_row RECORD;
    v_count INTEGER := 0;
    v_msgs TEXT[] := '{}';
    v_msg TEXT;
BEGIN
    FOR v_row IN
        SELECT id
        FROM public.auction_items
        WHERE status = 'active'
          AND auto_settle = true
          AND end_time <= now()
        FOR UPDATE
    LOOP
        v_msg := public.settle_auction(v_row.id);
        v_count := v_count + 1;
        v_msgs := array_append(v_msgs, v_msg);
    END LOOP;

    RETURN jsonb_build_object(
        'settled_count', v_count,
        'messages', to_jsonb(v_msgs)
    );
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;

-- 管理员商品列表补充 auto_settle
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
    auto_settle BOOLEAN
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
        a.auto_settle
    FROM public.auction_items a
    LEFT JOIN public.auction_item_secrets s ON s.item_id = a.id
    ORDER BY a.created_at DESC;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER STABLE;
