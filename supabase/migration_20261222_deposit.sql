-- ============================================
-- 2026-12-22 拍品「想要·定金」功能
-- 规则（仅公开品）：
--   1) 每件公开品可单独设定金 deposit（0 = 无需想要）；
--   2) 员工点「想要」→ 冻结定金，不可取消，锁到该品结标；
--   3) 只有交了定金的人才能正式出价；
--   4) 定金算入出价（定金是底价，出价 = 定金 + 追加）；
--   5) 结算：中标扣总出价（含定金）；未中标退回出价+定金；流标/未出价退回定金。
-- 暗标、试拍品不收定金。
-- 执行：在 Supabase 控制台 SQL Editor 手动执行一次（幂等，可重复执行）。
-- ============================================

-- ============ 0. 创建拍品：新增 p_deposit ============

DROP FUNCTION IF EXISTS public.create_auction_item(TEXT, INTEGER, TIMESTAMPTZ, BOOLEAN, BOOLEAN, TEXT, BOOLEAN, INTEGER);

CREATE OR REPLACE FUNCTION public.create_auction_item(
    p_name TEXT,
    p_base INTEGER,
    p_start TIMESTAMPTZ,
    p_is_blind BOOLEAN DEFAULT false,
    p_is_trial BOOLEAN DEFAULT false,
    p_image_url TEXT DEFAULT NULL,
    p_is_sealed BOOLEAN DEFAULT false,
    p_seq INTEGER DEFAULT NULL,
    p_deposit INTEGER DEFAULT 0
)
RETURNS UUID AS $$
DECLARE
    v_id UUID;
    v_blind_no INTEGER;
    v_is_blind BOOLEAN := COALESCE(p_is_blind, false);
    v_is_trial BOOLEAN := COALESCE(p_is_trial, false);
    v_is_sealed BOOLEAN := COALESCE(p_is_sealed, false);
    v_display_name TEXT;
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

    INSERT INTO public.auction_items(
        item_no, item_name, image_url, base_points, quantity, start_time, end_time,
        status, is_blind, blind_no, is_trial, is_sealed, is_current, seq, deposit
    ) VALUES (
        'ITEM' || to_char(now(), 'YYMMDDHH24MISS') ||
            lpad(nextval('public.auction_item_no_seq')::text, 3, '0'),
        v_display_name,
        v_image_url,
        p_base,
        1,
        p_start,
        NULL,
        'active',
        v_is_blind,
        v_blind_no,
        v_is_trial,
        v_is_sealed,
        false,
        p_seq,
        CASE WHEN v_is_trial OR v_is_sealed THEN 0 ELSE COALESCE(p_deposit, 0) END
    ) RETURNING id INTO v_id;

    INSERT INTO public.auction_item_secrets(item_id, real_name)
    VALUES (v_id, trim(p_name));

    RETURN v_id;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;

-- ============ 1. 拍品定金字段 + 想要记录表 ============

ALTER TABLE public.auction_items ADD COLUMN IF NOT EXISTS deposit INTEGER NOT NULL DEFAULT 0;

CREATE TABLE IF NOT EXISTS public.auction_deposits (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    item_id UUID NOT NULL REFERENCES public.auction_items(id) ON DELETE CASCADE,
    employee_id UUID NOT NULL REFERENCES public.employees(id) ON DELETE CASCADE,
    amount INTEGER NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE(item_id, employee_id)
);

CREATE INDEX IF NOT EXISTS idx_deposits_item ON public.auction_deposits(item_id);
CREATE INDEX IF NOT EXISTS idx_deposits_employee ON public.auction_deposits(employee_id);

-- ============ 2. 交定金（想要） ============

CREATE OR REPLACE FUNCTION public.want_item(
    p_item_id UUID,
    p_employee_id UUID
)
RETURNS TABLE(current_pts INTEGER, locked_pts INTEGER, available_pts INTEGER) AS $$
DECLARE
    v_role TEXT;
    v_status TEXT;
    v_is_sealed BOOLEAN;
    v_is_trial BOOLEAN;
    v_deposit INTEGER;
    v_current INTEGER;
    v_locked INTEGER;
