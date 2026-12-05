-- ============================================
-- 2026-12-05 尾牙功能升级
-- 1) 现场闯关游戏：每项每人可参加 2 次
-- 2) 试拍商品：结标退回冻结积分，不扣分、不产生得标者
-- 3) 积分预算：管理员设置发放上限，实时查看已发放/剩余
-- 4) 展示账号：display 角色，登录后进入 /display 大屏
-- 5) 游戏等待人数：waiting 阶段统计已进入页面的员工
-- 6) 商品列表最新在前
-- ============================================

CREATE EXTENSION IF NOT EXISTS "uuid-ossp";

-- ============================================
-- 1. 闯关游戏：每人每项最多 2 次
-- ============================================
ALTER TABLE public.game_record
    ADD COLUMN IF NOT EXISTS attempt_no INTEGER NOT NULL DEFAULT 1;

ALTER TABLE public.game_record
    DROP CONSTRAINT IF EXISTS game_record_employee_id_game_name_key;

DROP INDEX IF EXISTS public.uniq_game_attempt;
CREATE UNIQUE INDEX IF NOT EXISTS uniq_game_attempt
    ON public.game_record(employee_id, game_name, attempt_no);

DROP FUNCTION IF EXISTS public.add_game_point(UUID, TEXT, INTEGER, TEXT);

CREATE OR REPLACE FUNCTION public.add_game_point(
    emp_id UUID,
    game TEXT,
    pts INTEGER,
    operator_name TEXT
)
RETURNS TABLE(current_pts INTEGER, available_pts INTEGER, attempts INTEGER) AS $$
DECLARE
    v_attempts INTEGER;
BEGIN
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

    RETURN QUERY
    SELECT current_points, (current_points - locked_points), v_attempts + 1
    FROM public.employees WHERE id = emp_id;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;

-- ============================================
-- 2. 试拍商品
-- ============================================
ALTER TABLE public.auction_items
    ADD COLUMN IF NOT EXISTS is_trial BOOLEAN NOT NULL DEFAULT false;

CREATE OR REPLACE VIEW public.auction_items_public AS
SELECT
    a.id,
    a.item_no,
    CASE
        WHEN a.is_blind AND a.status <> 'settled' THEN '盲盒' || a.blind_no
        WHEN a.is_blind THEN '盲盒' || a.blind_no || '-' || s.real_name
        ELSE a.item_name
    END AS item_name,
    CASE
        WHEN a.is_blind AND a.status <> 'settled' THEN NULL
        WHEN a.is_blind THEN s.real_image_url
        ELSE a.image_url
    END AS image_url,
    CASE
        WHEN a.is_blind AND a.status <> 'settled' THEN NULL
        WHEN a.is_blind THEN s.real_description
        ELSE a.description
    END AS description,
    a.base_points,
    a.quantity,
    a.start_time,
    a.end_time,
    a.status,
    a.created_at,
    a.is_blind,
    a.blind_no,
    a.is_trial
FROM public.auction_items a
LEFT JOIN public.auction_item_secrets s ON s.item_id = a.id;

GRANT SELECT ON public.auction_items_public TO anon, authenticated;

DROP FUNCTION IF EXISTS public.create_auction_item(TEXT, INTEGER, TIMESTAMPTZ, TIMESTAMPTZ, BOOLEAN);

CREATE OR REPLACE FUNCTION public.create_auction_item(
    p_name TEXT,
    p_base INTEGER,
    p_start TIMESTAMPTZ,
    p_end TIMESTAMPTZ,
    p_is_blind BOOLEAN DEFAULT false,
    p_is_trial BOOLEAN DEFAULT false
)
RETURNS UUID AS $$
DECLARE
    v_id UUID;
    v_blind_no INTEGER;
    v_is_blind BOOLEAN := COALESCE(p_is_blind, false);
    v_is_trial BOOLEAN := COALESCE(p_is_trial, false);
    v_display_name TEXT;
