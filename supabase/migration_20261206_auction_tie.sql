-- ============================================
-- 2026-12-06 大屏拍卖结算：同价并列提示
-- 规则：价格相同时，先出价者得标
-- 在 stats 中增加 tied_highest_count，供大屏显示并列人数
-- ============================================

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
            'tied_highest_count', (
                SELECT COUNT(*)
                FROM public.auction_bids b
                WHERE b.item_id = v_row.id
                  AND b.bid_points = (
                      SELECT MAX(x.bid_points)
                      FROM public.auction_bids x
                      WHERE x.item_id = v_row.id
                  )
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
