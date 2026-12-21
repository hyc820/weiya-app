-- ============================================
-- 2026-12-21 试拍结标：与正式拍卖一致产生「得标者」
-- 现象：试拍(is_trial)结标后不显示得标者，观感与正式拍卖不一致。
-- 处理：试拍结标时同样按「价高者得、同价先出价者得」确定得标者，
--       写入 auction_winners（仅用于展示），但积分不实际扣除——
--       所有冻结积分（含得标者）一律原路退回。
-- 执行：在 Supabase 控制台 SQL Editor 中手动执行一次，无需重新部署前端。
-- ============================================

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

    -- 试拍：与正式拍卖一样产生得标者（用于展示），但积分不实际扣除
    IF v_is_trial THEN
        SELECT employee_id, bid_points INTO v_winner_id, v_win_pts
        FROM public.auction_bids
        WHERE item_id = itm_id AND status = 'active'
        ORDER BY bid_points DESC, created_at ASC
        LIMIT 1;

        IF v_winner_id IS NOT NULL THEN
            UPDATE public.auction_bids
            SET status = 'won'
            WHERE item_id = itm_id AND employee_id = v_winner_id;

            INSERT INTO public.auction_winners(item_id, employee_id, win_points)
            VALUES (itm_id, v_winner_id, v_win_pts);
        END IF;

        UPDATE public.auction_bids
        SET status = 'lost'
        WHERE item_id = itm_id AND status = 'active';

        -- 释放全部冻结积分（试拍不扣分，得标者同样退回）
        UPDATE public.employees e
        SET locked_points = GREATEST(e.locked_points - sub.pts, 0)
        FROM (
            SELECT employee_id, SUM(bid_points) AS pts
            FROM public.auction_bids
            WHERE item_id = itm_id AND status IN ('won', 'lost')
            GROUP BY employee_id
        ) sub
        WHERE e.id = sub.employee_id;

        UPDATE public.auction_items SET status = 'settled' WHERE id = itm_id;

        IF v_winner_id IS NOT NULL THEN
            SELECT name INTO v_name FROM public.employees WHERE id = v_winner_id;
            RETURN '试拍结束，得标者：' || v_name || '，出价：' || v_win_pts || '分（积分已退回，不扣分）';
        END IF;
        RETURN '试拍结束：无人出价（积分已退回）';
    END IF;

    -- 正式拍卖：同分取最早提交
    SELECT employee_id, bid_points INTO v_winner_id, v_win_pts
    FROM public.auction_bids
    WHERE item_id = itm_id AND status = 'active'
    ORDER BY bid_points DESC, created_at ASC
    LIMIT 1;

    IF v_winner_id IS NULL THEN
        UPDATE public.auction_items SET status = 'settled' WHERE id = itm_id;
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

    UPDATE public.auction_items SET status = 'settled' WHERE id = itm_id;

    RETURN '结标完成，得标者：' || v_name || '，出价：' || v_win_pts || '分';
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;
