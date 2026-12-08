-- ============================================
-- 2026-12-08 现场演示反馈调整
-- 1) 拍卖：新增「暗标」模式（每人只能出价一次、不可修改、不可撤销；进行中不对大屏公开最高价）
-- 2) 拍卖：公开竞拍出价可撤销一次（每件拍品每人一次，冻结积分退回）
-- 3) 拍卖：盲盒可随时改为公开拍品（显示真实名称、图片、描述）
-- 4) 拍卖：公开视图与管理员接口补充 is_sealed；修正盲盒图片/描述的兜底
-- 5) 大屏：拍卖返回 auto_settle / is_sealed，便于只在实际倒计时时显示剩余时间
-- 6) 关主：员工表新增 assigned_game，管理员可给关主绑定游戏；登录/刷新接口返回该字段
-- 7) 数钱大作战：成绩允许在游戏中重复上报（大屏实时排名）
-- 仅在 Supabase 控制台 SQL Editor 中手动执行一次。
-- ============================================

-- ============ 0. 基础字段与表 ============

ALTER TABLE public.auction_items
    ADD COLUMN IF NOT EXISTS is_sealed BOOLEAN NOT NULL DEFAULT false;

ALTER TABLE public.employees
    ADD COLUMN IF NOT EXISTS assigned_game TEXT;

-- 撤销出价记录：同一拍品每人只允许一次
CREATE TABLE IF NOT EXISTS public.auction_bid_revocations (
    item_id UUID NOT NULL REFERENCES public.auction_items(id) ON DELETE CASCADE,
    employee_id UUID NOT NULL REFERENCES public.employees(id) ON DELETE CASCADE,
    revoked_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (item_id, employee_id)
);
ALTER TABLE public.auction_bid_revocations ENABLE ROW LEVEL SECURITY;

-- ============ 1. 对外视图 ============
-- 保持原列顺序，仅在末尾追加 is_sealed；盲盒图片/描述增加兜底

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
        WHEN a.is_blind THEN COALESCE(NULLIF(s.real_image_url, ''), a.image_url)
        ELSE a.image_url
    END AS image_url,
    CASE
        WHEN a.is_blind AND a.status <> 'settled' THEN NULL
        WHEN a.is_blind THEN COALESCE(s.real_description, a.description)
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
    a.is_trial,
    a.settled_at,
    a.is_current,
    a.auto_settle,
    a.is_sealed
FROM public.auction_items a
LEFT JOIN public.auction_item_secrets s ON s.item_id = a.id;

GRANT SELECT ON public.auction_items_public TO anon, authenticated;

-- ============ 2. 新建拍品：支持暗标 ============

DROP FUNCTION IF EXISTS public.create_auction_item(TEXT, INTEGER, TIMESTAMPTZ, TIMESTAMPTZ, BOOLEAN, BOOLEAN, TEXT);

CREATE OR REPLACE FUNCTION public.create_auction_item(
    p_name TEXT,
    p_base INTEGER,
    p_start TIMESTAMPTZ,
    p_end TIMESTAMPTZ,
    p_is_blind BOOLEAN DEFAULT false,
    p_is_trial BOOLEAN DEFAULT false,
    p_image_url TEXT DEFAULT NULL,
    p_is_sealed BOOLEAN DEFAULT false
)
RETURNS UUID AS $$
DECLARE
    v_id UUID;
    v_blind_no INTEGER;
    v_is_blind BOOLEAN := COALESCE(p_is_blind, false);
    v_is_trial BOOLEAN := COALESCE(p_is_trial, false);
    v_is_sealed BOOLEAN := COALESCE(p_is_sealed, false);
    v_display_name TEXT;
    v_has_current BOOLEAN;
    v_image_url TEXT := NULLIF(trim(COALESCE(p_image_url, '')), '');
