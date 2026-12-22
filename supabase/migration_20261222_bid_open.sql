-- ============================================================
-- 2026-12-22 拍品「开放出价」开关
--
-- 需求：管理员控制何时可以出价；未开放前员工只能查看和点「想要」。
-- 设计：
--   auction_items.bid_open  BOOLEAN NOT NULL DEFAULT false
--   新建拍品默认「未开放」，由管理员在后台一键开放/暂停。
--   为不打断正在进行中的拍品，首次加列时把 status='active' 的置为 true。
-- 幂等：可重复执行（重复执行不会重置已经手动切换过的状态）。
-- ============================================================

-- 1) 新增字段（仅在首次添加时回填存量进行中拍品）
DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM information_schema.columns
        WHERE table_schema = 'public'
          AND table_name = 'auction_items'
          AND column_name = 'bid_open'
    ) THEN
        ALTER TABLE public.auction_items
            ADD COLUMN bid_open BOOLEAN NOT NULL DEFAULT false;

        UPDATE public.auction_items
        SET bid_open = true
        WHERE status = 'active';
    END IF;
END $$;

-- 2) 管理员：开放 / 暂停出价
CREATE OR REPLACE FUNCTION public.set_bid_open(
    p_item_id UUID,
    p_open BOOLEAN
)
RETURNS TEXT AS $$
BEGIN
    PERFORM public._assert_role('{admin}'::text[]);

    UPDATE public.auction_items
    SET bid_open = p_open
    WHERE id = p_item_id AND status = 'active';

    IF NOT FOUND THEN
        RAISE EXCEPTION '该拍品不在进行中，无法切换出价状态';
    END IF;

    RETURN CASE WHEN p_open THEN '已开放出价' ELSE '已暂停出价' END;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public, extensions, pg_temp;

-- 3) 公开查询：进行中拍品的出价开关状态（不含任何敏感信息）
CREATE OR REPLACE FUNCTION public.get_bid_open_map()
RETURNS TABLE(item_id UUID, bid_open BOOLEAN) AS $$
BEGIN
    RETURN QUERY
    SELECT i.id, i.bid_open
    FROM public.auction_items i
    WHERE i.status = 'active';
END;
$$ LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public, extensions, pg_temp;

-- 4) 出价：未开放时直接拒绝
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
    v_bid_open BOOLEAN := false;
BEGIN
    PERFORM public._assert_self(emp_id);

    SELECT role INTO v_role FROM public.employees WHERE id = emp_id;
    IF COALESCE(v_role, '') = 'display' THEN
        RAISE EXCEPTION '展示账号不能参与竞拍';
    END IF;

    SELECT status, base_points, is_sealed, COALESCE(deposit, 0), COALESCE(bid_open, false)
    INTO v_status, v_base, v_is_sealed, v_deposit_required, v_bid_open
    FROM public.auction_items WHERE id = itm_id;

    IF v_status IS NULL THEN
        RAISE EXCEPTION '商品不存在';
    END IF;
    IF v_status != 'active' THEN
        RAISE EXCEPTION '该商品竞标未开始或已结束';
    END IF;
    IF NOT v_bid_open THEN
        RAISE EXCEPTION '主持人尚未开放出价，请稍候';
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
    SELECT e.current_points, e.locked_points, (e.current_points - e.locked_points)
    FROM public.employees e WHERE e.id = emp_id;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public, extensions, pg_temp;

-- 5) 权限
GRANT EXECUTE ON FUNCTION public.set_bid_open(UUID, BOOLEAN) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_bid_open_map() TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.submit_bid(UUID, UUID, INTEGER) TO anon, authenticated;

NOTIFY pgrst, 'reload schema';
