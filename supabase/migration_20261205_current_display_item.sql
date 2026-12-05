-- ============================================
-- 2026-12-05 多件进行中时，由管理员指定大屏当前拍品
-- 1) auction_items 增加 is_current
-- 2) 管理员可将某件进行中的拍品设为"大屏当前"
-- 3) 结标后大屏停留在得标结果，直到设置下一件
-- ============================================

ALTER TABLE public.auction_items
    ADD COLUMN IF NOT EXISTS is_current BOOLEAN NOT NULL DEFAULT false;

CREATE INDEX IF NOT EXISTS idx_auction_current
    ON public.auction_items(status, is_current);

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
    a.is_current
FROM public.auction_items a
LEFT JOIN public.auction_item_secrets s ON s.item_id = a.id;

GRANT SELECT ON public.auction_items_public TO anon, authenticated;

-- 管理员设置大屏当前拍品
CREATE OR REPLACE FUNCTION public.set_display_item(
    p_item_id UUID,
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
        RAISE EXCEPTION '只有管理员可以设置大屏当前拍品';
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
        RAISE EXCEPTION '只能把进行中的拍品设为当前拍品';
    END IF;

    UPDATE public.auction_items
    SET is_current = (id = p_item_id)
    WHERE is_current = true OR id = p_item_id;

    DELETE FROM public.app_settings WHERE key = 'display_hold_item';

    RETURN '大屏当前拍品已设为：' || v_name;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;

-- 新建拍品：没有当前拍品时自动成为当前；其余情况不抢当前
CREATE OR REPLACE FUNCTION public.create_auction_item(
    p_name TEXT,
    p_base INTEGER,
    p_start TIMESTAMPTZ,
    p_end TIMESTAMPTZ,
    p_is_blind BOOLEAN DEFAULT false,
    p_is_trial BOOLEAN DEFAULT false
)
RETURNS UUID AS $$
DECLARE
    v_id UUID;
    v_blind_no INTEGER;
    v_is_blind BOOLEAN := COALESCE(p_is_blind, false);
    v_is_trial BOOLEAN := COALESCE(p_is_trial, false);
    v_display_name TEXT;
    v_has_current BOOLEAN;
BEGIN
    IF p_name IS NULL OR length(trim(p_name)) = 0 THEN
        RAISE EXCEPTION '商品名称不能为空';
    END IF;
    IF p_base IS NULL OR p_base < 0 THEN
        RAISE EXCEPTION '起标积分无效';
    END IF;
    IF v_is_trial THEN
        v_is_blind := false;
    END IF;

    IF v_is_blind THEN
        v_blind_no := nextval('public.auction_blind_no_seq');
        v_display_name := '盲盒' || v_blind_no;
    ELSE
        v_display_name := trim(p_name);
    END IF;

    SELECT EXISTS(
        SELECT 1 FROM public.auction_items
        WHERE status = 'active' AND is_current = true
    ) INTO v_has_current;

    INSERT INTO public.auction_items(
        item_no, item_name, base_points, quantity, start_time, end_time,
        status, is_blind, blind_no, is_trial, is_current
    ) VALUES (
        'ITEM' || to_char(now(), 'YYMMDDHH24MISS') ||
            lpad(nextval('public.auction_item_no_seq')::text, 3, '0'),
        v_display_name,
        p_base,
        1,
        p_start,
        p_end,
        'active',
        v_is_blind,
        v_blind_no,
        v_is_trial,
        NOT v_has_current
    ) RETURNING id INTO v_id;

    INSERT INTO public.auction_item_secrets(item_id, real_name)
    VALUES (v_id, trim(p_name));

    IF NOT v_has_current THEN
        DELETE FROM public.app_settings WHERE key = 'display_hold_item';
    END IF;

    RETURN v_id;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;

-- 结标：取消当前标记，并记录"大屏停留在这件结果"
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
    SET is_current = false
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

-- 大屏当前拍品：停留结果 > 管理员指定 > 最早进行中 > 最近结标 > 下一件
CREATE OR REPLACE FUNCTION public.get_display_auction()
RETURNS JSONB AS $$
DECLARE
    v_row RECORD;
    v_mode TEXT;
    v_hold_id UUID;
BEGIN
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

    IF v_mode IS NULL THEN
        SELECT * INTO v_row
        FROM public.auction_items_public
        WHERE status = 'active' AND is_current = true
        ORDER BY created_at DESC
        LIMIT 1;

        IF FOUND THEN
            v_mode := 'active';
        ELSE
            SELECT * INTO v_row
            FROM public.auction_items_public
            WHERE status = 'active'
            ORDER BY created_at ASC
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
            'settled_at', v_row.settled_at,
            'is_current', v_row.is_current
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

-- 管理员商品列表：补充 is_current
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
    is_current BOOLEAN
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
        a.is_current
    FROM public.auction_items a
    LEFT JOIN public.auction_item_secrets s ON s.item_id = a.id
    ORDER BY a.created_at DESC;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER STABLE;