BEGIN
    IF p_name IS NULL OR length(trim(p_name)) = 0 THEN
        RAISE EXCEPTION '商品名称不能为空';
    END IF;
    IF p_base IS NULL OR p_base < 0 THEN
        RAISE EXCEPTION '起标积分无效';
    END IF;

    -- 三种模式互斥：试拍 > 暗标 > 盲盒
    IF v_is_trial THEN
        v_is_blind := false;
        v_is_sealed := false;
    ELSIF v_is_sealed THEN
        v_is_blind := false;
    END IF;

    IF v_is_blind THEN
        v_blind_no := nextval('public.auction_blind_no_seq');
        v_display_name := '盲盒' || v_blind_no;
    ELSE
        v_display_name := trim(p_name);
    END IF;

    SELECT EXISTS(
        SELECT 1 FROM public.auction_items
        WHERE status = 'active' AND is_current = true
    ) INTO v_has_current;

    INSERT INTO public.auction_items(
        item_no, item_name, image_url, base_points, quantity, start_time, end_time,
        status, is_blind, blind_no, is_trial, is_sealed, is_current
    ) VALUES (
        'ITEM' || to_char(now(), 'YYMMDDHH24MISS') ||
            lpad(nextval('public.auction_item_no_seq')::text, 3, '0'),
        v_display_name,
        v_image_url,
        p_base,
        1,
        p_start,
        p_end,
        'active',
        v_is_blind,
        v_blind_no,
        v_is_trial,
        v_is_sealed,
        NOT v_has_current
    ) RETURNING id INTO v_id;

    INSERT INTO public.auction_item_secrets(item_id, real_name)
    VALUES (v_id, trim(p_name));

    IF NOT v_has_current THEN
        DELETE FROM public.app_settings WHERE key = 'display_hold_item';
    END IF;

    RETURN v_id;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;

-- ============ 3. 管理员商品接口：补充 is_sealed ============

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
    is_trial BOOLEAN,
    is_current BOOLEAN,
    auto_settle BOOLEAN,
    is_sealed BOOLEAN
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
        a.is_trial,
        a.is_current,
        a.auto_settle,
        a.is_sealed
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
    is_trial BOOLEAN,
    is_sealed BOOLEAN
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
        a.is_trial,
        a.is_sealed
    FROM public.auction_items a
    LEFT JOIN public.auction_item_secrets s ON s.item_id = a.id
    WHERE a.id = p_item_id;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER STABLE;

-- ============ 4. 出价：暗标只能出一次 ============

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
    v_step INTEGER := 0;
    v_min_first INTEGER;
    v_is_sealed BOOLEAN := false;
BEGIN
    SELECT role INTO v_role FROM public.employees WHERE id = emp_id;
    IF COALESCE(v_role, '') = 'display' THEN
        RAISE EXCEPTION '展示账号不能参与竞拍';
    END IF;

    SELECT status, base_points, is_sealed INTO v_status, v_base, v_is_sealed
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

    -- 台阶校验
    SELECT COALESCE((value->>'step')::int, 0) INTO v_step
    FROM public.app_settings WHERE key = 'bid_step';

    IF COALESCE(v_step, 0) > 0 THEN
        IF bid_pts % v_step <> 0 THEN
            RAISE EXCEPTION '出价须为 % 分的整数倍', v_step;
        END IF;

        -- 首次出价：给出不低于起标分的最小可选值
        SELECT bid_points INTO v_old_bid
        FROM public.auction_bids
        WHERE item_id = itm_id AND employee_id = emp_id AND status = 'active';

        IF v_old_bid IS NULL THEN
            v_min_first := ((v_base + v_step - 1) / v_step) * v_step;
            IF bid_pts < v_min_first THEN
                RAISE EXCEPTION '起标 % 分，首次出价至少 % 分（% 分台阶）', v_base, v_min_first, v_step;
            END IF;
        END IF;
    END IF;

    SELECT current_points, locked_points INTO v_current, v_locked
    FROM public.employees WHERE id = emp_id FOR UPDATE;

    IF v_old_bid IS NULL THEN
        SELECT bid_points INTO v_old_bid
        FROM public.auction_bids
        WHERE item_id = itm_id AND employee_id = emp_id AND status = 'active';
    END IF;

    -- 暗标：只能出价一次，出价后不可修改
    IF v_is_sealed AND v_old_bid IS NOT NULL THEN
        RAISE EXCEPTION '暗标只能出价一次，出价后不可修改';
    END IF;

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

-- ============ 5. 撤销出价（每件拍品每人一次） ============

CREATE OR REPLACE FUNCTION public.revoke_bid(
    p_employee_id UUID,
    p_item_id UUID
)
RETURNS TEXT AS $$
DECLARE
    v_role TEXT;
    v_status TEXT;
    v_is_sealed BOOLEAN;
    v_bid INTEGER;
    v_name TEXT;
