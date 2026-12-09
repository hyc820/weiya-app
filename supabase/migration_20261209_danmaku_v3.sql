-- ============================================
-- 2026-12-09 修复：官方高亮弹幕被敏感词过滤
-- 现象：官方弹幕发送成功、后台能看到，但大屏不显示；
--       因为 get_danmaku 读取时对所有弹幕（含官方）套用了敏感词过滤。
-- 处理：官方弹幕（is_highlight = true）不参与读取时的敏感词过滤，
--       与「发送时不受敏感词限制」保持一致。
-- 执行：在 Supabase 控制台 SQL Editor 中手动执行一次，无需重新部署前端。
-- 注意：需在 migration_20261209_danmaku_v2.sql 之后执行。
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