BEGIN
    IF p_name IS NULL OR length(trim(p_name)) = 0 THEN
        RAISE EXCEPTION '商品名称不能为空';
    END IF;
    IF p_base IS NULL OR p_base < 0 THEN
        RAISE EXCEPTION '起标积分无效';
    END IF;
    IF v_is_trial THEN
        v_is_blind := false;
    END IF;

    IF v_is_blind THEN
        v_blind_no := nextval('public.auction_blind_no_seq');
        v_display_name := '盲盒' || v_blind_no;
    ELSE
        v_display_name := trim(p_name);
    END IF;

    INSERT INTO public.auction_items(
        item_no, item_name, base_points, quantity, start_time, end_time,
        status, is_blind, blind_no, is_trial
    ) VALUES (
        'ITEM' || to_char(now(), 'YYMMDDHH24MISS') ||
            lpad(nextval('public.auction_item_no_seq')::text, 3, '0'),
        v_display_name,
        p_base,
        1,
        p_start,
        p_end,
        'active',
        v_is_blind,
        v_blind_no,
        v_is_trial
    ) RETURNING id INTO v_id;

    INSERT INTO public.auction_item_secrets(item_id, real_name)
    VALUES (v_id, trim(p_name));

    RETURN v_id;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;

-- ============================================
-- 3. 结标：试拍直接退回全部冻结积分
-- ============================================
CREATE OR REPLACE FUNCTION public.settle_auction(itm_id UUID)
RETURNS TEXT AS $$
DECLARE
    v_winner_id UUID;
    v_win_pts INTEGER;
    v_name TEXT;
    v_is_trial BOOLEAN;
BEGIN
    SELECT is_trial INTO v_is_trial
    FROM public.auction_items
    WHERE id = itm_id AND status = 'active';

    IF NOT FOUND THEN
        RETURN '该商品无需结标';
    END IF;

    -- 试拍：释放全部冻结积分，不扣分、不写得标记录
    IF v_is_trial THEN
        UPDATE public.employees e
        SET locked_points = GREATEST(e.locked_points - sub.pts, 0)
        FROM (
            SELECT employee_id, SUM(bid_points) AS pts
            FROM public.auction_bids
            WHERE item_id = itm_id AND status = 'active'
            GROUP BY employee_id
        ) sub
        WHERE e.id = sub.employee_id;

        UPDATE public.auction_bids SET status = 'lost' WHERE item_id = itm_id;
        UPDATE public.auction_items SET status = 'settled' WHERE id = itm_id;
        RETURN '试拍结束：冻结积分已原路退回（不扣分、不产生得标者）';
    END IF;

    -- 正式拍卖：同分取最早提交
    SELECT employee_id, bid_points INTO v_winner_id, v_win_pts
    FROM public.auction_bids
    WHERE item_id = itm_id AND status = 'active'
    ORDER BY bid_points DESC, created_at ASC
    LIMIT 1;

    IF v_winner_id IS NULL THEN
        UPDATE public.auction_items SET status = 'settled' WHERE id = itm_id;
        RETURN '流标（无人出价）';
    END IF;

    UPDATE public.auction_bids
    SET status = 'won'
    WHERE item_id = itm_id AND employee_id = v_winner_id;

    UPDATE public.auction_bids
    SET status = 'lost'
    WHERE item_id = itm_id AND employee_id != v_winner_id;

    UPDATE public.employees
    SET current_points = current_points - v_win_pts,
        locked_points = locked_points - v_win_pts
    WHERE id = v_winner_id;

    SELECT name INTO v_name FROM public.employees WHERE id = v_winner_id;
    INSERT INTO public.point_history(employee_id, points, point_type, reference, operator)
    VALUES (v_winner_id, -v_win_pts, 'auction',
            (SELECT COALESCE(s.real_name, a.item_name)
             FROM public.auction_items a
             LEFT JOIN public.auction_item_secrets s ON s.item_id = a.id
             WHERE a.id = itm_id), '系统');

    INSERT INTO public.auction_winners(item_id, employee_id, win_points)
    VALUES (itm_id, v_winner_id, v_win_pts);

    UPDATE public.employees e
    SET locked_points = e.locked_points - b.bid_points
    FROM public.auction_bids b
    WHERE b.item_id = itm_id
      AND b.status = 'lost'
      AND e.id = b.employee_id;

    UPDATE public.auction_items SET status = 'settled' WHERE id = itm_id;

    RETURN '结标完成，得标者：' || v_name || '，出价：' || v_win_pts || '分';
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;

-- ============================================
-- 4. 出价详情补充试拍标记
-- ============================================
CREATE OR REPLACE FUNCTION public.get_auction_bid_detail(
    p_item_id UUID,
    p_viewer_id UUID
)
RETURNS JSONB AS $$
DECLARE
    v_status TEXT;
    v_is_trial BOOLEAN;
    v_role TEXT;
