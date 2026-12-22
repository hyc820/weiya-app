-- ============================================================
-- 2026-12-22 单设备登录 + 管理员强制下线
-- 1) 同一账号只保留一个有效会话：新登录即让旧会话失效
-- 2) 管理员可踢出指定员工的登录态（用于缓存卡死、账号被他人误登）
-- 3) 员工列表返回在线状态，便于管理员识别
-- 依赖：先执行 migration_20261222_security_core.sql
-- 幂等：可重复执行。
-- ============================================================

-- ---------- 1. 登录：同一账号只保留最新会话 ----------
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

    -- 单设备登录：作废该员工此前所有会话，只保留本次
    DELETE FROM public.sessions WHERE employee_id = v_emp.id;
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

-- ---------- 2. 管理员强制指定员工下线 ----------
CREATE OR REPLACE FUNCTION public.kick_employee_sessions(p_operator_id UUID, p_employee_id UUID)
RETURNS TEXT AS $$
DECLARE
    v_name TEXT;
    v_count INTEGER;
BEGIN
    PERFORM public._assert_operator(p_operator_id, ARRAY['admin']);

    SELECT e.name INTO v_name FROM public.employees e WHERE e.id = p_employee_id;
    IF v_name IS NULL THEN
        RAISE EXCEPTION '员工不存在';
    END IF;

    DELETE FROM public.sessions WHERE employee_id = p_employee_id;
    GET DIAGNOSTICS v_count = ROW_COUNT;

    RETURN format('已强制 %s 退出登录（清除 %s 个会话）', v_name, v_count);
END;
$$ LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public, extensions, pg_temp;

GRANT EXECUTE ON FUNCTION public.kick_employee_sessions(UUID, UUID) TO anon, authenticated;

-- ---------- 3. 管理员一键清空全部登录态 ----------
CREATE OR REPLACE FUNCTION public.kick_all_sessions(p_operator_id UUID)
RETURNS TEXT AS $$
DECLARE
    v_count INTEGER;
BEGIN
    PERFORM public._assert_operator(p_operator_id, ARRAY['admin']);

    DELETE FROM public.sessions WHERE employee_id <> p_operator_id;
    GET DIAGNOSTICS v_count = ROW_COUNT;

    RETURN format('已清空其余员工登录态（%s 个会话），管理员本人保持在线', v_count);
END;
$$ LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public, extensions, pg_temp;

GRANT EXECUTE ON FUNCTION public.kick_all_sessions(UUID) TO anon, authenticated;

-- ---------- 4. 员工列表返回在线状态 ----------
DROP FUNCTION IF EXISTS public.get_employees_list(UUID);

CREATE OR REPLACE FUNCTION public.get_employees_list(p_operator_id UUID)
RETURNS TABLE(
    id UUID, employee_no TEXT, name TEXT, department TEXT, role TEXT,
    current_points INTEGER, locked_points INTEGER, rank_no INTEGER,
    has_checked_in BOOLEAN, check_in_time TIMESTAMPTZ, created_at TIMESTAMPTZ,
    assigned_game TEXT, is_online BOOLEAN, session_count INTEGER
) AS $$
BEGIN
    PERFORM public._assert_operator(p_operator_id, ARRAY['admin', 'gamemaster']);
    RETURN QUERY
    SELECT e.id, e.employee_no, e.name, e.department, e.role,
           e.current_points, e.locked_points, e.rank_no,
           e.has_checked_in, e.check_in_time, e.created_at, e.assigned_game,
           EXISTS (
               SELECT 1 FROM public.sessions s
               WHERE s.employee_id = e.id AND s.expires_at > now()
           ) AS is_online,
           (
               SELECT COUNT(*)::INTEGER FROM public.sessions s
               WHERE s.employee_id = e.id AND s.expires_at > now()
           ) AS session_count
    FROM public.employees e
    ORDER BY e.current_points DESC, e.employee_no ASC;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public, extensions, pg_temp;

GRANT EXECUTE ON FUNCTION public.get_employees_list(UUID) TO anon, authenticated;

NOTIFY pgrst, 'reload schema';