BEGIN
    SELECT role, name INTO v_role, v_name FROM public.employees WHERE id = p_employee_id;
    IF v_role IS NULL THEN
        RAISE EXCEPTION '员工不存在';
    END IF;
    IF v_role = 'display' THEN
        RAISE EXCEPTION '展示账号不能参与竞拍';
    END IF;

    SELECT status, is_sealed INTO v_status, v_is_sealed
    FROM public.auction_items WHERE id = p_item_id;

    IF v_status IS NULL THEN
        RAISE EXCEPTION '商品不存在';
    END IF;
    IF v_status <> 'active' THEN
        RAISE EXCEPTION '竞拍已结束，无法撤销出价';
    END IF;
    IF COALESCE(v_is_sealed, false) THEN
        RAISE EXCEPTION '暗标出价不可撤销';
    END IF;

    IF EXISTS (
        SELECT 1 FROM public.auction_bid_revocations
        WHERE item_id = p_item_id AND employee_id = p_employee_id
    ) THEN
        RAISE EXCEPTION '该拍品已使用过撤销机会，不能再次撤销';
    END IF;

    SELECT bid_points INTO v_bid
    FROM public.auction_bids
    WHERE item_id = p_item_id AND employee_id = p_employee_id AND status = 'active';

    IF v_bid IS NULL THEN
        RAISE EXCEPTION '当前没有可撤销的出价';
    END IF;

    PERFORM 1 FROM public.employees WHERE id = p_employee_id FOR UPDATE;

    UPDATE public.employees
    SET locked_points = GREATEST(0, locked_points - v_bid)
    WHERE id = p_employee_id;

    DELETE FROM public.auction_bids
    WHERE item_id = p_item_id AND employee_id = p_employee_id AND status = 'active';

    INSERT INTO public.auction_bid_revocations(item_id, employee_id)
    VALUES (p_item_id, p_employee_id);

    RETURN '已撤销出价，退回冻结积分 ' || v_bid || ' 分；该拍品仅可撤销一次';
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;

-- 查询本人出价与撤销机会（竞标页使用）
CREATE OR REPLACE FUNCTION public.get_my_bid_state(
    p_item_id UUID,
    p_employee_id UUID
)
RETURNS TABLE(
    bid_points INTEGER,
    revoked_once BOOLEAN,
    can_revoke BOOLEAN
) AS $$
DECLARE
    v_bid INTEGER;
    v_revoked BOOLEAN;
    v_status TEXT;
    v_is_sealed BOOLEAN;
BEGIN
    SELECT status, is_sealed INTO v_status, v_is_sealed
    FROM public.auction_items WHERE id = p_item_id;

    SELECT b.bid_points INTO v_bid
    FROM public.auction_bids b
    WHERE b.item_id = p_item_id AND b.employee_id = p_employee_id AND b.status = 'active';

    SELECT EXISTS(
        SELECT 1 FROM public.auction_bid_revocations
        WHERE item_id = p_item_id AND employee_id = p_employee_id
    ) INTO v_revoked;

    RETURN QUERY
    SELECT v_bid,
           COALESCE(v_revoked, false),
           (v_bid IS NOT NULL
            AND NOT COALESCE(v_revoked, false)
            AND v_status = 'active'
            AND NOT COALESCE(v_is_sealed, false));
END;
$$ LANGUAGE plpgsql SECURITY DEFINER STABLE;

-- ============ 6. 盲盒随时改为公开拍品 ============

CREATE OR REPLACE FUNCTION public.reveal_auction_item(
    p_item_id UUID,
    p_operator_id UUID
)
RETURNS TEXT AS $$
DECLARE
    v_role TEXT;
    v_is_blind BOOLEAN;
    v_name TEXT;
    v_image TEXT;
    v_desc TEXT;
    v_real_name TEXT;
    v_real_image TEXT;
    v_real_desc TEXT;
BEGIN
    SELECT role INTO v_role FROM public.employees WHERE id = p_operator_id;
    IF COALESCE(v_role, '') <> 'admin' THEN
        RAISE EXCEPTION '只有管理员可以公开盲盒';
    END IF;

    SELECT is_blind, item_name, image_url, description
    INTO v_is_blind, v_name, v_image, v_desc
    FROM public.auction_items WHERE id = p_item_id;

    IF v_name IS NULL THEN
        RAISE EXCEPTION '拍品不存在';
    END IF;
    IF NOT COALESCE(v_is_blind, false) THEN
        RAISE EXCEPTION '该拍品不是盲盒，无需公开';
    END IF;

    SELECT real_name, real_image_url, real_description
    INTO v_real_name, v_real_image, v_real_desc
    FROM public.auction_item_secrets WHERE item_id = p_item_id;

    UPDATE public.auction_items
    SET is_blind = false,
        item_name = COALESCE(NULLIF(v_real_name, ''), item_name),
        image_url = COALESCE(NULLIF(v_real_image, ''), image_url),
        description = COALESCE(v_real_desc, description)
    WHERE id = p_item_id;

    RETURN '已改为公开拍品：' || COALESCE(NULLIF(v_real_name, ''), v_name);
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;

-- ============ 7. 关主绑定游戏 ============