BEGIN
    SELECT status, is_trial INTO v_status, v_is_trial
    FROM public.auction_items WHERE id = p_item_id;
    IF v_status IS NULL THEN
        RAISE EXCEPTION '商品不存在';
    END IF;

    SELECT role INTO v_role FROM public.employees WHERE id = p_viewer_id;
    IF v_status <> 'settled' AND COALESCE(v_role, '') <> 'admin' THEN
        RAISE EXCEPTION '结标后才能查看出价详情';
    END IF;

    RETURN jsonb_build_object(
        'item_id', p_item_id,
        'status', v_status,
        'is_trial', COALESCE(v_is_trial, false),
        'bidder_count', (
            SELECT COUNT(DISTINCT b.employee_id)
            FROM public.auction_bids b WHERE b.item_id = p_item_id
        ),
        'bid_count', (
            SELECT COUNT(*)
            FROM public.auction_bid_logs l WHERE l.item_id = p_item_id
        ),
        'highest_bid', (
            SELECT MAX(b.bid_points)
            FROM public.auction_bids b WHERE b.item_id = p_item_id
        ),
        'highest_bidders', COALESCE((
            SELECT jsonb_agg(jsonb_build_object(
                'employee_no', e.employee_no,
                'name', e.name,
                'department', e.department,
                'bid_points', b.bid_points,
                'created_at', b.created_at
            ) ORDER BY b.created_at ASC)
            FROM public.auction_bids b
            JOIN public.employees e ON e.id = b.employee_id
            WHERE b.item_id = p_item_id
              AND b.bid_points = (
                  SELECT MAX(x.bid_points)
                  FROM public.auction_bids x WHERE x.item_id = p_item_id
              )
        ), '[]'::jsonb),
        'winner', (
            SELECT jsonb_build_object(
                'employee_no', e.employee_no,
                'name', e.name,
                'department', e.department,
                'win_points', w.win_points,
                'settled_at', w.settled_at
            )
            FROM public.auction_winners w
            JOIN public.employees e ON e.id = w.employee_id
            WHERE w.item_id = p_item_id
            ORDER BY w.settled_at DESC
            LIMIT 1
        ),
        'bids', COALESCE((
            SELECT jsonb_agg(jsonb_build_object(
                'employee_no', e.employee_no,
                'name', e.name,
                'department', e.department,
                'bid_points', l.bid_points,
                'created_at', l.created_at
            ) ORDER BY l.created_at DESC, l.bid_points DESC)
            FROM public.auction_bid_logs l
            JOIN public.employees e ON e.id = l.employee_id
            WHERE l.item_id = p_item_id
        ), '[]'::jsonb)
    );
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;

-- ============================================
-- 5. 管理员商品列表：补充试拍标记，最新在前
-- ============================================
DROP FUNCTION IF EXISTS public.get_auction_items_admin(UUID);

CREATE OR REPLACE FUNCTION public.get_auction_items_admin(p_operator_id UUID)
RETURNS TABLE(
    id UUID,
    item_no TEXT,
    item_name TEXT,
    image_url TEXT,
    description TEXT,
    base_points INTEGER,
    quantity INTEGER,
    start_time TIMESTAMPTZ,
    end_time TIMESTAMPTZ,
    status TEXT,
    created_at TIMESTAMPTZ,
    is_blind BOOLEAN,
    blind_no INTEGER,
    is_trial BOOLEAN
) AS $$
BEGIN
    IF COALESCE((SELECT e.role FROM public.employees e WHERE e.id = p_operator_id), '') <> 'admin' THEN
        RAISE EXCEPTION '只有管理员可以查看商品真实信息';
    END IF;

    RETURN QUERY
    SELECT
        a.id,
        a.item_no,
        COALESCE(s.real_name, a.item_name),
        COALESCE(s.real_image_url, a.image_url),
        COALESCE(s.real_description, a.description),
        a.base_points,
        a.quantity,
        a.start_time,
        a.end_time,
        a.status,
        a.created_at,
        a.is_blind,
        a.blind_no,
        a.is_trial
    FROM public.auction_items a
    LEFT JOIN public.auction_item_secrets s ON s.item_id = a.id
    ORDER BY a.created_at DESC;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER STABLE;

