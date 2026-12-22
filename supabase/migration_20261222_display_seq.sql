-- ============================================
-- 2026-12-22 大屏 get_display_auction 返回「序号」seq
-- 背景：拍品新增序号后，员工端/管理员端已显示序号，但大屏还看不到。
-- 处理：get_display_auction 的 item JSON 补上 seq 字段（从 auction_items_public 视图读取，
--       该视图已含 seq）。返回类型仍为 JSONB，CREATE OR REPLACE 即可，无需 DROP。
-- 执行：在 Supabase 控制台 SQL Editor 手动执行一次（幂等，可重复执行）。
-- ============================================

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
            'is_current', v_row.is_current,
            'seq', v_row.seq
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