CREATE OR REPLACE FUNCTION public.set_employee_game(
    p_employee_id UUID,
    p_game TEXT,
    p_operator_id UUID
)
RETURNS TEXT AS $$
DECLARE
    v_role TEXT;
    v_emp_name TEXT;
    v_game TEXT := NULLIF(trim(COALESCE(p_game, '')), '');
    v_valid_games TEXT[] := ARRAY['投壶', '瓶安无事', '人体计时器', '海盗桶', '幸运大转盘', '双人传乒乓球'];
BEGIN
    SELECT role INTO v_role FROM public.employees WHERE id = p_operator_id;
    IF COALESCE(v_role, '') <> 'admin' THEN
        RAISE EXCEPTION '只有管理员可以设置关主游戏';
    END IF;

    SELECT name INTO v_emp_name FROM public.employees WHERE id = p_employee_id;
    IF v_emp_name IS NULL THEN
        RAISE EXCEPTION '员工不存在';
    END IF;

    IF v_game IS NOT NULL AND NOT (v_game = ANY(v_valid_games)) THEN
        RAISE EXCEPTION '无效的游戏项目：%', v_game;
    END IF;

    UPDATE public.employees
    SET assigned_game = v_game
    WHERE id = p_employee_id;

    RETURN v_emp_name || ' 已绑定：' || COALESCE(v_game, '未绑定');
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;

-- ============ 8. 登录 / 刷新返回绑定游戏 ============

DROP FUNCTION IF EXISTS public.login_employee(TEXT);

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
    rank_no INTEGER,
    assigned_game TEXT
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

    IF NOT v_emp.has_checked_in THEN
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

    SELECT COUNT(*) + 1 INTO v_rank
    FROM public.employees e3
    WHERE e3.current_points > v_emp.current_points;

    RETURN QUERY
    SELECT v_emp.id, v_emp.employee_no, v_emp.name, v_emp.department, v_emp.role,
           v_emp.current_points, v_emp.locked_points, v_emp.has_checked_in, v_emp.check_in_time,
           v_rank, v_emp.assigned_game;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;

DROP FUNCTION IF EXISTS public.get_employee_profile(UUID);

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
    rank_no INTEGER,
    assigned_game TEXT
) AS $$
DECLARE
    v_emp public.employees%ROWTYPE;
    v_rank INTEGER;
BEGIN
    SELECT * INTO v_emp FROM public.employees e WHERE e.id = p_employee_id;
    IF NOT FOUND THEN
        RAISE EXCEPTION '员工不存在';
    END IF;

    SELECT COUNT(*) + 1 INTO v_rank
    FROM public.employees e2
    WHERE e2.current_points > v_emp.current_points;

    RETURN QUERY
    SELECT v_emp.id, v_emp.employee_no, v_emp.name, v_emp.department, v_emp.role,
           v_emp.current_points, v_emp.locked_points, v_emp.has_checked_in, v_emp.check_in_time,
           v_rank, v_emp.assigned_game;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;

-- ============ 9. 大屏拍卖：倒计时标记 / 暗标隐藏最高价 ============

CREATE OR REPLACE FUNCTION public.get_display_auction()
RETURNS JSONB AS $$
DECLARE
    v_row RECORD;
    v_mode TEXT;
    v_hold_id UUID;