DROP FUNCTION IF EXISTS public.get_auction_item_admin(UUID, UUID);

CREATE OR REPLACE FUNCTION public.get_auction_item_admin(
    p_item_id UUID,
    p_operator_id UUID
)
RETURNS TABLE(
    id UUID,
    item_no TEXT,
    item_name TEXT,
    image_url TEXT,
    description TEXT,
    base_points INTEGER,
    quantity INTEGER,
    start_time TIMESTAMPTZ,
    end_time TIMESTAMPTZ,
    status TEXT,
    created_at TIMESTAMPTZ,
    is_blind BOOLEAN,
    blind_no INTEGER,
    is_trial BOOLEAN
) AS $$
BEGIN
    IF COALESCE((SELECT e.role FROM public.employees e WHERE e.id = p_operator_id), '') <> 'admin' THEN
        RAISE EXCEPTION '只有管理员可以查看商品真实信息';
    END IF;

    RETURN QUERY
    SELECT
        a.id,
        a.item_no,
        COALESCE(s.real_name, a.item_name),
        COALESCE(s.real_image_url, a.image_url),
        COALESCE(s.real_description, a.description),
        a.base_points,
        a.quantity,
        a.start_time,
        a.end_time,
        a.status,
        a.created_at,
        a.is_blind,
        a.blind_no,
        a.is_trial
    FROM public.auction_items a
    LEFT JOIN public.auction_item_secrets s ON s.item_id = a.id
    WHERE a.id = p_item_id;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER STABLE;

-- ============================================
-- 6. 出价函数：展示账号不能出价
-- ============================================
CREATE OR REPLACE FUNCTION public.submit_bid(
    emp_id UUID,
    itm_id UUID,
    bid_pts INTEGER
)
RETURNS TABLE(current_pts INTEGER, locked_pts INTEGER, available_pts INTEGER) AS $$
DECLARE
    v_current INTEGER;
    v_locked INTEGER;
    v_base INTEGER;
    v_status TEXT;
    v_old_bid INTEGER;
    v_total_locked INTEGER;
    v_role TEXT;
BEGIN
    SELECT role INTO v_role FROM public.employees WHERE id = emp_id;
    IF COALESCE(v_role, '') = 'display' THEN
        RAISE EXCEPTION '展示账号不能参与竞拍';
    END IF;

    SELECT status, base_points INTO v_status, v_base
    FROM public.auction_items WHERE id = itm_id;

    IF v_status IS NULL THEN
        RAISE EXCEPTION '商品不存在';
    END IF;
    IF v_status != 'active' THEN
        RAISE EXCEPTION '该商品竞标未开始或已结束';
    END IF;
    IF bid_pts < v_base THEN
        RAISE EXCEPTION '出价不可低于起标分 %', v_base;
    END IF;

    SELECT current_points, locked_points INTO v_current, v_locked
    FROM public.employees WHERE id = emp_id FOR UPDATE;

    SELECT bid_points INTO v_old_bid
    FROM public.auction_bids
    WHERE item_id = itm_id AND employee_id = emp_id AND status = 'active';

    IF v_old_bid IS NOT NULL AND bid_pts <= v_old_bid THEN
        RAISE EXCEPTION '出价只能上调：当前出价 % 分，新出价须高于此金额', v_old_bid;
    END IF;

    v_total_locked := v_locked - COALESCE(v_old_bid, 0) + bid_pts;

    IF (v_current - v_total_locked) < 0 THEN
        RAISE EXCEPTION '积分不足，可用积分：%', (v_current - v_locked);
    END IF;

    IF v_old_bid IS NOT NULL THEN
        UPDATE public.auction_bids
        SET bid_points = bid_pts, created_at = now()
        WHERE item_id = itm_id AND employee_id = emp_id AND status = 'active';
    ELSE
        INSERT INTO public.auction_bids(item_id, employee_id, bid_points)
        VALUES (itm_id, emp_id, bid_pts);
    END IF;

    INSERT INTO public.auction_bid_logs(item_id, employee_id, bid_points)
    VALUES (itm_id, emp_id, bid_pts);

    UPDATE public.employees
    SET locked_points = v_total_locked
    WHERE id = emp_id;

    RETURN QUERY
    SELECT current_points, locked_points, (current_points - locked_points)
    FROM public.employees WHERE id = emp_id;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;

