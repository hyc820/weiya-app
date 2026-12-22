-- ============================================================
-- 2026-12-22 安全加固（核心层）
-- 背景：原实现所有 RPC 只凭客户端传入的 UUID 认定身份，
--       anon 可直接读 employees / auction_bids 等表，
--       导致任何人可枚举管理员、冒充他人、查看暗标报价。
-- 本次加固：
--   1) 会话令牌 sessions（登录后签发，后续请求经 x-session-token 头传递）
--   2) 管理口令 PIN（admin / gamemaster / display 角色登录必须输入）
--   3) 为全部敏感 RPC 套上模板外壳，校验「调用者 == 参数身份」或角色
--   4) 回收所有业务表的匿名读写权限，只保留 auction_items_public 视图
-- 幂等：可重复执行。
-- ============================================================

-- ---------- 0. 扩展 ----------
CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- ---------- 1. 会话表 ----------
CREATE TABLE IF NOT EXISTS public.sessions (
    token       TEXT PRIMARY KEY,
    employee_id UUID NOT NULL REFERENCES public.employees(id) ON DELETE CASCADE,
    created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
    last_seen_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    expires_at  TIMESTAMPTZ NOT NULL DEFAULT now() + INTERVAL '3 days'
);
CREATE INDEX IF NOT EXISTS idx_sessions_employee ON public.sessions(employee_id);
ALTER TABLE public.sessions ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.sessions FROM anon, authenticated;