BEGIN
    SELECT (value->>'item_id')::uuid INTO v_hold_id
    FROM public.app_settings
    WHERE key = 'display_hold_item';

    IF v_hold_id IS NOT NULL THEN
        SELECT * INTO v_row
        FROM public.auction_items_public
        WHERE id = v_hold_id AND status = 'settled'
        LIMIT 1;

        IF FOUND THEN
            v_mode := 'settled';
        END IF;
    END IF;

    IF v_mode IS NULL THEN
        SELECT * INTO v_row
        FROM public.auction_items_public
        WHERE status = 'active' AND is_current = true
        ORDER BY created_at DESC
        LIMIT 1;

        IF FOUND THEN
            v_mode := 'active';
        ELSE
            SELECT * INTO v_row
            FROM public.auction_items_public
            WHERE status = 'active'
            ORDER BY created_at ASC
            LIMIT 1;

            IF FOUND THEN
                v_mode := 'active';
            ELSE
                SELECT * INTO v_row
                FROM public.auction_items_public
                WHERE status = 'settled'
                ORDER BY settled_at DESC NULLS LAST, end_time DESC, created_at DESC
                LIMIT 1;

                IF FOUND THEN
                    v_mode := 'settled';
                ELSE
                    SELECT * INTO v_row
                    FROM public.auction_items_public
                    WHERE status = 'pending'
                    ORDER BY start_time ASC, created_at ASC
                    LIMIT 1;

                    IF FOUND THEN
                        v_mode := 'next';
                    ELSE
                        v_mode := 'none';
                    END IF;
                END IF;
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
            'is_trial', v_row.is_trial,
            'is_sealed', v_row.is_sealed,
            'auto_settle', v_row.auto_settle,
            'settled_at', v_row.settled_at,
            'is_current', v_row.is_current
        ),
        'stats', jsonb_build_object(
            'highest_bid', CASE
                WHEN v_row.is_sealed AND v_row.status = 'active' THEN NULL
                ELSE (SELECT MAX(b.bid_points) FROM public.auction_bids b WHERE b.item_id = v_row.id)
            END,
            'tied_highest_count', CASE
                WHEN v_row.is_sealed AND v_row.status = 'active' THEN 0
                ELSE (
                    SELECT COUNT(*)
                    FROM public.auction_bids b
                    WHERE b.item_id = v_row.id
                      AND b.bid_points = (
                          SELECT MAX(x.bid_points)
                          FROM public.auction_bids x
                          WHERE x.item_id = v_row.id
                      )
                )
            END,
            'bidder_count', (
                SELECT COUNT(DISTINCT b.employee_id) FROM public.auction_bids b WHERE b.item_id = v_row.id
            ),
            'bid_count', (
                SELECT COUNT(*) FROM public.auction_bid_logs l WHERE l.item_id = v_row.id
            )
        ),
        'last_bid_at', CASE
            WHEN v_row.is_sealed AND v_row.status = 'active' THEN NULL
            ELSE (SELECT MAX(l.created_at) FROM public.auction_bid_logs l WHERE l.item_id = v_row.id)
        END,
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

-- ============ 10. 数钱大作战：允许游戏中重复上报（实时排名） ============

CREATE OR REPLACE FUNCTION public.submit_game_score(
    p_session_id UUID,
    p_employee_id UUID,
    p_score INTEGER,
    p_taps INTEGER,
    p_max_combo INTEGER
)
RETURNS TABLE(
    rank_no BIGINT,
    score INTEGER,
    total_players BIGINT,
    reward_points INTEGER
) AS $$
DECLARE
    v_status TEXT;
    v_end TIMESTAMPTZ;
BEGIN
    SELECT status, end_at INTO v_status, v_end
    FROM public.game_sessions WHERE id = p_session_id;

    IF v_status IS NULL THEN
        RAISE EXCEPTION '比赛不存在';
    END IF;
    IF v_status <> 'running' THEN
        RAISE EXCEPTION '当前比赛不在进行中';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM public.employees WHERE id = p_employee_id) THEN
        RAISE EXCEPTION '员工不存在';
    END IF;
    IF now() > v_end + interval '6 seconds' THEN
        RAISE EXCEPTION '本局已结束，成绩未能提交';
    END IF;
    IF p_score IS NULL OR p_taps IS NULL OR p_max_combo IS NULL
       OR p_score < 0 OR p_taps < 0 OR p_max_combo < 0 THEN
        RAISE EXCEPTION '成绩数据无效';
    END IF;
    IF p_taps > 5000 OR p_max_combo > p_taps OR p_score > p_taps * 200 THEN
        RAISE EXCEPTION '成绩数据异常';
    END IF;
    IF p_taps = 0 THEN
        RAISE EXCEPTION '本局未点击钞票，不计入排名';
    END IF;

    -- 游戏中每 3 秒同步一次，结束时提交最终成绩：同一员工保留一条，分数只增不减
    INSERT INTO public.game_scores(session_id, employee_id, score, taps, max_combo)
    VALUES (p_session_id, p_employee_id, p_score, p_taps, p_max_combo)
    ON CONFLICT (session_id, employee_id) DO UPDATE
    SET score = EXCLUDED.score,
        taps = EXCLUDED.taps,
        max_combo = EXCLUDED.max_combo
    WHERE game_scores.score <= EXCLUDED.score;

    RETURN QUERY
    WITH ranked AS (
        SELECT s.employee_id,
               ROW_NUMBER() OVER (ORDER BY s.score DESC, s.max_combo DESC, s.submitted_at ASC) AS rn
        FROM public.game_scores s
        WHERE s.session_id = p_session_id AND s.is_valid = true AND s.taps > 0
    )
    SELECT r.rn, p_score,
           (SELECT COUNT(*) FROM public.game_scores WHERE session_id = p_session_id AND taps > 0),
           0
    FROM ranked r
    WHERE r.employee_id = p_employee_id;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;
