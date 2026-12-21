-- ============================================
-- 2026-12-21 修正结标：恢复「大屏停留得标结果」+ 试拍产生得标者
-- 背景：上一版 migration_20261221_trial_winner.sql 只替换了 settle_auction 的
--       试拍分支，遗漏了原版中的「记录 display_hold_item / 取消 is_current /
--       关闭 auto_settle / 写入 settled_at」等关键步骤，
--       导致结标后大屏不再停留得标结果（直接跳下一件或显示等待上架），
--       settled_at 也为空。
-- 处理：用完整版 settle_auction 整体覆盖，恢复上述逻辑，并保留试拍产生得标者。
-- 执行：在 Supabase 控制台 SQL Editor 中手动执行一次（幂等，可重复执行）。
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

    -- 取消当前标记、关闭自动截标，并记录“大屏停留在这件结果”
    UPDATE public.auction_items
    SET is_current = false,
        auto_settle = false
    WHERE id = itm_id;

    INSERT INTO public.app_settings(key, value, updated_at)
    VALUES ('display_hold_item', jsonb_build_object('item_id', itm_id), now())
    ON CONFLICT (key) DO UPDATE
    SET value = EXCLUDED.value,
        updated_at = now();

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

        UPDATE public.auction_items
        SET status = 'settled', settled_at = now()
        WHERE id = itm_id;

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

-- ============================================
-- 附：修复之前被错误版本结标的存量数据
-- 1) 回填 settled_at（用最近一次出价时间兜底，避免“已结标”列表排序错乱）
-- 2) 清除已结标拍品上残留的 is_current
-- ============================================
UPDATE public.auction_items a
SET settled_at = COALESCE(
    (SELECT MAX(l.created_at) FROM public.auction_bid_logs l WHERE l.item_id = a.id),
    a.end_time,
    a.created_at,
    now()
)
WHERE a.status = 'settled' AND a.settled_at IS NULL;

UPDATE public.auction_items
SET is_current = false
WHERE status = 'settled' AND is_current = true;
