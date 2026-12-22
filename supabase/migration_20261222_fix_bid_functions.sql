-- ============================================================
-- 2026-12-22 修复：submit_bid 等函数被旧版本覆盖，导致定金重复冻结
--
-- 现象：已冻结 150（盲盒出价100 + 定金50）后再出价 100，冻结变成 250，
--       正确应为 200（150 + 100 - 定金50）。
-- 原因：库中运行的 submit_bid 是「不含定金扣减」的旧实现。
-- 处理：把 want_item / submit_bid / revoke_bid / settle_auction 全部重建为
--       带定金逻辑的完整版本，并内置身份校验（不再依赖 __inner 包装层）。
-- 幂等：可重复执行。
-- ============================================================

-- 1) 清掉所有同名重载（含 security 包装层产生的 __inner），避免版本混淆
DO $$
DECLARE
    r RECORD;
BEGIN
    FOR r IN
        SELECT p.oid::regprocedure AS sig
        FROM pg_proc p
        JOIN pg_namespace n ON n.oid = p.pronamespace
        WHERE n.nspname = 'public'
          AND p.proname IN (
              'submit_bid', 'submit_bid__inner',
              'revoke_bid', 'revoke_bid__inner',
              'settle_auction', 'settle_auction__inner',
              'want_item', 'want_item__inner'
          )
    LOOP
        EXECUTE 'DROP FUNCTION IF EXISTS ' || r.sig;
    END LOOP;
END $$;

-- ============ 2. 想要（交定金，冻结积分） ============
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
    PERFORM public._assert_self(p_employee_id);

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
    IF EXISTS (
        SELECT 1 FROM public.auction_deposits
        WHERE item_id = p_item_id AND employee_id = p_employee_id
    ) THEN
        RETURN QUERY
        SELECT e.current_points, e.locked_points, (e.current_points - e.locked_points)
        FROM public.employees e WHERE e.id = p_employee_id;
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
    SELECT e.current_points, e.locked_points, (e.current_points - e.locked_points)
    FROM public.employees e WHERE e.id = p_employee_id;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public, extensions, pg_temp;

-- ============ 3. 出价（定金计入出价，首次出价只追加差额） ============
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
    PERFORM public._assert_self(emp_id);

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
    SELECT e.current_points, e.locked_points, (e.current_points - e.locked_points)
    FROM public.employees e WHERE e.id = emp_id;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public, extensions, pg_temp;

-- ============ 4. 撤销出价：定金继续冻结，只退回追加部分 ============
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
    PERFORM public._assert_self(p_employee_id);

    SELECT role, name INTO v_role, v_name FROM public.employees WHERE id = p_employee_id;
    IF v_role IS NULL THEN
        RAISE EXCEPTION '员工不存在';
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
$$ LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public, extensions, pg_temp;

-- ============ 5. 结标：退回「交了定金但未出价」者的定金 ============
CREATE OR REPLACE FUNCTION public.settle_auction(itm_id UUID)
RETURNS TEXT AS $$
DECLARE
    v_winner_id UUID;
    v_win_pts INTEGER;
    v_name TEXT;
    v_is_trial BOOLEAN;
BEGIN
    PERFORM public._assert_role('{admin}'::text[]);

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
$$ LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public, extensions, pg_temp;

-- ============ 6. 权限（anon 需可调用：身份由函数内 _assert_* 校验） ============
REVOKE ALL ON FUNCTION public.want_item(UUID, UUID) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.submit_bid(UUID, UUID, INTEGER) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.revoke_bid(UUID, UUID) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.settle_auction(UUID) FROM PUBLIC;

GRANT EXECUTE ON FUNCTION public.want_item(UUID, UUID) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.submit_bid(UUID, UUID, INTEGER) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.revoke_bid(UUID, UUID) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.settle_auction(UUID) TO anon, authenticated;

-- ============ 7. 修正已产生的冻结偏差 ============
-- 按拍品逐件重算：同一件「出价含定金」，取两者较大值，避免定金被重复计入。
UPDATE public.employees e
SET locked_points = COALESCE((
    SELECT SUM(GREATEST(COALESCE(b.bid_points, 0), COALESCE(d.amount, 0)))
    FROM public.auction_items i
    LEFT JOIN public.auction_bids b
           ON b.item_id = i.id AND b.employee_id = e.id AND b.status = 'active'
    LEFT JOIN public.auction_deposits d
           ON d.item_id = i.id AND d.employee_id = e.id
    WHERE i.status = 'active'
      AND (b.bid_points IS NOT NULL OR d.amount IS NOT NULL)
), 0);

NOTIFY pgrst, 'reload schema';
