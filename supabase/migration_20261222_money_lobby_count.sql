-- ============================================
-- 2026-12-22 数钱大作战：把「当前等待人数」合并进 get_current_game_session
-- 背景：进入数钱页原本要两次串行请求（读本局 + 心跳取等待人数），约 2 秒。
-- 处理：在 get_current_game_session 返回中新增 lobby_count 字段，
--       进入页面一次请求即可同时拿到「本局信息 + 当前等待人数」。
--       心跳 heartbeat_game_lobby 仍保留（用于报到写在线记录 + 持续刷新人数）。
-- 执行：Supabase 控制台 SQL Editor 手动执行一次（幂等，可重复执行）。
-- ============================================

-- 新增返回字段会改变 OUT 行类型，无法用 CREATE OR REPLACE 直接覆盖，需先 DROP
DROP FUNCTION IF EXISTS public.get_current_game_session();

CREATE OR REPLACE FUNCTION public.get_current_game_session()
RETURNS TABLE(
    id UUID,
    title TEXT,
    duration_seconds INTEGER,
    status TEXT,
    start_at TIMESTAMPTZ,
    end_at TIMESTAMPTZ,
    rewards JSONB,
    settled_at TIMESTAMPTZ,
    server_now TIMESTAMPTZ,
    participant_count BIGINT,
    lobby_count BIGINT
) AS $$
BEGIN
    RETURN QUERY
    SELECT s.id, s.title, s.duration_seconds, s.status, s.start_at, s.end_at, s.rewards,
           s.settled_at, now() AS server_now,
           (SELECT COUNT(*) FROM public.game_scores gs WHERE gs.session_id = s.id AND gs.taps > 0) AS participant_count,
           (SELECT COUNT(*)
            FROM public.game_lobby_presence p
            JOIN public.employees e ON e.id = p.employee_id
            WHERE p.session_id = s.id
              AND p.last_seen > now() - interval '30 seconds'
              AND e.role <> 'display') AS lobby_count
    FROM public.game_sessions s
    ORDER BY s.created_at DESC
    LIMIT 1;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER STABLE;
