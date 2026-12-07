-- ============================================
-- 2026-12-08 签到流水文案：报到 → 签到奖励
-- 1) 历史流水（point_type = 'checkin'）的 reference 统一改为「签到奖励」
-- 2) 登录函数继续首次 +200，但流水 reference 写「签到奖励」
-- 只影响文案，不动积分、排名、其它功能
-- 仅在 Supabase 控制台 SQL Editor 中手动执行一次。
-- ============================================

UPDATE public.point_history
SET reference = '签到奖励'
WHERE point_type = 'checkin' AND reference = '报到';

CREATE OR REPLACE FUNCTION public.login_employee(p_employee_no TEXT)
RETURNS TABLE(
    id UUID,
    employee_no TEXT,
    name TEXT,
    department TEXT,
    role TEXT,
    current_points INTEGER,
    locked_points INTEGER,
    has_checked_in BOOLEAN,
    check_in_time TIMESTAMPTZ,
    rank_no INTEGER
) AS $$
DECLARE
    v_emp public.employees%ROWTYPE;
    v_rank INTEGER;
BEGIN
    SELECT * INTO v_emp
    FROM public.employees e
    WHERE e.employee_no = upper(trim(p_employee_no));

    IF NOT FOUND THEN
        RAISE EXCEPTION '工号不存在，请联系管理员';
    END IF;

    IF v_emp.role <> 'display' AND NOT v_emp.has_checked_in THEN
        UPDATE public.employees
        SET has_checked_in = true,
            check_in_time = now(),
            current_points = public.employees.current_points + 200
        WHERE public.employees.id = v_emp.id AND public.employees.has_checked_in = false;

        IF FOUND THEN
            INSERT INTO public.point_history(employee_id, points, point_type, reference, operator)
            VALUES (v_emp.id, 200, 'checkin', '签到奖励', '系统');
        END IF;

        SELECT * INTO v_emp FROM public.employees e2 WHERE e2.id = v_emp.id;
    END IF;

    IF v_emp.role = 'display' THEN
        v_rank := NULL;
    ELSE
        SELECT COUNT(*) + 1 INTO v_rank
        FROM public.employees e3
        WHERE e3.role <> 'display' AND e3.current_points > v_emp.current_points;
    END IF;

    RETURN QUERY
    SELECT v_emp.id, v_emp.employee_no, v_emp.name, v_emp.department, v_emp.role,
           v_emp.current_points, v_emp.locked_points, v_emp.has_checked_in, v_emp.check_in_time,
           v_rank;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;
