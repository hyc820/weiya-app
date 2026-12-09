-- 出价详情：实时出价列表与「出价总次数」排除已撤销的出价
-- 背景：撤销出价会删除 auction_bids 中的有效出价，但 auction_bid_logs 仍保留流水，
--       原函数直接汇总流水，导致管理员在竞拍期间仍能看到已撤销的出价，并把它计入总次数。
-- 处理：流水时间早于（或等于）本人对该拍品撤销时间的记录视为已撤销，从列表与次数中排除；
--       撤销后重新出价产生的新流水不受影响。
-- 执行方式：在 Supabase SQL Editor 中执行一次。

CREATE OR REPLACE FUNCTION public.get_auction_bid_detail(
    p_item_id UUID,
    p_viewer_id UUID
)
RETURNS JSONB AS $$
DECLARE
    v_status TEXT;
    v_role TEXT;
BEGIN
    SELECT status INTO v_status FROM public.auction_items WHERE id = p_item_id;
    IF v_status IS NULL THEN
        RAISE EXCEPTION '商品不存在';
    END IF;

    SELECT role INTO v_role FROM public.employees WHERE id = p_viewer_id;
    IF v_status <> 'settled' AND COALESCE(v_role, '') <> 'admin' THEN
        RAISE EXCEPTION '结标后才能查看出价详情';
    END IF;

    RETURN jsonb_build_object(
        'item_id', p_item_id,
        'status', v_status,
        'bidder_count', (
            SELECT COUNT(DISTINCT b.employee_id)
            FROM public.auction_bids b WHERE b.item_id = p_item_id
        ),
        'bid_count', (
            SELECT COUNT(*)
            FROM public.auction_bid_logs l
            WHERE l.item_id = p_item_id
              AND NOT EXISTS (
                  SELECT 1
                  FROM public.auction_bid_revocations r
                  WHERE r.item_id = l.item_id
                    AND r.employee_id = l.employee_id
                    AND l.created_at <= r.revoked_at
              )
        ),
        'highest_bid', (
            SELECT MAX(b.bid_points)
            FROM public.auction_bids b WHERE b.item_id = p_item_id
        ),
        'highest_bidders', COALESCE((
            SELECT jsonb_agg(jsonb_build_object(
                'employee_no', e.employee_no,
                'name', e.name,
                'department', e.department,
                'bid_points', b.bid_points,
                'created_at', b.created_at
            ) ORDER BY b.created_at ASC)
            FROM public.auction_bids b
            JOIN public.employees e ON e.id = b.employee_id
            WHERE b.item_id = p_item_id
              AND b.bid_points = (
                  SELECT MAX(x.bid_points)
                  FROM public.auction_bids x WHERE x.item_id = p_item_id
              )
        ), '[]'::jsonb),
        'winner', (
            SELECT jsonb_build_object(
                'employee_no', e.employee_no,
                'name', e.name,
                'department', e.department,
                'win_points', w.win_points,
                'settled_at', w.settled_at
            )
            FROM public.auction_winners w
            JOIN public.employees e ON e.id = w.employee_id
            WHERE w.item_id = p_item_id
            ORDER BY w.settled_at DESC
            LIMIT 1
        ),
        'bids', COALESCE((
            SELECT jsonb_agg(jsonb_build_object(
                'employee_no', e.employee_no,
                'name', e.name,
                'department', e.department,
                'bid_points', l.bid_points,
                'created_at', l.created_at
            ) ORDER BY l.created_at DESC, l.bid_points DESC)
            FROM public.auction_bid_logs l
            JOIN public.employees e ON e.id = l.employee_id
            WHERE l.item_id = p_item_id
              AND NOT EXISTS (
                  SELECT 1
                  FROM public.auction_bid_revocations r
                  WHERE r.item_id = l.item_id
                    AND r.employee_id = l.employee_id
                    AND l.created_at <= r.revoked_at
              )
        ), '[]'::jsonb)
    );
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;
