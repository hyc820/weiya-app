-- ============================================================
-- 2026-12-22 安全加固（数据接口层）
-- 表权限收紧后，前端不再直连表，统一走下列安全 RPC。
-- 依赖：先执行 migration_20261222_security_core.sql
-- 幂等：可重复执行。
-- ============================================================

-- ---------- 1. 员工列表 / 单个员工（管理员、关主） ----------
CREATE OR REPLACE FUNCTION public.get_employees_list(p_operator_id UUID)
RETURNS TABLE(
    id UUID, employee_no TEXT, name TEXT, department TEXT, role TEXT,
    current_points INTEGER, locked_points INTEGER, rank_no INTEGER,
    has_checked_in BOOLEAN, check_in_time TIMESTAMPTZ, created_at TIMESTAMPTZ,
    assigned_game TEXT
) AS $$
BEGIN
    PERFORM public._assert_operator(p_operator_id, ARRAY['admin', 'gamemaster']);
    RETURN QUERY
    SELECT e.id, e.employee_no, e.name, e.department, e.role,
           e.current_points, e.locked_points, e.rank_no,
           e.has_checked_in, e.check_in_time, e.created_at, e.assigned_game
    FROM public.employees e
    ORDER BY e.current_points DESC, e.employee_no ASC;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public, extensions, pg_temp;
GRANT EXECUTE ON FUNCTION public.get_employees_list(UUID) TO anon, authenticated;

CREATE OR REPLACE FUNCTION public.get_employee_by_no(p_operator_id UUID, p_employee_no TEXT)
RETURNS TABLE(
    id UUID, employee_no TEXT, name TEXT, department TEXT, role TEXT,
    current_points INTEGER, locked_points INTEGER, rank_no INTEGER,
    has_checked_in BOOLEAN, check_in_time TIMESTAMPTZ, created_at TIMESTAMPTZ,
    assigned_game TEXT
) AS $$
BEGIN
    PERFORM public._assert_operator(p_operator_id, ARRAY['admin', 'gamemaster']);
    RETURN QUERY
    SELECT e.id, e.employee_no, e.name, e.department, e.role,
           e.current_points, e.locked_points, e.rank_no,
           e.has_checked_in, e.check_in_time, e.created_at, e.assigned_game
    FROM public.employees e
    WHERE e.employee_no = upper(btrim(p_employee_no))
    LIMIT 1;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public, extensions, pg_temp;
GRANT EXECUTE ON FUNCTION public.get_employee_by_no(UUID, TEXT) TO anon, authenticated;

CREATE OR REPLACE FUNCTION public.get_employee_by_id(p_operator_id UUID, p_employee_id UUID)
RETURNS TABLE(
    id UUID, employee_no TEXT, name TEXT, department TEXT, role TEXT,
    current_points INTEGER, locked_points INTEGER, rank_no INTEGER,
    has_checked_in BOOLEAN, check_in_time TIMESTAMPTZ, created_at TIMESTAMPTZ,
    assigned_game TEXT
) AS $$
BEGIN
    PERFORM public._assert_operator(p_operator_id, ARRAY['admin', 'gamemaster']);
    RETURN QUERY
    SELECT e.id, e.employee_no, e.name, e.department, e.role,
           e.current_points, e.locked_points, e.rank_no,
           e.has_checked_in, e.check_in_time, e.created_at, e.assigned_game
    FROM public.employees e
    WHERE e.id = p_employee_id
    LIMIT 1;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public, extensions, pg_temp;
GRANT EXECUTE ON FUNCTION public.get_employee_by_id(UUID, UUID) TO anon, authenticated;

-- ---------- 2. 积分记录 ----------
CREATE OR REPLACE FUNCTION public.get_point_history_list(p_operator_id UUID, p_limit INTEGER DEFAULT 1000)
RETURNS TABLE(
    id UUID, employee_id UUID, points INTEGER, point_type TEXT,
    reference TEXT, operator TEXT, remark TEXT, created_at TIMESTAMPTZ,
    emp_name TEXT, emp_no TEXT, emp_dept TEXT
) AS $$
BEGIN
    PERFORM public._assert_operator(p_operator_id, ARRAY['admin']);
    RETURN QUERY
    SELECT h.id, h.employee_id, h.points, h.point_type,
           h.reference, h.operator, h.remark, h.created_at,
           e.name, e.employee_no, e.department
    FROM public.point_history h
    LEFT JOIN public.employees e ON e.id = h.employee_id
    ORDER BY h.created_at DESC
    LIMIT LEAST(COALESCE(p_limit, 1000), 5000);
END;
$$ LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public, extensions, pg_temp;
GRANT EXECUTE ON FUNCTION public.get_point_history_list(UUID, INTEGER) TO anon, authenticated;

CREATE OR REPLACE FUNCTION public.get_my_point_history(p_limit INTEGER DEFAULT 500)
RETURNS TABLE(
    id UUID, employee_id UUID, points INTEGER, point_type TEXT,
    reference TEXT, operator TEXT, remark TEXT, created_at TIMESTAMPTZ
) AS $$
DECLARE
    v_me UUID;
BEGIN
    v_me := public._assert_self(NULL);
    RETURN QUERY
    SELECT h.id, h.employee_id, h.points, h.point_type,
           h.reference, h.operator, h.remark, h.created_at
    FROM public.point_history h
    WHERE h.employee_id = v_me
    ORDER BY h.created_at DESC
    LIMIT LEAST(COALESCE(p_limit, 500), 2000);
END;
$$ LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public, extensions, pg_temp;
GRANT EXECUTE ON FUNCTION public.get_my_point_history(INTEGER) TO anon, authenticated;

