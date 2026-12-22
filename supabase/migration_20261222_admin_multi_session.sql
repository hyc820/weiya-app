-- ============================================================
-- 2026-12-22 会话策略调整：admin 允许多设备，其余角色严格单会话
-- 背景：管理员常需手机 + 电脑同时操作后台，严格单会话会互相踢下线。
-- 规则：
--   admin                          -> 允许多会话（新登录不清旧会话）
--   employee / gamemaster / display -> 严格单会话（新登录作废旧会话）
-- 依赖：migration_20261222_single_session.sql
-- 幂等：可重复执行。
-- ============================================================

CREATE OR REPLACE FUNCTION public.login_employee(
    p_employee_no TEXT,
    p_name TEXT DEFAULT NULL,
    p_pin TEXT DEFAULT NULL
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
    assigned_game TEXT,
    session_token TEXT
) AS $$
DECLARE
    v_emp public.employees%ROWTYPE;
    v_rank INTEGER;
    v_input_name TEXT;
    v_real_name TEXT;
    v_pin_hash TEXT;
    v_token TEXT;
BEGIN
    SELECT * INTO v_emp
    FROM public.employees e
    WHERE e.employee_no = upper(btrim(p_employee_no));

    IF NOT FOUND THEN
        RAISE EXCEPTION '工号不存在，请联系管理员';
    END IF;

    -- 姓名校验：忽略大小写、半角/全角空格
    v_input_name := translate(lower(btrim(COALESCE(p_name, ''))), ' 　', '');
    v_real_name := translate(lower(btrim(v_emp.name)), ' 　', '');
    IF v_input_name <> '' AND v_input_name <> v_real_name THEN
        RAISE EXCEPTION '姓名与工号不匹配，请重新输入';
    END IF;

    -- 管理类账号必须输入管理口令
    IF v_emp.role IN ('admin', 'gamemaster', 'display') THEN
        SELECT s.value ->> 'hash' INTO v_pin_hash
        FROM public.security_settings s WHERE s.key = 'admin_pin_hash';

        IF v_pin_hash IS NULL THEN
            RAISE EXCEPTION '管理口令尚未初始化，请先在数据库执行 init_security_pin';
        END IF;
        IF COALESCE(btrim(p_pin), '') = '' THEN
            RAISE EXCEPTION '请输入管理口令';
        END IF;
        IF crypt(btrim(p_pin), v_pin_hash) <> v_pin_hash THEN
            RAISE EXCEPTION '管理口令不正确';
        END IF;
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

    -- 会话清理：管理员保留多设备会话，其余角色只保留最新一次
    IF v_emp.role <> 'admin' THEN
        DELETE FROM public.sessions WHERE employee_id = v_emp.id;
    END IF;
    DELETE FROM public.sessions WHERE expires_at <= now();

    v_token := encode(gen_random_bytes(24), 'hex');
    INSERT INTO public.sessions(token, employee_id) VALUES (v_token, v_emp.id);

    RETURN QUERY
    SELECT v_emp.id, v_emp.employee_no, v_emp.name, v_emp.department, v_emp.role,
           v_emp.current_points, v_emp.locked_points, v_emp.has_checked_in, v_emp.check_in_time,
           v_rank, v_emp.assigned_game, v_token;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public, extensions, pg_temp;

GRANT EXECUTE ON FUNCTION public.login_employee(TEXT, TEXT, TEXT) TO anon, authenticated;

NOTIFY pgrst, 'reload schema';
