-- ============================================
-- 2026-12-07 修复：活动数据重置报错 21000 DELETE requires a WHERE clause
-- 原因：Supabase 安装的 safeupdate 扩展要求 DELETE 必须带 WHERE，
--       原函数中的 DELETE FROM table; 会被拒绝，导致重置失败。
-- 处理：5 条 DELETE 与 1 条 UPDATE 均补 WHERE true，并补回 6 项通关奖励标记
--       game_bonus_awarded 的清理。
-- 说明：只替换这一个函数，不改表结构、不清空任何数据；执行后仍需管理员在后台
--       输入「重置活动」才会真正清空。
-- 仅在 Supabase 控制台 SQL Editor 中手动执行一次。
-- ============================================

CREATE OR REPLACE FUNCTION public.reset_activity_data(
    p_operator_id UUID,
    p_confirm TEXT
)
RETURNS JSONB AS $$
DECLARE
    v_role TEXT;
    v_operator_name TEXT;
    v_result JSONB;
BEGIN
    SELECT role, name INTO v_role, v_operator_name
    FROM public.employees WHERE id = p_operator_id;

    IF COALESCE(v_role, '') <> 'admin' THEN
        RAISE EXCEPTION '只有管理员可以重置活动数据';
    END IF;
    IF p_confirm IS DISTINCT FROM '重置活动' THEN
        RAISE EXCEPTION '确认文字不正确，请输入「重置活动」';
    END IF;

    v_result := jsonb_build_object(
        'employees', (SELECT count(*) FROM public.employees),
        'checked_in', (SELECT count(*) FROM public.employees WHERE has_checked_in),
        'total_points', (SELECT COALESCE(SUM(current_points), 0) FROM public.employees WHERE role <> 'display'),
        'point_history', (SELECT count(*) FROM public.point_history),
        'game_record', (SELECT count(*) FROM public.game_record),
        'game_sessions', (SELECT count(*) FROM public.game_sessions),
        'game_scores', (SELECT count(*) FROM public.game_scores),
        'lobby_presence', (SELECT count(*) FROM public.game_lobby_presence),
        'auction_items', (SELECT count(*) FROM public.auction_items),
        'trial_items', (SELECT count(*) FROM public.auction_items WHERE is_trial),
        'auction_bids', (SELECT count(*) FROM public.auction_bids),
        'auction_bid_logs', (SELECT count(*) FROM public.auction_bid_logs),
        'auction_winners', (SELECT count(*) FROM public.auction_winners)
    );

    -- 清空活动数据（拍品删除会级联删除出价、出价流水、得标、盲盒秘密）
    DELETE FROM public.game_lobby_presence WHERE true;
    DELETE FROM public.game_sessions WHERE true;
    DELETE FROM public.game_record WHERE true;
    DELETE FROM public.point_history WHERE true;
    DELETE FROM public.auction_items WHERE true;

    UPDATE public.employees
    SET current_points = 0,
        locked_points = 0,
        rank_no = NULL,
        has_checked_in = false,
        check_in_time = NULL,
        game_bonus_awarded = false
    WHERE true;

    ALTER SEQUENCE IF EXISTS public.auction_blind_no_seq RESTART WITH 1;
    ALTER SEQUENCE IF EXISTS public.auction_item_no_seq RESTART WITH 1;

    INSERT INTO public.app_settings(key, value, updated_at)
    VALUES ('display_mode', jsonb_build_object('mode', 'idle'), now())
    ON CONFLICT (key) DO UPDATE
    SET value = EXCLUDED.value,
        updated_at = now();

    INSERT INTO public.system_logs(action, operator, target, detail)
    VALUES ('reset_activity', v_operator_name, '活动数据', v_result::text);

    RETURN v_result;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;