-- ---------- 2. 安全设置表（管理口令散列） ----------
CREATE TABLE IF NOT EXISTS public.security_settings (
    key        TEXT PRIMARY KEY,
    value      JSONB NOT NULL,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
ALTER TABLE public.security_settings ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.security_settings FROM anon, authenticated;

ALTER TABLE public.employees ADD COLUMN IF NOT EXISTS pin_hash TEXT;
ALTER TABLE public.employees ADD COLUMN IF NOT EXISTS assigned_game TEXT;

-- ---------- 3. 会话辅助函数 ----------
CREATE OR REPLACE FUNCTION public._session_token()
RETURNS TEXT
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = public, extensions, pg_temp AS $$
DECLARE
    v_hdr TEXT;
BEGIN
    BEGIN
        v_hdr := current_setting('request.headers', true);
    EXCEPTION WHEN OTHERS THEN
        v_hdr := NULL;
    END;
    IF v_hdr IS NULL OR v_hdr = '' THEN
        RETURN NULL;
    END IF;
    RETURN NULLIF(btrim(v_hdr::jsonb ->> 'x-session-token'), '');
END;
$$;

CREATE OR REPLACE FUNCTION public._session_emp()
RETURNS UUID
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = public, extensions, pg_temp AS $$
DECLARE
    v_token TEXT;
    v_id UUID;
BEGIN
    v_token := public._session_token();
    IF v_token IS NULL THEN
        RETURN NULL;
    END IF;
    SELECT s.employee_id INTO v_id
    FROM public.sessions s
    WHERE s.token = v_token AND s.expires_at > now();
    RETURN v_id;
END;
$$;

CREATE OR REPLACE FUNCTION public._session_role()
RETURNS TEXT
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = public, extensions, pg_temp AS $$
DECLARE
    v_id UUID;
BEGIN
    v_id := public._session_emp();
    IF v_id IS NULL THEN
        RETURN NULL;
    END IF;
    RETURN (SELECT e.role FROM public.employees e WHERE e.id = v_id);
END;
$$;

-- 要求调用者已登录，且（若给出身份）等于该身份
CREATE OR REPLACE FUNCTION public._assert_self(p_employee_id UUID)
RETURNS UUID
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = public, extensions, pg_temp AS $$
DECLARE
    v_id UUID;
BEGIN
    v_id := public._session_emp();
    IF v_id IS NULL THEN
        RAISE EXCEPTION '登录已失效，请重新登录';
    END IF;
    IF p_employee_id IS NOT NULL AND p_employee_id <> v_id THEN
        RAISE EXCEPTION '身份校验失败：不能以他人身份操作';
    END IF;
    RETURN v_id;
END;
$$;

-- 要求调用者具备指定角色之一
CREATE OR REPLACE FUNCTION public._assert_role(p_roles TEXT[])
RETURNS UUID
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = public, extensions, pg_temp AS $$
DECLARE
    v_id UUID;
    v_role TEXT;
BEGIN
    -- 数据库内部调用（自动截标等）豁免
    IF COALESCE(current_setting('app.internal_call', true), '') = 'on' THEN
        RETURN public._session_emp();
    END IF;

    v_id := public._session_emp();
    IF v_id IS NULL THEN
        RAISE EXCEPTION '登录已失效，请重新登录';
    END IF;
    SELECT e.role INTO v_role FROM public.employees e WHERE e.id = v_id;
    IF v_role IS NULL OR NOT (v_role = ANY (p_roles)) THEN
        RAISE EXCEPTION '无权限执行该操作';
    END IF;
    RETURN v_id;
END;
$$;

-- 要求调用者具备指定角色，且传入的操作者身份就是本人
CREATE OR REPLACE FUNCTION public._assert_operator(p_operator_id UUID, p_roles TEXT[])
RETURNS UUID
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = public, extensions, pg_temp AS $$
DECLARE
    v_id UUID;
BEGIN
    v_id := public._assert_role(p_roles);
    IF COALESCE(current_setting('app.internal_call', true), '') = 'on' THEN
        RETURN v_id;
    END IF;
    IF p_operator_id IS NOT NULL AND p_operator_id <> v_id THEN
        RAISE EXCEPTION '身份校验失败：不能以他人身份操作';
    END IF;
    RETURN v_id;
END;
$$;

-- 本人，或具备指定角色（用于查看他人资料）
CREATE OR REPLACE FUNCTION public._assert_self_or(p_employee_id UUID, p_roles TEXT[])
RETURNS UUID
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = public, extensions, pg_temp AS $$
DECLARE
    v_id UUID;
    v_role TEXT;
BEGIN
    v_id := public._session_emp();
    IF v_id IS NULL THEN
        RAISE EXCEPTION '登录已失效，请重新登录';
    END IF;
    IF p_employee_id IS NULL OR p_employee_id = v_id THEN
        RETURN v_id;
    END IF;
    SELECT e.role INTO v_role FROM public.employees e WHERE e.id = v_id;
    IF v_role IS NULL OR NOT (v_role = ANY (p_roles)) THEN
        RAISE EXCEPTION '无权查看他人资料';
    END IF;
    RETURN v_id;
END;
$$;

REVOKE ALL ON FUNCTION public._session_token() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public._session_emp() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public._session_role() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public._assert_self(UUID) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public._assert_role(TEXT[]) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public._assert_operator(UUID, TEXT[]) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public._assert_self_or(UUID, TEXT[]) FROM PUBLIC, anon, authenticated;

-- ---------- 4. 管理口令 ----------
CREATE OR REPLACE FUNCTION public.init_security_pin(p_pin TEXT)
RETURNS TEXT
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public, extensions, pg_temp AS $$
DECLARE
    v_exist TEXT;
    v_hash TEXT;
BEGIN
    IF p_pin IS NULL OR length(btrim(p_pin)) < 4 THEN
        RAISE EXCEPTION '管理口令至少 4 位';
    END IF;
    SELECT s.value ->> 'hash' INTO v_exist
    FROM public.security_settings s WHERE s.key = 'admin_pin_hash';
    IF v_exist IS NOT NULL THEN
        RAISE EXCEPTION '管理口令已设置，如需修改请用 change_security_pin';
    END IF;
    v_hash := crypt(btrim(p_pin), gen_salt('bf', 10));
    INSERT INTO public.security_settings(key, value)
    VALUES ('admin_pin_hash', jsonb_build_object('hash', v_hash))
    ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now();
    RETURN '管理口令已初始化';
END;
$$;

-- 修改口令（需已登录管理员 + 旧口令）
CREATE OR REPLACE FUNCTION public.change_security_pin(p_old_pin TEXT, p_new_pin TEXT)
RETURNS TEXT
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public, extensions, pg_temp AS $$
DECLARE
    v_hash TEXT;
BEGIN
    PERFORM public._assert_role(ARRAY['admin']);
    SELECT s.value ->> 'hash' INTO v_hash
    FROM public.security_settings s WHERE s.key = 'admin_pin_hash';
    IF v_hash IS NULL THEN
        RAISE EXCEPTION '管理口令尚未初始化';
    END IF;
    IF crypt(btrim(COALESCE(p_old_pin, '')), v_hash) <> v_hash THEN
        RAISE EXCEPTION '原管理口令不正确';
    END IF;
    IF p_new_pin IS NULL OR length(btrim(p_new_pin)) < 4 THEN
        RAISE EXCEPTION '新口令至少 4 位';
    END IF;
    UPDATE public.security_settings
    SET value = jsonb_build_object('hash', crypt(btrim(p_new_pin), gen_salt('bf', 10))),
        updated_at = now()
    WHERE key = 'admin_pin_hash';
    RETURN '管理口令已更新';
END;
$$;

-- 仅供数据库 owner（SQL Editor）初始化，不对匿名开放
REVOKE ALL ON FUNCTION public.init_security_pin(TEXT) FROM PUBLIC, anon, authenticated;

-- ---------- 5. 登录：新增会话令牌 + 管理口令 ----------
DROP FUNCTION IF EXISTS public.login_employee(TEXT);
DROP FUNCTION IF EXISTS public.login_employee(TEXT, TEXT);
DROP FUNCTION IF EXISTS public.login_employee(TEXT, TEXT, TEXT);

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

    -- 签发会话令牌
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

-- 退出登录：作废当前令牌
CREATE OR REPLACE FUNCTION public.logout_session()
RETURNS TEXT
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public, extensions, pg_temp AS $$
DECLARE
    v_token TEXT;
BEGIN
    v_token := public._session_token();
    IF v_token IS NOT NULL THEN
        DELETE FROM public.sessions WHERE token = v_token;
    END IF;
    RETURN '已退出登录';
END;
$$;
GRANT EXECUTE ON FUNCTION public.logout_session() TO anon, authenticated;

-- ---------- 6. 自动截标：限制调用者，内部调用走豁免 ----------
CREATE OR REPLACE FUNCTION public.auto_settle_expired_auctions()
RETURNS JSONB AS $$
DECLARE
    v_row RECORD;
    v_count INTEGER := 0;
    v_msgs TEXT[] := '{}';
    v_msg TEXT;
BEGIN
    PERFORM public._assert_role(ARRAY['admin', 'display']);
    PERFORM set_config('app.internal_call', 'on', true);

    FOR v_row IN
        SELECT id
        FROM public.auction_items
        WHERE status = 'active'
          AND auto_settle = true
          AND end_time <= now()
        FOR UPDATE
    LOOP
        v_msg := public.settle_auction(v_row.id);
        v_count := v_count + 1;
        v_msgs := array_append(v_msgs, v_msg);
    END LOOP;

    PERFORM set_config('app.internal_call', 'off', true);

    RETURN jsonb_build_object(
        'settled_count', v_count,
        'messages', to_jsonb(v_msgs)
    );
END;
$$ LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public, extensions, pg_temp;

GRANT EXECUTE ON FUNCTION public.auto_settle_expired_auctions() TO anon, authenticated;

-- ---------- 7. 为敏感 RPC 套上身份校验外壳 ----------
-- 做法：把原函数重命名为 <name>__inner，再用同名外壳转调，
--      外壳只做身份校验，业务逻辑完全不变（不复制函数体，降低出错风险）。
DO $$
DECLARE
    c RECORD;
    r RECORD;
    v_call TEXT;
    v_guard TEXT;
    v_body TEXT;
BEGIN
    FOR c IN
        SELECT * FROM (VALUES
            -- 员工侧：必须是本人
            ('check_in',                    'emp_id',         NULL::TEXT[],  'self'),
            ('submit_bid',                  'emp_id',         NULL::TEXT[],  'self'),
            ('want_item',                   'p_employee_id',  NULL::TEXT[],  'self'),
            ('revoke_bid',                  'p_employee_id',  NULL::TEXT[],  'self'),
            ('get_my_bid_state',            'p_employee_id',  NULL::TEXT[],  'self'),
            ('get_my_deposits',             'p_employee_id',  NULL::TEXT[],  'self'),
            ('submit_game_score',           'p_employee_id',  NULL::TEXT[],  'self'),
            ('get_my_game_result',          'p_employee_id',  NULL::TEXT[],  'self'),
            ('heartbeat_game_lobby',        'p_employee_id',  NULL::TEXT[],  'self'),
            ('send_danmaku',                'p_employee_id',  NULL::TEXT[],  'self'),
            -- 本人或管理角色
            ('get_employee_profile',        'p_employee_id',  ARRAY['admin','gamemaster'], 'self_or'),
            ('get_auction_bid_detail',      'p_viewer_id',    ARRAY['admin'],              'self_or'),
            -- 无身份参数，按角色校验
            ('add_game_point',              NULL,             ARRAY['gamemaster','admin'], 'role'),
            ('adjust_points',               NULL,             ARRAY['admin'],              'role'),
            ('create_auction_item',         NULL,             ARRAY['admin'],              'role'),
            ('settle_auction',              NULL,             ARRAY['admin'],              'role'),
            ('refresh_ranking',             NULL,             ARRAY['admin'],              'role'),
            -- 管理侧：身份参数必须等于本人，且角色匹配
            ('set_bid_step',                'p_operator_id',  ARRAY['admin'],              'role'),
            ('reveal_auction_item',         'p_operator_id',  ARRAY['admin'],              'role'),
            ('set_auction_item_visibility', 'p_operator_id',  ARRAY['admin'],              'role'),
            ('set_employee_game',           'p_operator_id',  ARRAY['admin'],              'role'),
            ('update_auction_item_image',   'p_operator_id',  ARRAY['admin'],              'role'),
            ('delete_auction_item',         'p_operator_id',  ARRAY['admin'],              'role'),
            ('get_auction_items_admin',     'p_operator_id',  ARRAY['admin'],              'role'),
            ('get_auction_item_admin',      'p_operator_id',  ARRAY['admin'],              'role'),
            ('save_announcement',           'p_operator_id',  ARRAY['admin'],              'role'),
            ('delete_announcement',         'p_operator_id',  ARRAY['admin'],              'role'),
            ('import_employees',            'p_operator_id',  ARRAY['admin'],              'role'),
            ('create_game_session',         'p_operator_id',  ARRAY['admin'],              'role'),
            ('start_game_session',          'p_operator_id',  ARRAY['admin'],              'role'),
            ('end_game_session',            'p_operator_id',  ARRAY['admin'],              'role'),
            ('settle_game_session',         'p_operator_id',  ARRAY['admin'],              'role'),
            ('cancel_game_session',         'p_operator_id',  ARRAY['admin'],              'role'),
            ('delete_game_session',         'p_operator_id',  ARRAY['admin'],              'role'),
            ('get_game_sessions_admin',     'p_operator_id',  ARRAY['admin'],              'role'),
            ('set_brand_config',            'p_operator_id',  ARRAY['admin'],              'role'),
            ('start_auction_countdown',     'p_operator_id',  ARRAY['admin'],              'role'),
            ('cancel_auction_countdown',    'p_operator_id',  ARRAY['admin'],              'role'),
            ('set_display_item',            'p_operator_id',  ARRAY['admin'],              'role'),
            ('clear_display_item',          'p_operator_id',  ARRAY['admin'],              'role'),
            ('get_points_budget_stats',     'p_operator_id',  ARRAY['admin'],              'role'),
            ('set_points_budget',           'p_operator_id',  ARRAY['admin'],              'role'),
            ('get_activity_reset_preview',  'p_operator_id',  ARRAY['admin'],              'role'),
            ('reset_activity_data',         'p_operator_id',  ARRAY['admin'],              'role'),
            ('set_danmaku_config',          'p_operator_id',  ARRAY['admin'],              'role'),
            ('send_official_danmaku',       'p_operator_id',  ARRAY['admin'],              'role'),
            ('get_danmaku_admin',           'p_operator_id',  ARRAY['admin'],              'role'),
            ('delete_danmaku',              'p_operator_id',  ARRAY['admin'],              'role'),
            ('clear_danmaku',               'p_operator_id',  ARRAY['admin'],              'role'),
            ('get_danmaku_settings',        'p_operator_id',  ARRAY['admin'],              'role'),
            ('set_danmaku_blocked_words',   'p_operator_id',  ARRAY['admin'],              'role'),
            ('revoke_game_point',           'p_operator_id',  ARRAY['admin','gamemaster'], 'role'),
            ('set_display_mode',            'p_operator_id',  ARRAY['admin','display'],    'role'),
            ('set_danmaku_mode',            'p_operator_id',  ARRAY['admin','display'],    'role')
        ) AS t(fn, ident_arg, roles, kind)
    LOOP
        -- 已加固过则跳过（幂等）
        IF EXISTS (
            SELECT 1 FROM pg_proc p
            JOIN pg_namespace n ON n.oid = p.pronamespace
            WHERE n.nspname = 'public' AND p.proname = c.fn || '__inner'
        ) THEN
            CONTINUE;
        END IF;

        SELECT p.oid,
               pg_get_function_arguments(p.oid) AS args,
               pg_get_function_result(p.oid) AS ret,
               pg_get_function_identity_arguments(p.oid) AS idargs,
               p.proretset
        INTO r
        FROM pg_proc p
        JOIN pg_namespace n ON n.oid = p.pronamespace
        WHERE n.nspname = 'public' AND p.proname = c.fn
        LIMIT 1;

        IF NOT FOUND OR r.oid IS NULL THEN
            RAISE NOTICE '跳过（函数不存在）：%', c.fn;
            CONTINUE;
        END IF;
        -- 组装调用参数名
        SELECT string_agg(split_part(btrim(x), ' ', 1), ', ' ORDER BY ord)
        INTO v_call
        FROM unnest(string_to_array(r.args, ',')) WITH ORDINALITY AS u(x, ord);

        -- 组装身份校验语句
        IF c.kind = 'self' THEN
            v_guard := format('PERFORM public._assert_self(%I);', c.ident_arg);
        ELSIF c.kind = 'self_or' THEN
            v_guard := format('PERFORM public._assert_self_or(%I, %L::text[]);', c.ident_arg, c.roles);
        ELSIF c.ident_arg IS NULL THEN
            v_guard := format('PERFORM public._assert_role(%L::text[]);', c.roles);
        ELSE
            v_guard := format('PERFORM public._assert_operator(%I, %L::text[]);', c.ident_arg, c.roles);
        END IF;

        IF lower(btrim(r.ret)) = 'void' THEN
            v_body := format('PERFORM public.%I(%s);', c.fn || '__inner', v_call);
        ELSIF r.proretset THEN
            v_body := format('RETURN QUERY SELECT * FROM public.%I(%s);', c.fn || '__inner', v_call);
        ELSE
            v_body := format('RETURN public.%I(%s);', c.fn || '__inner', v_call);
        END IF;

        EXECUTE format('ALTER FUNCTION public.%I(%s) RENAME TO %I', c.fn, r.idargs, c.fn || '__inner');

        EXECUTE format(
            'CREATE FUNCTION public.%I(%s) RETURNS %s
             LANGUAGE plpgsql SECURITY DEFINER
             SET search_path = public, extensions, pg_temp AS $body$
             BEGIN
                 %s
                 %s
             END;
             $body$',
            c.fn, r.args, r.ret, v_guard, v_body
        );

        EXECUTE format('GRANT EXECUTE ON FUNCTION public.%I(%s) TO anon, authenticated', c.fn, r.idargs);
    END LOOP;
END $$;

-- ---------- 8. 收紧表权限：所有业务表对匿名关闭 ----------
DO $$
DECLARE
    t TEXT;
    v_tables TEXT[] := ARRAY[
        'employees', 'point_history', 'game_record',
        'auction_items', 'auction_bids', 'auction_bid_logs',
        'auction_winners', 'auction_deposits', 'auction_bid_revocations',
        'auction_item_secrets', 'announcements', 'system_logs',
        'app_settings', 'security_settings', 'sessions', 'danmaku',
        'game_sessions', 'game_scores', 'game_lobby_presence', 'keepalive_log'
    ];
BEGIN
    FOREACH t IN ARRAY v_tables LOOP
        IF EXISTS (SELECT 1 FROM information_schema.tables
                   WHERE table_schema = 'public' AND table_name = t) THEN
            EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
            EXECUTE format('REVOKE ALL ON TABLE public.%I FROM anon, authenticated', t);
        END IF;
    END LOOP;
END $$;

-- 仅保留对外视图可读（视图以定义者权限访问基表）
GRANT SELECT ON public.auction_items_public TO anon, authenticated;

NOTIFY pgrst, 'reload schema';
