-- ============================================
-- 2026-12-09 敏感词变更后实时移除正在飘屏的弹幕
-- 背景：大屏/员工端的弹幕列表存在内存中，词库更新后已在飘的命中项
--       要等动画结束才消失。
-- 处理：新增 get_danmaku_version() 返回词库保存时间；前端轮询发现版本
--       变化后重新拉取公开弹幕列表（该列表已按敏感词过滤），命中项立即移除。
-- 说明：只新增一个只读函数，不改表结构、不动数据。
-- 执行：在 Supabase 控制台 SQL Editor 中手动执行一次。
--       执行后再部署前端，两站需同时更新。
-- ============================================

CREATE OR REPLACE FUNCTION public.get_danmaku_version()
RETURNS TEXT AS $$
    SELECT COALESCE(updated_at::text, '')
    FROM public.app_settings
    WHERE key = 'danmaku_blocked_words';
$$ LANGUAGE sql SECURITY DEFINER STABLE SET search_path = public;
