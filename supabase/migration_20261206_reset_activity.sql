-- ============================================
-- 2026-12-06 活动数据重置
-- 用途：试玩/彩排结束后，正式活动开始前清空测试数据
-- 保留：员工名单与角色、活动公告、积分预算上限
-- 清空：员工积分/签到、积分流水、闯关记录、热场游戏、拍品/出价/得标
-- 仅管理员可调用，且必须输入确认文字「重置活动」
-- ============================================

CREATE OR REPLACE FUNCTION public.get_activity_reset_preview(p_operator_id UUID)
RETURNS JSONB AS $$
DECLARE
    v_role TEXT;
BEGIN
    SELECT role INTO v_role FROM public.employees WHERE id = p_operator_id;
    IF COALESCE(v_role, '') <> 'admin' THEN
        RAISE EXCEPTION '只有管理员可以查看活动数据统计';
    END IF;

    RETURN jsonb_build_object(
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
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public STABLE;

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

    -- 先记录清空前的数量，用于返回和审计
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
    DELETE FROM public.game_lobby_presence;
    DELETE FROM public.game_sessions;
    DELETE FROM public.game_record;
    DELETE FROM public.point_history;
    DELETE FROM public.auction_items;

    -- 全员积分、冻结积分、排名、签到状态归零
    UPDATE public.employees
    SET current_points = 0,
        locked_points = 0,
        rank_no = NULL,
        has_checked_in = false,
        check_in_time = NULL;

    -- 拍品编号、盲盒编号从 1 重新开始
    ALTER SEQUENCE IF EXISTS public.auction_blind_no_seq RESTART WITH 1;
    ALTER SEQUENCE IF EXISTS public.auction_item_no_seq RESTART WITH 1;

    -- 大屏回到待机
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