-- ============================================
-- 7. 展示账号：登录不领报到积分、不参与排名
-- ============================================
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
            current_points = public.employees.current_points + 100
        WHERE public.employees.id = v_emp.id AND public.employees.has_checked_in = false;

        IF FOUND THEN
            INSERT INTO public.point_history(employee_id, points, point_type, reference, operator)
            VALUES (v_emp.id, 100, 'checkin', '报到', '系统');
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

CREATE OR REPLACE FUNCTION public.get_employee_profile(p_employee_id UUID)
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
    SELECT * INTO v_emp FROM public.employees e WHERE e.id = p_employee_id;
    IF NOT FOUND THEN
        RAISE EXCEPTION '员工不存在';
    END IF;

    IF v_emp.role = 'display' THEN
        v_rank := NULL;
    ELSE
        SELECT COUNT(*) + 1 INTO v_rank
        FROM public.employees e2
        WHERE e2.role <> 'display' AND e2.current_points > v_emp.current_points;
    END IF;

    RETURN QUERY
    SELECT v_emp.id, v_emp.employee_no, v_emp.name, v_emp.department, v_emp.role,
           v_emp.current_points, v_emp.locked_points, v_emp.has_checked_in, v_emp.check_in_time,
           v_rank;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;

CREATE OR REPLACE FUNCTION public.import_employees(
    p_rows JSONB,
    p_operator_id UUID
)
RETURNS TEXT AS $$
DECLARE
    v_role TEXT;
    v_row JSONB;
    v_idx INTEGER := 0;
    v_no TEXT;
    v_name TEXT;
    v_dept TEXT;
    v_row_role TEXT;
    v_inserted INTEGER := 0;
    v_updated INTEGER := 0;
    v_exists BOOLEAN;
BEGIN
    SELECT e.role INTO v_role FROM public.employees e WHERE e.id = p_operator_id;
    IF COALESCE(v_role, '') <> 'admin' THEN
        RAISE EXCEPTION '只有管理员可以导入员工名单';
    END IF;

    IF p_rows IS NULL OR jsonb_array_length(p_rows) = 0 THEN
        RAISE EXCEPTION '没有可导入的数据';
    END IF;
    IF jsonb_array_length(p_rows) > 2000 THEN
        RAISE EXCEPTION '单次最多导入 2000 人';
    END IF;

    FOR v_row IN SELECT * FROM jsonb_array_elements(p_rows)
    LOOP
        v_idx := v_idx + 1;
        v_no := upper(trim(COALESCE(v_row->>'employee_no', '')));
        v_name := trim(COALESCE(v_row->>'name', ''));
        v_dept := trim(COALESCE(v_row->>'department', ''));
        v_row_role := lower(trim(COALESCE(v_row->>'role', 'employee')));

        IF v_no = '' OR v_name = '' THEN
            RAISE EXCEPTION '第 % 行：工号或姓名为空', v_idx;
        END IF;
        IF v_row_role NOT IN ('admin', 'gamemaster', 'employee', 'display') THEN
            RAISE EXCEPTION '第 % 行：角色「%」无效', v_idx, v_row_role;
        END IF;

        SELECT EXISTS(SELECT 1 FROM public.employees e WHERE e.employee_no = v_no) INTO v_exists;

        INSERT INTO public.employees(employee_no, name, department, role)
        VALUES (v_no, v_name, v_dept, v_row_role)
        ON CONFLICT (employee_no) DO UPDATE
        SET name = EXCLUDED.name,
            department = EXCLUDED.department,
            role = EXCLUDED.role;

        IF v_exists THEN
            v_updated := v_updated + 1;
        ELSE
            v_inserted := v_inserted + 1;
        END IF;
    END LOOP;

    RETURN '导入完成：新增 ' || v_inserted || ' 人，更新 ' || v_updated || ' 人';
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;

-- 默认展示账号（首次执行时创建；已存在则不覆盖）
INSERT INTO public.employees(employee_no, name, department, role, current_points)
VALUES ('DISPLAY01', '现场大屏', '展示', 'display', 0)
ON CONFLICT (employee_no) DO NOTHING;

