-- ============================================
-- 2026-12-16 登录改为「工号 + 姓名」
-- 1) login_employee 新增 p_name 参数，姓名做精确校验
--    比较时忽略大小写、普通空格与全角空格，避免现场输入法差异导致登不上
-- 2) 保留 assigned_game 字段，以及展示账号不签到、不排名的既有规则
-- 3) 老版本前端（只传工号）仍可登录，避免员工手机缓存旧页面被锁在门外
-- 需在 Supabase 控制台 SQL Editor 中手动执行
-- ============================================

DROP FUNCTION IF EXISTS public.login_employee(TEXT);
DROP FUNCTION IF EXISTS public.login_employee(TEXT, TEXT);

CREATE OR REPLACE FUNCTION public.login_employee(
    p_employee_no TEXT,
    p_name TEXT DEFAULT NULL
)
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
    rank_no INTEGER,
    assigned_game TEXT
) AS $$
DECLARE
    v_emp public.employees%ROWTYPE;
    v_rank INTEGER;
    v_input_name TEXT;
    v_real_name TEXT;
BEGIN
    SELECT * INTO v_emp
    FROM public.employees e
    WHERE e.employee_no = upper(trim(p_employee_no));

    IF NOT FOUND THEN
        RAISE EXCEPTION '工号不存在，请联系管理员';
    END IF;

    -- 姓名校验：去掉空格/全角空格后比较，忽略大小写
    v_input_name := translate(lower(trim(COALESCE(p_name, ''))), ' 　', '');
    v_real_name := translate(lower(trim(v_emp.name)), ' 　', '');
    IF v_input_name <> '' AND v_input_name <> v_real_name THEN
        RAISE EXCEPTION '姓名与工号不匹配，请重新输入';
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
           v_rank, v_emp.assigned_game;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;
