-- ============================================
-- 2026-12-06 闯关游戏改版
-- 1) 新 6 项游戏、不同档位积分
-- 2) 6 项各完成 2 次后，额外奖励 10 分（仅一次）
-- 3) 重置活动数据时同步清空通关奖励标记
-- ============================================

ALTER TABLE public.employees
    ADD COLUMN IF NOT EXISTS game_bonus_awarded BOOLEAN NOT NULL DEFAULT false;

DROP FUNCTION IF EXISTS public.add_game_point(UUID, TEXT, INTEGER, TEXT);

CREATE OR REPLACE FUNCTION public.add_game_point(
    emp_id UUID,
    game TEXT,
    pts INTEGER,
    operator_name TEXT
)
RETURNS TABLE(
    current_pts INTEGER,
    available_pts INTEGER,
    attempts INTEGER,
    bonus_points INTEGER
) AS $$
DECLARE
    v_attempts INTEGER;
    v_completed_games INTEGER;
    v_bonus_points INTEGER := 0;
    v_bonus_awarded BOOLEAN := false;
BEGIN
    IF pts NOT IN (10, 20, 25) THEN
        RAISE EXCEPTION '无效的闯关积分：%', pts;
    END IF;

    SELECT COUNT(*) INTO v_attempts
    FROM public.game_record
    WHERE employee_id = emp_id AND game_name = game;

    IF v_attempts >= 2 THEN
        RAISE EXCEPTION '该员工已完成此游戏 2 次，不可重复加分';
    END IF;

    INSERT INTO public.game_record(employee_id, game_name, points, operator, attempt_no)
    VALUES (emp_id, game, pts, operator_name, v_attempts + 1);

    UPDATE public.employees
    SET current_points = current_points + pts
    WHERE id = emp_id;

    INSERT INTO public.point_history(employee_id, points, point_type, reference, operator, remark)
    VALUES (emp_id, pts, 'game', game, operator_name, '第 ' || (v_attempts + 1) || ' 次');

    -- 6 个指定游戏都完成 2 次后，额外奖励 10 分，且只奖励一次
    SELECT COUNT(*) INTO v_completed_games
    FROM (
        SELECT game_name
        FROM public.game_record
        WHERE employee_id = emp_id
          AND game_name IN ('投壶', '瓶安无事', '人体计时器', '海盗桶', '幸运大转盘', '双人传乒乓球')
        GROUP BY game_name
        HAVING COUNT(*) >= 2
    ) t;

    IF v_completed_games >= 6 THEN
        SELECT game_bonus_awarded INTO v_bonus_awarded
        FROM public.employees
        WHERE id = emp_id;

        IF NOT COALESCE(v_bonus_awarded, false) THEN
            UPDATE public.employees
            SET current_points = current_points + 10,
                game_bonus_awarded = true
            WHERE id = emp_id;

            INSERT INTO public.point_history(employee_id, points, point_type, reference, operator, remark)
            VALUES (emp_id, 10, 'game_bonus', '游戏通关奖励', operator_name, '6 个游戏均完成 2 次');

            v_bonus_points := 10;
        END IF;
    END IF;

    RETURN QUERY
    SELECT e.current_points, (e.current_points - e.locked_points), v_attempts + 1, v_bonus_points
    FROM public.employees e
    WHERE e.id = emp_id;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;

-- 重置活动数据时，同步清空通关奖励标记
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

    DELETE FROM public.game_lobby_presence;
    DELETE FROM public.game_sessions;
    DELETE FROM public.game_record;
    DELETE FROM public.point_history;
    DELETE FROM public.auction_items;

    UPDATE public.employees
    SET current_points = 0,
        locked_points = 0,
        rank_no = NULL,
        has_checked_in = false,
        check_in_time = NULL,
        game_bonus_awarded = false;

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
