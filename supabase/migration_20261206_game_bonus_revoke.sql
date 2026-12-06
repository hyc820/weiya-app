-- ============================================
-- 2026-12-06 撤销游戏记录时回退通关奖励
-- 规则：
-- 1) 仍保留：管理员不限；关主仅限本人 10 分钟内
-- 2) 若该员工已获得 6 项全通关奖励，撤销其中一项后不再满足条件，
--    同步扣回 10 分通关奖励，并清除 game_bonus_awarded 标记
-- 3) 员工重新完成全部 6 项后，可再次获得通关奖励
-- ============================================

CREATE OR REPLACE FUNCTION public.revoke_game_point(
    p_game_record_id UUID,
    p_operator_id UUID
)
RETURNS TEXT AS $$
DECLARE
    v_emp_id UUID;
    v_game TEXT;
    v_points INTEGER;
    v_record_operator TEXT;
    v_created TIMESTAMPTZ;
    v_role TEXT;
    v_operator_name TEXT;
    v_current INTEGER;
    v_locked INTEGER;
    v_emp_name TEXT;
    v_bonus_awarded BOOLEAN := false;
    v_bonus_points INTEGER := 0;
    v_remaining_completed INTEGER := 0;
BEGIN
    SELECT employee_id, game_name, points, operator, created_at
    INTO v_emp_id, v_game, v_points, v_record_operator, v_created
    FROM public.game_record WHERE id = p_game_record_id;

    IF v_emp_id IS NULL THEN
        RAISE EXCEPTION '该加分记录不存在或已被撤销';
    END IF;

    SELECT role, name INTO v_role, v_operator_name
    FROM public.employees WHERE id = p_operator_id;

    IF COALESCE(v_role, '') = 'admin' THEN
        NULL; -- 管理员不限
    ELSIF v_role = 'gamemaster' THEN
        IF v_record_operator IS DISTINCT FROM v_operator_name THEN
            RAISE EXCEPTION '只能撤销自己操作的加分';
        END IF;
        IF v_created < now() - interval '10 minutes' THEN
            RAISE EXCEPTION '超过 10 分钟，请联系管理员撤销';
        END IF;
    ELSE
        RAISE EXCEPTION '没有撤销加分的权限';
    END IF;

    SELECT current_points, locked_points, name, game_bonus_awarded
    INTO v_current, v_locked, v_emp_name, v_bonus_awarded
    FROM public.employees WHERE id = v_emp_id FOR UPDATE;

    -- 撤销这条记录后，6 个指定游戏里还剩几个仍是 2 次完成
    SELECT COUNT(*) INTO v_remaining_completed
    FROM (
        SELECT game_name
        FROM public.game_record
        WHERE employee_id = v_emp_id
          AND id <> p_game_record_id
          AND game_name IN ('投壶', '瓶安无事', '人体计时器', '海盗桶', '幸运大转盘', '双人传乒乓球')
        GROUP BY game_name
        HAVING COUNT(*) >= 2
    ) t;

    -- 已发通关奖励，且撤销的是 6 项之一、撤销后不再全完成 => 回退 10 分
    IF COALESCE(v_bonus_awarded, false)
       AND v_game IN ('投壶', '瓶安无事', '人体计时器', '海盗桶', '幸运大转盘', '双人传乒乓球')
       AND v_remaining_completed < 6 THEN
        v_bonus_points := 10;
    END IF;

    -- 扣回后可用积分不能为负（含通关奖励回退）
    IF (v_current - v_points - v_bonus_points) < v_locked THEN
        RAISE EXCEPTION '该员工积分已被竞标冻结或已使用，无法撤销（含通关奖励回退），请联系管理员手动调整';
    END IF;

    UPDATE public.employees
    SET current_points = current_points - v_points - v_bonus_points,
        game_bonus_awarded = CASE
            WHEN v_bonus_points > 0 THEN false
            ELSE game_bonus_awarded
        END
    WHERE id = v_emp_id;

    DELETE FROM public.game_record WHERE id = p_game_record_id;

    INSERT INTO public.point_history(employee_id, points, point_type, reference, operator, remark)
    VALUES (v_emp_id, -v_points, 'game_revoke', v_game, v_operator_name,
            '撤销游戏加分（原操作人：' || v_record_operator || '）');

    IF v_bonus_points > 0 THEN
        INSERT INTO public.point_history(employee_id, points, point_type, reference, operator, remark)
        VALUES (v_emp_id, -v_bonus_points, 'game_revoke', '游戏通关奖励', v_operator_name,
                '撤销游戏记录，自动回退通关奖励');
    END IF;

    RETURN '已撤销「' || v_game || '」加分 ' || v_points || ' 分' ||
           CASE WHEN v_bonus_points > 0 THEN '，并回退通关奖励 ' || v_bonus_points || ' 分' ELSE '' END ||
           '，' || v_emp_name || ' 可重新参与该项目';
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;
