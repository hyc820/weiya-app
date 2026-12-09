-- ============================================
-- 2026-12-09 弹幕大屏观感与现场管控升级
-- 1. danmaku 表新增 is_highlight（官方高亮弹幕）
-- 2. 新增 danmaku_config（大屏弹幕密度 / 速度）
-- 3. 新增 get_danmaku_config / set_danmaku_config
-- 4. 新增 send_official_danmaku（管理员官方弹幕，不受 3 秒限频与敏感词限制）
-- 5. get_danmaku / get_danmaku_admin 返回 is_highlight
-- 6. send_danmaku 返回 is_highlight
-- 执行：在 Supabase 控制台 SQL Editor 中手动执行一次。
-- 注意：本文件需在其他 migration_20261209_danmaku*.sql 之后执行。
-- ============================================

ALTER TABLE public.danmaku
    ADD COLUMN IF NOT EXISTS is_highlight BOOLEAN NOT NULL DEFAULT false;

INSERT INTO public.app_settings(key, value, updated_at)
VALUES ('danmaku_config', jsonb_build_object('speed', 1, 'density', 1), now())
ON CONFLICT (key) DO NOTHING;

-- 大屏弹幕节奏配置（公开）
CREATE OR REPLACE FUNCTION public.get_danmaku_config()
RETURNS JSONB AS $$
DECLARE
    v_value JSONB;
    v_speed NUMERIC;
    v_density NUMERIC;
BEGIN
    SELECT value INTO v_value
    FROM public.app_settings WHERE key = 'danmaku_config';

    v_speed := COALESCE((v_value->>'speed')::NUMERIC, 1);
    v_density := COALESCE((v_value->>'density')::NUMERIC, 1);

    RETURN jsonb_build_object(
        'speed', LEAST(1.5, GREATEST(0.6, v_speed)),
        'density', LEAST(1.6, GREATEST(0.5, v_density))
    );
END;
$$ LANGUAGE plpgsql SECURITY DEFINER STABLE SET search_path = public;

-- 管理员保存大屏弹幕节奏
CREATE OR REPLACE FUNCTION public.set_danmaku_config(
    p_operator_id UUID,
    p_speed NUMERIC,
    p_density NUMERIC
)
RETURNS JSONB AS $$
DECLARE
    v_role TEXT;
    v_speed NUMERIC;
    v_density NUMERIC;
BEGIN
    SELECT e.role INTO v_role FROM public.employees e WHERE e.id = p_operator_id;
    IF COALESCE(v_role, '') <> 'admin' THEN
        RAISE EXCEPTION '只有管理员可以调整弹幕节奏';
    END IF;

    v_speed := LEAST(1.5, GREATEST(0.6, COALESCE(p_speed, 1)));
    v_density := LEAST(1.6, GREATEST(0.5, COALESCE(p_density, 1)));

    INSERT INTO public.app_settings(key, value, updated_at)
    VALUES ('danmaku_config', jsonb_build_object('speed', v_speed, 'density', v_density), now())
    ON CONFLICT (key) DO UPDATE
    SET value = EXCLUDED.value,
        updated_at = now();

    RETURN jsonb_build_object('speed', v_speed, 'density', v_density);
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;

-- 发送弹幕（员工），返回值补充 is_highlight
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

    SELECT created_at INTO v_last
    FROM public.danmaku
    WHERE employee_id = p_employee_id
    ORDER BY id DESC
    LIMIT 1;

    IF v_last IS NOT NULL AND now() - v_last < interval '3 seconds' THEN
        RAISE EXCEPTION '发送太快，请 3 秒后再试';
    END IF;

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

    INSERT INTO public.danmaku(employee_id, name, department, content, is_highlight)
    VALUES (p_employee_id, v_name, v_department, v_content, false)
    RETURNING * INTO v_row;

    RETURN jsonb_build_object(
        'id', v_row.id,
        'name', v_row.name,
        'department', v_row.department,
        'content', v_row.content,
        'is_highlight', v_row.is_highlight,
        'created_at', v_row.created_at
    );
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;

-- 管理员发送官方高亮弹幕（不受 3 秒限频和敏感词限制）
CREATE OR REPLACE FUNCTION public.send_official_danmaku(
    p_operator_id UUID,
    p_content TEXT
)
RETURNS JSONB AS $$
DECLARE
    v_role TEXT;
    v_name TEXT;
    v_department TEXT;
    v_content TEXT;
    v_row public.danmaku;
BEGIN
    SELECT role, name, department INTO v_role, v_name, v_department
    FROM public.employees WHERE id = p_operator_id;

    IF COALESCE(v_role, '') <> 'admin' THEN
        RAISE EXCEPTION '只有管理员可以发送官方弹幕';
    END IF;

    v_content := btrim(regexp_replace(COALESCE(p_content, ''), '[\r\n\t]+', ' ', 'g'));
    IF v_content = '' THEN
        RAISE EXCEPTION '弹幕内容不能为空';
    END IF;
    IF char_length(v_content) > 50 THEN
        RAISE EXCEPTION '弹幕最多 50 个字';
    END IF;

    INSERT INTO public.danmaku(employee_id, name, department, content, is_highlight)
    VALUES (p_operator_id, v_name, v_department, v_content, true)
    RETURNING * INTO v_row;

    RETURN jsonb_build_object(
        'id', v_row.id,
        'name', v_row.name,
        'department', v_row.department,
        'content', v_row.content,
        'is_highlight', v_row.is_highlight,
        'created_at', v_row.created_at
    );
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;

-- 公开弹幕列表：返回 is_highlight，并继续按敏感词过滤
DROP FUNCTION IF EXISTS public.get_danmaku(BIGINT, INTEGER);

CREATE FUNCTION public.get_danmaku(
    p_after_id BIGINT DEFAULT NULL,
    p_limit INTEGER DEFAULT 50
)
RETURNS TABLE (
    id BIGINT,
    name TEXT,
    department TEXT,
    content TEXT,
    is_highlight BOOLEAN,
    created_at TIMESTAMPTZ
) AS $$
DECLARE
    v_words TEXT;
BEGIN
    SELECT value->>'words' INTO v_words
    FROM public.app_settings WHERE key = 'danmaku_blocked_words';

    RETURN QUERY
    SELECT d.id, d.name, d.department, d.content, d.is_highlight, d.created_at
    FROM (
        SELECT t.id, t.name, t.department, t.content, t.is_highlight, t.created_at
        FROM public.danmaku t
        WHERE (p_after_id IS NULL OR t.id > p_after_id)
          AND (
              t.is_highlight
              OR COALESCE(v_words, '') = ''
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

-- 管理员弹幕列表：返回 is_highlight
DROP FUNCTION IF EXISTS public.get_danmaku_admin(UUID);

CREATE FUNCTION public.get_danmaku_admin(p_operator_id UUID)
RETURNS TABLE (
    id BIGINT,
    name TEXT,
    department TEXT,
    content TEXT,
    is_highlight BOOLEAN,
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
    SELECT d.id, d.name, d.department, d.content, d.is_highlight, d.created_at
    FROM public.danmaku d
    ORDER BY d.id DESC
    LIMIT 200;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER STABLE SET search_path = public;