BEGIN
    SELECT role INTO v_role FROM public.employees WHERE id = p_employee_id;
    IF v_role IS NULL THEN
        RAISE EXCEPTION '员工不存在';
    END IF;
    IF v_role = 'display' THEN
        RAISE EXCEPTION '展示账号不能参与竞拍';
    END IF;

    SELECT status, is_sealed, is_trial, deposit
    INTO v_status, v_is_sealed, v_is_trial, v_deposit
    FROM public.auction_items WHERE id = p_item_id;

    IF v_status IS NULL THEN
        RAISE EXCEPTION '商品不存在';
    END IF;
    IF v_status <> 'active' THEN
        RAISE EXCEPTION '该商品竞标未开始或已结束';
    END IF;
    IF COALESCE(v_is_sealed, false) OR COALESCE(v_is_trial, false) THEN
        RAISE EXCEPTION '暗标/试拍品无需交定金';
    END IF;
    IF COALESCE(v_deposit, 0) <= 0 THEN
        RAISE EXCEPTION '该拍品无需交定金';
    END IF;

    -- 已交过定金：幂等返回当前状态
    IF EXISTS (SELECT 1 FROM public.auction_deposits WHERE item_id = p_item_id AND employee_id = p_employee_id) THEN
        RETURN QUERY
        SELECT current_points, locked_points, (current_points - locked_points)
        FROM public.employees WHERE id = p_employee_id;
        RETURN;
    END IF;

    SELECT current_points, locked_points INTO v_current, v_locked
    FROM public.employees WHERE id = p_employee_id FOR UPDATE;

    IF (v_current - v_locked) < v_deposit THEN
        RAISE EXCEPTION '积分不足，无法支付定金 % 分（可用 % 分）', v_deposit, (v_current - v_locked);
    END IF;

    INSERT INTO public.auction_deposits(item_id, employee_id, amount)
    VALUES (p_item_id, p_employee_id, v_deposit);

    UPDATE public.employees
    SET locked_points = locked_points + v_deposit
    WHERE id = p_employee_id;

    RETURN QUERY
    SELECT current_points, locked_points, (current_points - locked_points)
    FROM public.employees WHERE id = p_employee_id;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;

GRANT EXECUTE ON FUNCTION public.want_item(UUID, UUID) TO anon, authenticated;

-- ============ 3. 查询我的想要记录 ============

CREATE OR REPLACE FUNCTION public.get_my_deposits(p_employee_id UUID)
RETURNS TABLE(item_id UUID, amount INTEGER, created_at TIMESTAMPTZ) AS $$
BEGIN
    RETURN QUERY
    SELECT d.item_id, d.amount, d.created_at
    FROM public.auction_deposits d
    WHERE d.employee_id = p_employee_id
    ORDER BY d.created_at DESC;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;

GRANT EXECUTE ON FUNCTION public.get_my_deposits(UUID) TO anon, authenticated;

-- ============ 4. 出价：加定金门槛 + 冻结调整 ============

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
    v_deposit_required INTEGER := 0;
    v_deposit_paid INTEGER := 0;