-- ============================================
-- 8. 积分预算
-- ============================================
CREATE TABLE IF NOT EXISTS public.app_settings (
    key TEXT PRIMARY KEY,
    value JSONB NOT NULL DEFAULT '{}'::jsonb,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
ALTER TABLE public.app_settings ENABLE ROW LEVEL SECURITY;

CREATE OR REPLACE FUNCTION public.get_points_budget_stats(p_operator_id UUID)
RETURNS JSONB AS $$
DECLARE
    v_role TEXT;
    v_budget INTEGER := 0;
    v_issued BIGINT := 0;
    v_deducted BIGINT := 0;
    v_auction BIGINT := 0;
    v_revoked BIGINT := 0;
    v_holdings BIGINT := 0;
    v_locked BIGINT := 0;
    v_players BIGINT := 0;
BEGIN
    SELECT role INTO v_role FROM public.employees WHERE id = p_operator_id;
    IF COALESCE(v_role, '') <> 'admin' THEN
        RAISE EXCEPTION '只有管理员可以查看积分预算';
    END IF;

    SELECT COALESCE((value->>'budget')::int, 0) INTO v_budget
    FROM public.app_settings WHERE key = 'points_budget';

    SELECT
        COALESCE(SUM(points) FILTER (WHERE points > 0), 0),
        COALESCE(-SUM(points) FILTER (WHERE points < 0), 0),
        COALESCE(-SUM(points) FILTER (WHERE points < 0 AND point_type = 'auction'), 0),
        COALESCE(-SUM(points) FILTER (WHERE points < 0 AND point_type = 'game_revoke'), 0)
    INTO v_issued, v_deducted, v_auction, v_revoked
    FROM public.point_history;

    SELECT
        COALESCE(SUM(current_points), 0),
        COALESCE(SUM(locked_points), 0),
        COUNT(*)
    INTO v_holdings, v_locked, v_players
    FROM public.employees
    WHERE role <> 'display';

    RETURN jsonb_build_object(
        'budget', COALESCE(v_budget, 0),
        'issued', v_issued,
        'deducted', v_deducted,
        'auction_spent', v_auction,
        'revoked', v_revoked,
        'holdings', v_holdings,
        'locked', v_locked,
        'remaining', COALESCE(v_budget, 0) - v_issued,
        'players', v_players
    );
END;
$$ LANGUAGE plpgsql SECURITY DEFINER STABLE;

CREATE OR REPLACE FUNCTION public.set_points_budget(
    p_operator_id UUID,
    p_budget INTEGER
)
RETURNS JSONB AS $$
DECLARE
    v_role TEXT;
BEGIN
    SELECT role INTO v_role FROM public.employees WHERE id = p_operator_id;
    IF COALESCE(v_role, '') <> 'admin' THEN
        RAISE EXCEPTION '只有管理员可以设置积分预算';
    END IF;
    IF p_budget IS NULL OR p_budget < 0 THEN
        RAISE EXCEPTION '预算上限需为不小于 0 的整数';
    END IF;

    INSERT INTO public.app_settings(key, value, updated_at)
    VALUES ('points_budget', jsonb_build_object('budget', p_budget), now())
    ON CONFLICT (key) DO UPDATE
    SET value = EXCLUDED.value,
        updated_at = now();

    RETURN jsonb_build_object('budget', p_budget);
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;

-- ============================================
-- 9. 游戏等待人数（waiting 阶段）
-- ============================================
CREATE TABLE IF NOT EXISTS public.game_lobby_presence (
    session_id UUID NOT NULL REFERENCES public.game_sessions(id) ON DELETE CASCADE,
    employee_id UUID NOT NULL REFERENCES public.employees(id) ON DELETE CASCADE,
    last_seen TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (session_id, employee_id)
);
CREATE INDEX IF NOT EXISTS idx_game_lobby_seen
    ON public.game_lobby_presence(session_id, last_seen DESC);
ALTER TABLE public.game_lobby_presence ENABLE ROW LEVEL SECURITY;

CREATE OR REPLACE FUNCTION public.heartbeat_game_lobby(
    p_session_id UUID,
    p_employee_id UUID
)
RETURNS INTEGER AS $$
DECLARE
    v_status TEXT;
    v_role TEXT;
    v_count INTEGER;
BEGIN
    SELECT status INTO v_status FROM public.game_sessions WHERE id = p_session_id;
    IF v_status IS NULL THEN
        RAISE EXCEPTION '比赛不存在';
    END IF;

    SELECT role INTO v_role FROM public.employees WHERE id = p_employee_id;
    IF COALESCE(v_role, '') = 'display' THEN
        SELECT COUNT(*) INTO v_count
        FROM public.game_lobby_presence p
        JOIN public.employees e ON e.id = p.employee_id
        WHERE p.session_id = p_session_id
          AND p.last_seen > now() - interval '30 seconds'
          AND e.role <> 'display';
        RETURN v_count;
    END IF;

    INSERT INTO public.game_lobby_presence(session_id, employee_id, last_seen)
    VALUES (p_session_id, p_employee_id, now())
    ON CONFLICT (session_id, employee_id) DO UPDATE
    SET last_seen = now();

    SELECT COUNT(*) INTO v_count
    FROM public.game_lobby_presence p
    JOIN public.employees e ON e.id = p.employee_id
    WHERE p.session_id = p_session_id
      AND p.last_seen > now() - interval '30 seconds'
      AND e.role <> 'display';

    RETURN v_count;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;

CREATE OR REPLACE FUNCTION public.get_game_lobby_count(p_session_id UUID)
RETURNS INTEGER AS $$
DECLARE
    v_count INTEGER;
BEGIN
    SELECT COUNT(*) INTO v_count
    FROM public.game_lobby_presence p
    JOIN public.employees e ON e.id = p.employee_id
    WHERE p.session_id = p_session_id
      AND p.last_seen > now() - interval '30 seconds'
      AND e.role <> 'display';
    RETURN v_count;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER STABLE;

-- ============================================
-- 10. 展示大屏：当前/下一件拍品 + 实时出价统计
-- ============================================
CREATE OR REPLACE FUNCTION public.get_display_auction()
RETURNS JSONB AS $$
DECLARE
    v_row RECORD;
    v_mode TEXT;
BEGIN
    SELECT * INTO v_row
    FROM public.auction_items_public
    WHERE status = 'active'
    ORDER BY created_at DESC
    LIMIT 1;

    IF FOUND THEN
        v_mode := 'active';
    ELSE
        SELECT * INTO v_row
        FROM public.auction_items_public
        WHERE status = 'pending'
        ORDER BY start_time ASC, created_at ASC
        LIMIT 1;

        IF FOUND THEN
            v_mode := 'next';
        ELSE
            SELECT * INTO v_row
            FROM public.auction_items_public
            WHERE status = 'settled'
            ORDER BY end_time DESC, created_at DESC
            LIMIT 1;

            IF FOUND THEN
                v_mode := 'settled';
            ELSE
                v_mode := 'none';
            END IF;
        END IF;
    END IF;

    IF v_mode = 'none' THEN
        RETURN jsonb_build_object('mode', 'none');
    END IF;

    RETURN jsonb_build_object(
        'mode', v_mode,
        'item', jsonb_build_object(
            'id', v_row.id,
            'item_no', v_row.item_no,
            'item_name', v_row.item_name,
            'image_url', v_row.image_url,
            'description', v_row.description,
            'base_points', v_row.base_points,
            'quantity', v_row.quantity,
            'start_time', v_row.start_time,
            'end_time', v_row.end_time,
            'status', v_row.status,
            'is_blind', v_row.is_blind,
            'blind_no', v_row.blind_no,
            'is_trial', v_row.is_trial
        ),
        'stats', jsonb_build_object(
            'highest_bid', (
                SELECT MAX(b.bid_points) FROM public.auction_bids b WHERE b.item_id = v_row.id
            ),
            'bidder_count', (
                SELECT COUNT(DISTINCT b.employee_id) FROM public.auction_bids b WHERE b.item_id = v_row.id
            ),
            'bid_count', (
                SELECT COUNT(*) FROM public.auction_bid_logs l WHERE l.item_id = v_row.id
            )
        ),
        'last_bid_at', (
            SELECT MAX(l.created_at) FROM public.auction_bid_logs l WHERE l.item_id = v_row.id
        ),
        'winner', (
            SELECT jsonb_build_object(
                'name', e.name,
                'department', e.department,
                'employee_no', e.employee_no,
                'win_points', w.win_points,
                'settled_at', w.settled_at
            )
            FROM public.auction_winners w
            JOIN public.employees e ON e.id = w.employee_id
            WHERE w.item_id = v_row.id
            ORDER BY w.settled_at DESC
            LIMIT 1
        )
    );
END;
$$ LANGUAGE plpgsql SECURITY DEFINER STABLE;
