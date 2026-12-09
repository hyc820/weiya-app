-- ============================================
-- 2026-12-09 修复：弹幕管理页报错
-- 错误：column reference "id" is ambiguous (SQLSTATE 42702)
-- 原因：get_danmaku_admin 的返回列包含 id，函数内部查询管理员角色时
--       使用了未限定的 id，PostgreSQL 无法区分返回字段与员工表字段。
-- 处理：给员工表加别名并限定 e.id，其余逻辑不变。
-- 执行：在 Supabase 控制台 SQL Editor 中手动执行一次即可，无需重新部署前端。
-- ============================================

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