BEGIN
    SELECT role INTO v_role FROM public.employees WHERE id = emp_id;
    IF COALESCE(v_role, '') = 'display' THEN
        RAISE EXCEPTION '展示账号不能参与竞拍';
    END IF;

    SELECT status, base_points, is_sealed, COALESCE(deposit, 0)
    INTO v_status, v_base, v_is_sealed, v_deposit_required
    FROM public.auction_items WHERE id = itm_id;

    IF v_status IS NULL THEN
        RAISE EXCEPTION '商品不存在';
    END IF;
    IF v_status != 'active' THEN
        RAISE EXCEPTION '该商品竞标未开始或已结束';
    END IF;

    -- 定金门槛：公开品设定了定金，须先「想要」交定金
    IF v_deposit_required > 0 THEN
        SELECT amount INTO v_deposit_paid
        FROM public.auction_deposits
        WHERE item_id = itm_id AND employee_id = emp_id;

        IF v_deposit_paid IS NULL THEN
            RAISE EXCEPTION '需先「想要」并交定金 % 分才能出价', v_deposit_required;
        END IF;
    END IF;

    IF bid_pts < GREATEST(v_base, v_deposit_required) THEN
        RAISE EXCEPTION '出价不可低于 % 分', GREATEST(v_base, v_deposit_required);
    END IF;

    -- 台阶校验
    SELECT COALESCE((value->>'step')::int, 0) INTO v_step
    FROM public.app_settings WHERE key = 'bid_step';

    IF COALESCE(v_step, 0) > 0 THEN
        IF bid_pts % v_step <> 0 THEN
            RAISE EXCEPTION '出价须为 % 分的整数倍', v_step;
        END IF;

        SELECT bid_points INTO v_old_bid
        FROM public.auction_bids
        WHERE item_id = itm_id AND employee_id = emp_id AND status = 'active';

        IF v_old_bid IS NULL THEN
            v_min_first := ((GREATEST(v_base, v_deposit_required) + v_step - 1) / v_step) * v_step;
            IF bid_pts < v_min_first THEN
                RAISE EXCEPTION '最低 % 分，首次出价至少 % 分（% 分台阶）', GREATEST(v_base, v_deposit_required), v_min_first, v_step;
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

    -- 冻结：定金已预先冻结，首次出价只追加「出价 − 已交定金」差额
    IF v_old_bid IS NULL THEN
        v_total_locked := v_locked + bid_pts - COALESCE(v_deposit_paid, 0);
    ELSE
        v_total_locked := v_locked - v_old_bid + bid_pts;
    END IF;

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

-- ============ 4.5 撤销出价：定金继续冻结，只退回追加部分 ============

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
    v_deposit INTEGER := 0;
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

    -- 已交的定金继续冻结（想要不可取消），撤销只退回「出价 − 定金」的追加部分
    SELECT COALESCE(d.amount, 0) INTO v_deposit
    FROM public.auction_deposits d
    WHERE d.item_id = p_item_id AND d.employee_id = p_employee_id;

    PERFORM 1 FROM public.employees WHERE id = p_employee_id FOR UPDATE;

    UPDATE public.employees
    SET locked_points = GREATEST(0, locked_points - v_bid + v_deposit)
    WHERE id = p_employee_id;

    DELETE FROM public.auction_bids
    WHERE item_id = p_item_id AND employee_id = p_employee_id AND status = 'active';

    INSERT INTO public.auction_bid_revocations(item_id, employee_id)
    VALUES (p_item_id, p_employee_id);

    RETURN '已撤销出价，退回 ' || (v_bid - v_deposit) || ' 分；定金 ' || v_deposit || ' 分继续冻结（想要不可取消）';
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;

