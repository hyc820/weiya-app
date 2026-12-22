-- ============================================
-- 2026-12-22 拍品「想要人数」：列表/大屏显示有多少人点想要
-- 处理：
--   1) auction_items_public 视图加 want_count（每件品想要人数）；
--   2) get_auction_items_admin 返回 want_count；
--   3) get_display_auction 返回 want_count（大屏显示氛围）。
-- 执行：在 Supabase 控制台 SQL Editor 手动执行一次（幂等，可重复执行）。
-- ============================================

-- ============ 1. 对外视图：加 want_count ============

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
    a.seq,
    a.deposit,
    (SELECT COUNT(*)::INTEGER FROM public.auction_deposits d WHERE d.item_id = a.id) AS want_count
FROM public.auction_items a
LEFT JOIN public.auction_item_secrets s ON s.item_id = a.id;

GRANT SELECT ON public.auction_items_public TO anon, authenticated;

-- ============ 2. 管理员商品列表：加 want_count ============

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
    seq INTEGER,
    deposit INTEGER,
    want_count INTEGER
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
        a.seq,
        a.deposit,
        (SELECT COUNT(*)::INTEGER FROM public.auction_deposits d WHERE d.item_id = a.id) AS want_count
    FROM public.auction_items a
    LEFT JOIN public.auction_item_secrets s ON s.item_id = a.id
    ORDER BY a.seq NULLS LAST, a.created_at DESC;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER STABLE;

-- ============ 3. 大屏：item 加 want_count ============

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
            'is_current', v_row.is_current,
            'seq', v_row.seq,
            'deposit', v_row.deposit,
            'want_count', v_row.want_count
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
