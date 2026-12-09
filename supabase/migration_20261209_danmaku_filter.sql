-- ============================================
-- 2026-12-09 敏感词历史弹幕过滤
-- 背景：原逻辑只在发送时拦截，已发送的历史弹幕即使命中敏感词也不会处理。
-- 处理：get_danmaku 读取时按当前敏感词库过滤，命中的历史弹幕不再出现在
--       大屏和员工弹幕墙；数据库仍保留记录，后台可查看和手动删除。
--       把词从词库移除后，对应历史弹幕会重新可见。
-- 执行：在 Supabase 控制台 SQL Editor 中手动执行一次，无需重新部署前端。
-- ============================================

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