-- ============ 5. 结标：退回「交了定金但未出价」者的定金 ============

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

    -- 取消当前标记、关闭自动截标，并记录“大屏停留在这件结果”
    UPDATE public.auction_items
    SET is_current = false,
        auto_settle = false
    WHERE id = itm_id;

    INSERT INTO public.app_settings(key, value, updated_at)
    VALUES ('display_hold_item', jsonb_build_object('item_id', itm_id), now())
    ON CONFLICT (key) DO UPDATE
    SET value = EXCLUDED.value,
        updated_at = now();

    -- 试拍：与正式拍卖一样产生得标者（用于展示），但积分不实际扣除
    IF v_is_trial THEN
        SELECT employee_id, bid_points INTO v_winner_id, v_win_pts
        FROM public.auction_bids
        WHERE item_id = itm_id AND status = 'active'
        ORDER BY bid_points DESC, created_at ASC
        LIMIT 1;

        IF v_winner_id IS NOT NULL THEN
            UPDATE public.auction_bids
            SET status = 'won'
            WHERE item_id = itm_id AND employee_id = v_winner_id;

            INSERT INTO public.auction_winners(item_id, employee_id, win_points)
            VALUES (itm_id, v_winner_id, v_win_pts);
        END IF;

        UPDATE public.auction_bids
        SET status = 'lost'
        WHERE item_id = itm_id AND status = 'active';

        -- 释放全部冻结积分（试拍不扣分，得标者同样退回）
        UPDATE public.employees e
        SET locked_points = GREATEST(e.locked_points - sub.pts, 0)
        FROM (
            SELECT employee_id, SUM(bid_points) AS pts
            FROM public.auction_bids
            WHERE item_id = itm_id AND status IN ('won', 'lost')
            GROUP BY employee_id
        ) sub
        WHERE e.id = sub.employee_id;

        UPDATE public.auction_items
        SET status = 'settled', settled_at = now()
        WHERE id = itm_id;

        IF v_winner_id IS NOT NULL THEN
            SELECT name INTO v_name FROM public.employees WHERE id = v_winner_id;
            RETURN '试拍结束，得标者：' || v_name || '，出价：' || v_win_pts || '分（积分已退回，不扣分）';
        END IF;
        RETURN '试拍结束：无人出价（积分已退回）';
    END IF;

    -- 正式拍卖：退回「交了定金但未出价」者的定金（无论结标结果如何）
    UPDATE public.employees e
    SET locked_points = GREATEST(e.locked_points - d.amount, 0)
    FROM public.auction_deposits d
    WHERE d.item_id = itm_id
      AND e.id = d.employee_id
      AND NOT EXISTS (
          SELECT 1 FROM public.auction_bids b
          WHERE b.item_id = itm_id AND b.employee_id = d.employee_id
      );

    -- 正式拍卖：同分取最早提交
    SELECT employee_id, bid_points INTO v_winner_id, v_win_pts
    FROM public.auction_bids
    WHERE item_id = itm_id AND status = 'active'
    ORDER BY bid_points DESC, created_at ASC
    LIMIT 1;

    IF v_winner_id IS NULL THEN
        UPDATE public.auction_items
        SET status = 'settled', settled_at = now()
        WHERE id = itm_id;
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

    UPDATE public.auction_items
    SET status = 'settled', settled_at = now()
    WHERE id = itm_id;

    RETURN '结标完成，得标者：' || v_name || '，出价：' || v_win_pts || '分';
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;

-- ============ 6. 管理员商品接口：补充 deposit ============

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
    is_sealed BOOLEAN,
    seq INTEGER,
    deposit INTEGER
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
        a.is_sealed,
        a.seq,
        a.deposit
    FROM public.auction_items a
    LEFT JOIN public.auction_item_secrets s ON s.item_id = a.id
    ORDER BY a.seq NULLS LAST, a.created_at DESC;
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
    is_sealed BOOLEAN,
    seq INTEGER,
    deposit INTEGER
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
        a.is_sealed,
        a.seq,
        a.deposit
    FROM public.auction_items a
    LEFT JOIN public.auction_item_secrets s ON s.item_id = a.id
    WHERE a.id = p_item_id;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER STABLE;

-- ============ 7. 对外视图：补充 deposit ============

CREATE OR REPLACE VIEW public.auction_items_public AS
SELECT
    a.id,
    a.item_no,
    CASE
        WHEN a.is_blind AND a.status <> 'settled' THEN '盲盒' || COALESCE(a.seq, a.blind_no)
        WHEN a.is_blind THEN '盲盒' || COALESCE(a.seq, a.blind_no) || '（' || COALESCE(s.real_name, a.item_name) || '）'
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
    a.is_sealed,
    a.seq,
    a.deposit
FROM public.auction_items a
LEFT JOIN public.auction_item_secrets s ON s.item_id = a.id;

GRANT SELECT ON public.auction_items_public TO anon, authenticated;

-- ============ 8. 大屏：补充 deposit ============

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
            v_mode := 'none';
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
            'is_current', v_row.is_current,
            'seq', v_row.seq,
            'deposit', v_row.deposit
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
