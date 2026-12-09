-- ============================================
-- 2026-12-09 现场弹幕
-- 功能：员工发送弹幕，大屏所有画面叠加显示
-- 模式：off（关闭）/ top（顶部）/ bottom（底部）/ full（全屏）
-- 规则：单条正文最多 50 字；同一员工 3 秒内只能发 1 条；
--       服务端敏感词过滤（词库由管理员维护）
-- 安全：danmaku 表开启 RLS 且不开放任何直接读写，
--       全部读写通过 SECURITY DEFINER 函数完成
-- 执行：在 Supabase 控制台 SQL Editor 中手动执行一次
-- ============================================

CREATE TABLE IF NOT EXISTS public.danmaku (
    id BIGSERIAL PRIMARY KEY,
    employee_id UUID NOT NULL REFERENCES public.employees(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    department TEXT,
    content TEXT NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS danmaku_created_idx ON public.danmaku (created_at DESC);
CREATE INDEX IF NOT EXISTS danmaku_employee_idx ON public.danmaku (employee_id, created_at DESC);

ALTER TABLE public.danmaku ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.danmaku FROM anon, authenticated;

-- 默认设置：弹幕关闭、敏感词库为空
INSERT INTO public.app_settings(key, value, updated_at)
VALUES ('danmaku_mode', jsonb_build_object('mode', 'off'), now())
ON CONFLICT (key) DO NOTHING;

INSERT INTO public.app_settings(key, value, updated_at)
VALUES ('danmaku_blocked_words', jsonb_build_object('words', ''), now())
ON CONFLICT (key) DO NOTHING;

-- 读取大屏弹幕显示模式（公开）
CREATE OR REPLACE FUNCTION public.get_danmaku_mode()
RETURNS TEXT AS $$
DECLARE
    v_mode TEXT;
BEGIN
    SELECT COALESCE(value->>'mode', 'off') INTO v_mode
    FROM public.app_settings
    WHERE key = 'danmaku_mode';

    IF v_mode NOT IN ('off', 'top', 'bottom', 'full') THEN
        v_mode := 'off';
    END IF;

    RETURN COALESCE(v_mode, 'off');
END;
$$ LANGUAGE plpgsql SECURITY DEFINER STABLE SET search_path = public;

-- 敏感词库版本号（保存时间），用于大屏实时移除命中弹幕
CREATE OR REPLACE FUNCTION public.get_danmaku_version()
RETURNS TEXT AS $$
    SELECT COALESCE(updated_at::text, '')
    FROM public.app_settings
    WHERE key = 'danmaku_blocked_words';
$$ LANGUAGE sql SECURITY DEFINER STABLE SET search_path = public;

-- 切换大屏弹幕模式（管理员或展示账号）
CREATE OR REPLACE FUNCTION public.set_danmaku_mode(
    p_mode TEXT,
    p_operator_id UUID
)
RETURNS TEXT AS $$
DECLARE
    v_role TEXT;
    v_mode TEXT;
BEGIN
    v_mode := lower(COALESCE(p_mode, 'off'));
    IF v_mode NOT IN ('off', 'top', 'bottom', 'full') THEN
        RAISE EXCEPTION '无效的弹幕模式：%', p_mode;
    END IF;

    SELECT role INTO v_role FROM public.employees WHERE id = p_operator_id;
    IF COALESCE(v_role, '') NOT IN ('admin', 'display') THEN
        RAISE EXCEPTION '没有切换弹幕模式的权限';
    END IF;

    INSERT INTO public.app_settings(key, value, updated_at)
    VALUES ('danmaku_mode', jsonb_build_object('mode', v_mode), now())
    ON CONFLICT (key) DO UPDATE
    SET value = EXCLUDED.value,
        updated_at = now();

    RETURN v_mode;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;

-- 发送弹幕（员工）
CREATE OR REPLACE FUNCTION public.send_danmaku(
    p_employee_id UUID,
    p_content TEXT
)
RETURNS JSONB AS $$
DECLARE
    v_role TEXT;
    v_name TEXT;
    v_department TEXT;
    v_content TEXT;
    v_last TIMESTAMPTZ;
    v_words TEXT;
    v_row public.danmaku;
BEGIN
    SELECT role, name, department INTO v_role, v_name, v_department
    FROM public.employees WHERE id = p_employee_id;

    IF v_name IS NULL THEN
        RAISE EXCEPTION '员工不存在';
    END IF;
    IF v_role = 'display' THEN
        RAISE EXCEPTION '展示账号不能发送弹幕';
    END IF;

    v_content := btrim(regexp_replace(COALESCE(p_content, ''), '[\r\n\t]+', ' ', 'g'));
    IF v_content = '' THEN
        RAISE EXCEPTION '弹幕内容不能为空';
    END IF;
    IF char_length(v_content) > 50 THEN
        RAISE EXCEPTION '弹幕最多 50 个字';
    END IF;

    -- 同一员工 3 秒限频
    SELECT created_at INTO v_last
    FROM public.danmaku
    WHERE employee_id = p_employee_id
    ORDER BY id DESC
    LIMIT 1;

    IF v_last IS NOT NULL AND now() - v_last < interval '3 seconds' THEN
        RAISE EXCEPTION '发送太快，请 3 秒后再试';
    END IF;

    -- 敏感词过滤（按逗号、中文逗号、换行分隔）
    SELECT value->>'words' INTO v_words
    FROM public.app_settings WHERE key = 'danmaku_blocked_words';

    IF COALESCE(v_words, '') <> '' THEN
        IF EXISTS (
            SELECT 1
            FROM unnest(regexp_split_to_array(v_words, '[,，\n\r]+')) AS w
            WHERE length(trim(w)) > 0
              AND position(lower(trim(w)) IN lower(v_content)) > 0
        ) THEN
            RAISE EXCEPTION '弹幕包含不允许的词语';
        END IF;
    END IF;

    INSERT INTO public.danmaku(employee_id, name, department, content)
    VALUES (p_employee_id, v_name, v_department, v_content)
    RETURNING * INTO v_row;

    RETURN jsonb_build_object(
        'id', v_row.id,
        'name', v_row.name,
        'department', v_row.department,
        'content', v_row.content,
        'created_at', v_row.created_at
    );
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;

-- 增量拉取弹幕（公开）
-- p_after_id 为空：返回最近 p_limit 条；否则返回 id 大于 p_after_id 的新弹幕
CREATE OR REPLACE FUNCTION public.get_danmaku(
    p_after_id BIGINT DEFAULT NULL,
    p_limit INTEGER DEFAULT 50
)
RETURNS TABLE (
    id BIGINT,
    name TEXT,
    department TEXT,
    content TEXT,
    created_at TIMESTAMPTZ
) AS $$
DECLARE
    v_words TEXT;
BEGIN
    -- 读取当前敏感词库：历史弹幕命中也一并从公开列表隐藏
    SELECT value->>'words' INTO v_words
    FROM public.app_settings WHERE key = 'danmaku_blocked_words';

    RETURN QUERY
    SELECT d.id, d.name, d.department, d.content, d.created_at
    FROM (
        SELECT t.id, t.name, t.department, t.content, t.created_at
        FROM public.danmaku t
        WHERE (p_after_id IS NULL OR t.id > p_after_id)
          AND (
              COALESCE(v_words, '') = ''
              OR NOT EXISTS (
                  SELECT 1
                  FROM unnest(regexp_split_to_array(v_words, '[,，\n\r]+')) AS w
                  WHERE length(trim(w)) > 0
                    AND position(lower(trim(w)) IN lower(t.content)) > 0
              )
          )
        ORDER BY t.id DESC
        LIMIT GREATEST(1, LEAST(COALESCE(p_limit, 50), 200))
    ) d
    ORDER BY d.id ASC;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER STABLE SET search_path = public;

-- 管理员弹幕列表（最近 200 条）
CREATE OR REPLACE FUNCTION public.get_danmaku_admin(p_operator_id UUID)
RETURNS TABLE (
    id BIGINT,
    name TEXT,
    department TEXT,
    content TEXT,
    created_at TIMESTAMPTZ
) AS $$
DECLARE
    v_role TEXT;
BEGIN
    SELECT e.role INTO v_role FROM public.employees e WHERE e.id = p_operator_id;
    IF COALESCE(v_role, '') <> 'admin' THEN
        RAISE EXCEPTION '只有管理员可以查看弹幕列表';
    END IF;

    RETURN QUERY
    SELECT d.id, d.name, d.department, d.content, d.created_at
    FROM public.danmaku d
    ORDER BY d.id DESC
    LIMIT 200;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER STABLE SET search_path = public;

-- 管理员删除单条弹幕
CREATE OR REPLACE FUNCTION public.delete_danmaku(
    p_id BIGINT,
    p_operator_id UUID
)
RETURNS TEXT AS $$
DECLARE
    v_role TEXT;
BEGIN
    SELECT role INTO v_role FROM public.employees WHERE id = p_operator_id;
    IF COALESCE(v_role, '') <> 'admin' THEN
        RAISE EXCEPTION '只有管理员可以删除弹幕';
    END IF;

    DELETE FROM public.danmaku WHERE id = p_id;
    RETURN '弹幕已删除';
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;

-- 管理员清空全部弹幕
CREATE OR REPLACE FUNCTION public.clear_danmaku(p_operator_id UUID)
RETURNS TEXT AS $$
DECLARE
    v_role TEXT;
    v_count INTEGER;
BEGIN
    SELECT role INTO v_role FROM public.employees WHERE id = p_operator_id;
    IF COALESCE(v_role, '') <> 'admin' THEN
        RAISE EXCEPTION '只有管理员可以清空弹幕';
    END IF;

    DELETE FROM public.danmaku WHERE true;
    GET DIAGNOSTICS v_count = ROW_COUNT;
    RETURN '已清空 ' || v_count || ' 条弹幕';
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;

-- 管理员读取弹幕设置（模式 + 敏感词）
CREATE OR REPLACE FUNCTION public.get_danmaku_settings(p_operator_id UUID)
RETURNS JSONB AS $$
DECLARE
    v_role TEXT;
    v_mode TEXT;
    v_words TEXT;
BEGIN
    SELECT role INTO v_role FROM public.employees WHERE id = p_operator_id;
    IF COALESCE(v_role, '') <> 'admin' THEN
        RAISE EXCEPTION '只有管理员可以查看弹幕设置';
    END IF;

    SELECT COALESCE(value->>'words', '') INTO v_words
    FROM public.app_settings WHERE key = 'danmaku_blocked_words';

    RETURN jsonb_build_object(
        'mode', public.get_danmaku_mode(),
        'words', COALESCE(v_words, '')
    );
END;
$$ LANGUAGE plpgsql SECURITY DEFINER STABLE SET search_path = public;

-- 管理员保存敏感词库（逗号或换行分隔）
CREATE OR REPLACE FUNCTION public.set_danmaku_blocked_words(
    p_operator_id UUID,
    p_words TEXT
)
RETURNS TEXT AS $$
DECLARE
    v_role TEXT;
BEGIN
    SELECT role INTO v_role FROM public.employees WHERE id = p_operator_id;
    IF COALESCE(v_role, '') <> 'admin' THEN
        RAISE EXCEPTION '只有管理员可以修改敏感词库';
    END IF;

    INSERT INTO public.app_settings(key, value, updated_at)
    VALUES ('danmaku_blocked_words', jsonb_build_object('words', COALESCE(p_words, '')), now())
    ON CONFLICT (key) DO UPDATE
    SET value = EXCLUDED.value,
        updated_at = now();

    RETURN '敏感词库已保存';
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;

-- ============================================
-- 活动重置：把弹幕一并清空，并在预览里显示条数
-- 基于 migration_20261207_reset_activity_fix.sql 的最新版本
-- ============================================

CREATE OR REPLACE FUNCTION public.get_activity_reset_preview(p_operator_id UUID)
RETURNS JSONB AS $$
DECLARE
    v_role TEXT;
BEGIN
    SELECT role INTO v_role FROM public.employees WHERE id = p_operator_id;
    IF COALESCE(v_role, '') <> 'admin' THEN
        RAISE EXCEPTION '只有管理员可以查看活动数据统计';
    END IF;

    RETURN jsonb_build_object(
        'employees', (SELECT count(*) FROM public.employees),
        'checked_in', (SELECT count(*) FROM public.employees WHERE has_checked_in),
        'total_points', (SELECT COALESCE(SUM(current_points), 0) FROM public.employees WHERE role <> 'display'),
        'point_history', (SELECT count(*) FROM public.point_history),
        'game_record', (SELECT count(*) FROM public.game_record),
        'game_sessions', (SELECT count(*) FROM public.game_sessions),
        'game_scores', (SELECT count(*) FROM public.game_scores),
        'lobby_presence', (SELECT count(*) FROM public.game_lobby_presence),
        'auction_items', (SELECT count(*) FROM public.auction_items),
        'trial_items', (SELECT count(*) FROM public.auction_items WHERE is_trial),
        'auction_bids', (SELECT count(*) FROM public.auction_bids),
        'auction_bid_logs', (SELECT count(*) FROM public.auction_bid_logs),
        'auction_winners', (SELECT count(*) FROM public.auction_winners),
        'danmaku', (SELECT count(*) FROM public.danmaku)
    );
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public STABLE;

CREATE OR REPLACE FUNCTION public.reset_activity_data(
    p_operator_id UUID,
    p_confirm TEXT
)
RETURNS JSONB AS $$
DECLARE
    v_role TEXT;
    v_operator_name TEXT;
    v_result JSONB;
BEGIN
    SELECT role, name INTO v_role, v_operator_name
    FROM public.employees WHERE id = p_operator_id;

    IF COALESCE(v_role, '') <> 'admin' THEN
        RAISE EXCEPTION '只有管理员可以重置活动数据';
    END IF;
    IF p_confirm IS DISTINCT FROM '重置活动' THEN
        RAISE EXCEPTION '确认文字不正确，请输入「重置活动」';
    END IF;

    v_result := jsonb_build_object(
        'employees', (SELECT count(*) FROM public.employees),
        'checked_in', (SELECT count(*) FROM public.employees WHERE has_checked_in),
        'total_points', (SELECT COALESCE(SUM(current_points), 0) FROM public.employees WHERE role <> 'display'),
        'point_history', (SELECT count(*) FROM public.point_history),
        'game_record', (SELECT count(*) FROM public.game_record),
        'game_sessions', (SELECT count(*) FROM public.game_sessions),
        'game_scores', (SELECT count(*) FROM public.game_scores),
        'lobby_presence', (SELECT count(*) FROM public.game_lobby_presence),
        'auction_items', (SELECT count(*) FROM public.auction_items),
        'trial_items', (SELECT count(*) FROM public.auction_items WHERE is_trial),
        'auction_bids', (SELECT count(*) FROM public.auction_bids),
        'auction_bid_logs', (SELECT count(*) FROM public.auction_bid_logs),
        'auction_winners', (SELECT count(*) FROM public.auction_winners),
        'danmaku', (SELECT count(*) FROM public.danmaku)
    );

    -- 清空活动数据（拍品删除会级联删除出价、出价流水、得标、盲盒秘密）
    DELETE FROM public.game_lobby_presence WHERE true;
    DELETE FROM public.game_sessions WHERE true;
    DELETE FROM public.game_record WHERE true;
    DELETE FROM public.point_history WHERE true;
    DELETE FROM public.auction_items WHERE true;
    DELETE FROM public.danmaku WHERE true;

    UPDATE public.employees
    SET current_points = 0,
        locked_points = 0,
        rank_no = NULL,
        has_checked_in = false,
        check_in_time = NULL,
        game_bonus_awarded = false
    WHERE true;

    ALTER SEQUENCE IF EXISTS public.auction_blind_no_seq RESTART WITH 1;
    ALTER SEQUENCE IF EXISTS public.auction_item_no_seq RESTART WITH 1;

    -- 大屏回到待机、弹幕关闭
    INSERT INTO public.app_settings(key, value, updated_at)
    VALUES ('display_mode', jsonb_build_object('mode', 'idle'), now())
    ON CONFLICT (key) DO UPDATE
    SET value = EXCLUDED.value,
        updated_at = now();

    INSERT INTO public.app_settings(key, value, updated_at)
    VALUES ('danmaku_mode', jsonb_build_object('mode', 'off'), now())
    ON CONFLICT (key) DO UPDATE
    SET value = EXCLUDED.value,
        updated_at = now();

    INSERT INTO public.system_logs(action, operator, target, detail)
    VALUES ('reset_activity', v_operator_name, '活动数据', v_result::text);

    RETURN v_result;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;
