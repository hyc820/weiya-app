-- ============================================
-- 2026-12-05 展示大屏改为单画面模式
-- 模式：idle（待机）/ game（游戏）/ auction（拍卖）
-- 展示账号与管理员都可以切换
-- ============================================

INSERT INTO public.app_settings(key, value)
VALUES ('display_mode', '{"mode":"idle"}'::jsonb)
ON CONFLICT (key) DO NOTHING;

-- 记录结标时间，保证大屏停留在"最近结标"的那一件
ALTER TABLE public.auction_items
    ADD COLUMN IF NOT EXISTS settled_at TIMESTAMPTZ;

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
    a.settled_at
FROM public.auction_items a
LEFT JOIN public.auction_item_secrets s ON s.item_id = a.id;

GRANT SELECT ON public.auction_items_public TO anon, authenticated;

-- 结标时写入 settled_at（正式、试拍、流标三种情况都要写）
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

CREATE OR REPLACE FUNCTION public.get_display_mode()
RETURNS TEXT AS $$
DECLARE
    v_mode TEXT;
BEGIN
    SELECT COALESCE(value->>'mode', 'idle') INTO v_mode
    FROM public.app_settings
    WHERE key = 'display_mode';

    IF v_mode NOT IN ('idle', 'game', 'auction') THEN
        v_mode := 'idle';
    END IF;

    RETURN COALESCE(v_mode, 'idle');
END;
$$ LANGUAGE plpgsql SECURITY DEFINER STABLE;

CREATE OR REPLACE FUNCTION public.set_display_mode(
    p_mode TEXT,
    p_operator_id UUID
)
RETURNS TEXT AS $$
DECLARE
    v_role TEXT;
    v_mode TEXT;
BEGIN
    v_mode := lower(COALESCE(p_mode, 'idle'));

    IF v_mode NOT IN ('idle', 'game', 'auction') THEN
        RAISE EXCEPTION '无效的大屏模式：%', p_mode;
    END IF;

    SELECT role INTO v_role FROM public.employees WHERE id = p_operator_id;
    IF COALESCE(v_role, '') NOT IN ('admin', 'display') THEN
        RAISE EXCEPTION '没有切换大屏画面的权限';
    END IF;

    INSERT INTO public.app_settings(key, value, updated_at)
    VALUES ('display_mode', jsonb_build_object('mode', v_mode), now())
    ON CONFLICT (key) DO UPDATE
    SET value = EXCLUDED.value,
        updated_at = now();

    RETURN v_mode;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;

-- 拍品展示优先级：进行中 > 最近已结标 > 下一件未开始 > 无
-- 这样结标后大屏会停留在得标揭晓，直到主持人切走或下一件开始
CREATE OR REPLACE FUNCTION public.get_display_auction()
RETURNS JSONB AS $$
DECLARE
    v_row RECORD;
    v_mode TEXT;
BEGIN
    SELECT * INTO v_row
    FROM public.auction_items_public
    WHERE status = 'active'
    ORDER BY created_at DESC
    LIMIT 1;

    IF FOUND THEN
        v_mode := 'active';
    ELSE
        SELECT * INTO v_row
        FROM public.auction_items_public
        WHERE status = 'settled'
        ORDER BY settled_at DESC NULLS LAST, end_time DESC, created_at DESC
        LIMIT 1;

        IF FOUND THEN
            v_mode := 'settled';
        ELSE
            SELECT * INTO v_row
            FROM public.auction_items_public
            WHERE status = 'pending'
            ORDER BY start_time ASC, created_at ASC
            LIMIT 1;

            IF FOUND THEN
                v_mode := 'next';
            ELSE
                v_mode := 'none';
            END IF;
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
            'settled_at', v_row.settled_at
        ),
        'stats', jsonb_build_object(
            'highest_bid', (
                SELECT MAX(b.bid_points) FROM public.auction_bids b WHERE b.item_id = v_row.id
            ),
            'bidder_count', (
                SELECT COUNT(DISTINCT b.employee_id) FROM public.auction_bids b WHERE b.item_id = v_row.id
            ),
            'bid_count', (
                SELECT COUNT(*) FROM public.auction_bid_logs l WHERE l.item_id = v_row.id
            )
        ),
        'last_bid_at', (
            SELECT MAX(l.created_at) FROM public.auction_bid_logs l WHERE l.item_id = v_row.id
        ),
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
