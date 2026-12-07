-- ============================================
-- 2026-12-07 拍卖出价台阶（管理员后台可配置）
-- 规则：
--   1) 台阶 > 0 时，出价必须是台阶的整数倍（例：台阶 10 → 50/60/70…）
--   2) 台阶 = 0 时恢复原来的自由加价（任意整数，+1 也可以）
--   3) 首次出价仍需 >= 起标分；上调仍需高于自己上一次出价
--   4) 不要求超过别人的最高价（保持半盲拍：App 内看不到他人出价）
-- 默认台阶 10，可在管理员后台「拍卖管理」里改，也可直接执行：
--   select public.set_bid_step('<管理员ID>'::uuid, 50);   -- 改为 50
--   select public.set_bid_step('<管理员ID>'::uuid, 0);    -- 改回自由加价
-- 仅在 Supabase 控制台 SQL Editor 中手动执行一次。
-- ============================================

-- 1. 默认值（已有配置则不覆盖）
INSERT INTO public.app_settings(key, value, updated_at)
VALUES ('bid_step', jsonb_build_object('step', 10), now())
ON CONFLICT (key) DO NOTHING;

-- 2. 读取当前拍卖规则（公开，竞标页使用）
CREATE OR REPLACE FUNCTION public.get_auction_rules()
RETURNS JSONB AS $$
DECLARE
    v_step INTEGER := 0;
BEGIN
    SELECT COALESCE((value->>'step')::int, 0) INTO v_step
    FROM public.app_settings WHERE key = 'bid_step';

    RETURN jsonb_build_object('bid_step', COALESCE(v_step, 0));
END;
$$ LANGUAGE plpgsql SECURITY DEFINER STABLE;

-- 3. 管理员设置台阶（0 表示自由加价）
CREATE OR REPLACE FUNCTION public.set_bid_step(
    p_operator_id UUID,
    p_step INTEGER
)
RETURNS JSONB AS $$
DECLARE
    v_role TEXT;
BEGIN
    SELECT role INTO v_role FROM public.employees WHERE id = p_operator_id;
    IF COALESCE(v_role, '') <> 'admin' THEN
        RAISE EXCEPTION '只有管理员可以设置出价台阶';
    END IF;
    IF p_step IS NULL OR p_step < 0 OR p_step > 500 THEN
        RAISE EXCEPTION '出价台阶需为 0~500 的整数（0 表示自由加价）';
    END IF;

    INSERT INTO public.app_settings(key, value, updated_at)
    VALUES ('bid_step', jsonb_build_object('step', p_step), now())
    ON CONFLICT (key) DO UPDATE
    SET value = EXCLUDED.value,
        updated_at = now();

    RETURN jsonb_build_object('bid_step', p_step);
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;

-- 4. 出价函数：加入台阶校验（其余逻辑与 12-05 版本一致）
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