-- ---------- 3. 出价 ----------
CREATE OR REPLACE FUNCTION public.get_my_bids()
RETURNS TABLE(
    id UUID, item_id UUID, employee_id UUID, bid_points INTEGER,
    status TEXT, created_at TIMESTAMPTZ
) AS $$
DECLARE
    v_me UUID;
BEGIN
    v_me := public._assert_self(NULL);
    RETURN QUERY
    SELECT b.id, b.item_id, b.employee_id, b.bid_points, b.status, b.created_at
    FROM public.auction_bids b
    WHERE b.employee_id = v_me
    ORDER BY b.created_at DESC;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public, extensions, pg_temp;
GRANT EXECUTE ON FUNCTION public.get_my_bids() TO anon, authenticated;

CREATE OR REPLACE FUNCTION public.get_my_bid_for_item(p_item_id UUID)
RETURNS TABLE(
    id UUID, item_id UUID, employee_id UUID, bid_points INTEGER,
    status TEXT, created_at TIMESTAMPTZ
) AS $$
DECLARE
    v_me UUID;
BEGIN
    v_me := public._assert_self(NULL);
    RETURN QUERY
    SELECT b.id, b.item_id, b.employee_id, b.bid_points, b.status, b.created_at
    FROM public.auction_bids b
    WHERE b.item_id = p_item_id AND b.employee_id = v_me AND b.status = 'active'
    LIMIT 1;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public, extensions, pg_temp;
GRANT EXECUTE ON FUNCTION public.get_my_bid_for_item(UUID) TO anon, authenticated;

-- ---------- 4. 游戏记录 ----------
CREATE OR REPLACE FUNCTION public.get_my_game_records()
RETURNS TABLE(
    id UUID, employee_id UUID, game_name TEXT, points INTEGER,
    operator TEXT, created_at TIMESTAMPTZ
) AS $$
DECLARE
    v_me UUID;
BEGIN
    v_me := public._assert_self(NULL);
    RETURN QUERY
    SELECT g.id, g.employee_id, g.game_name, g.points, g.operator, g.created_at
    FROM public.game_record g
    WHERE g.employee_id = v_me
    ORDER BY g.created_at DESC;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public, extensions, pg_temp;
GRANT EXECUTE ON FUNCTION public.get_my_game_records() TO anon, authenticated;

CREATE OR REPLACE FUNCTION public.get_game_record_list(p_operator_id UUID, p_limit INTEGER DEFAULT 500)
RETURNS TABLE(
    id UUID, employee_id UUID, game_name TEXT, points INTEGER,
    operator TEXT, created_at TIMESTAMPTZ,
    emp_name TEXT, emp_no TEXT, emp_dept TEXT
) AS $$
BEGIN
    PERFORM public._assert_operator(p_operator_id, ARRAY['admin', 'gamemaster']);
    RETURN QUERY
    SELECT g.id, g.employee_id, g.game_name, g.points, g.operator, g.created_at,
           e.name, e.employee_no, e.department
    FROM public.game_record g
    LEFT JOIN public.employees e ON e.id = g.employee_id
    ORDER BY g.created_at DESC
    LIMIT LEAST(COALESCE(p_limit, 500), 2000);
END;
$$ LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public, extensions, pg_temp;
GRANT EXECUTE ON FUNCTION public.get_game_record_list(UUID, INTEGER) TO anon, authenticated;

CREATE OR REPLACE FUNCTION public.get_game_record_by_employee(p_operator_id UUID, p_employee_id UUID)
RETURNS TABLE(
    id UUID, employee_id UUID, game_name TEXT, points INTEGER,
    operator TEXT, created_at TIMESTAMPTZ
) AS $$
BEGIN
    PERFORM public._assert_operator(p_operator_id, ARRAY['admin', 'gamemaster']);
    RETURN QUERY
    SELECT g.id, g.employee_id, g.game_name, g.points, g.operator, g.created_at
    FROM public.game_record g
    WHERE g.employee_id = p_employee_id
    ORDER BY g.created_at DESC;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public, extensions, pg_temp;
GRANT EXECUTE ON FUNCTION public.get_game_record_by_employee(UUID, UUID) TO anon, authenticated;

-- ---------- 5. 活动公告 ----------
CREATE OR REPLACE FUNCTION public.get_announcements_admin(p_operator_id UUID)
RETURNS TABLE(
    id UUID, title TEXT, content TEXT, sort_order INTEGER,
    is_active BOOLEAN, created_at TIMESTAMPTZ
) AS $$
BEGIN
    PERFORM public._assert_operator(p_operator_id, ARRAY['admin']);
    RETURN QUERY
    SELECT a.id, a.title, a.content, a.sort_order, a.is_active, a.created_at
    FROM public.announcements a
    ORDER BY a.sort_order ASC, a.created_at ASC;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public, extensions, pg_temp;
GRANT EXECUTE ON FUNCTION public.get_announcements_admin(UUID) TO anon, authenticated;

CREATE OR REPLACE FUNCTION public.get_announcements_public()
RETURNS TABLE(
    id UUID, title TEXT, content TEXT, sort_order INTEGER,
    is_active BOOLEAN, created_at TIMESTAMPTZ
) AS $$
BEGIN
    RETURN QUERY
    SELECT a.id, a.title, a.content, a.sort_order, a.is_active, a.created_at
    FROM public.announcements a
    WHERE a.is_active = true
    ORDER BY a.sort_order ASC, a.created_at DESC;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public, extensions, pg_temp;
GRANT EXECUTE ON FUNCTION public.get_announcements_public() TO anon, authenticated;

NOTIFY pgrst, 'reload schema';
