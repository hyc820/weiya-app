-- ============================================
-- 2026-12-21 数钱大作战：统一开赛倒计时 + 成绩可覆盖更新
-- 1) start_game_session 加入 3 秒准备窗口：
--    开赛后所有手机数到同一个开赛时刻（start_at = now()+3s），
--    结束时刻 end_at = start_at + 游戏时长，大家同时开始、同时结束。
-- 2) submit_game_score 改为可覆盖更新：
--    游戏中每 3 秒同步的实时成绩、以及结束时的最终成绩都生效，
--    修复「成绩只记录第一次、最终成绩被拒绝」的问题。
-- 仅在 Supabase 控制台 SQL Editor 手动执行一次。
-- ============================================

-- ---------- 1. 开始比赛：加 3 秒准备窗口 ----------
CREATE OR REPLACE FUNCTION public.start_game_session(
    p_session_id UUID,
    p_operator_id UUID
)
RETURNS TEXT AS $$
DECLARE
    v_role TEXT;
    v_status TEXT;
    v_duration INTEGER;
    v_start TIMESTAMPTZ;
BEGIN
    SELECT role INTO v_role FROM public.employees WHERE id = p_operator_id;
    IF COALESCE(v_role, '') <> 'admin' THEN
        RAISE EXCEPTION '只有管理员可以开始热场游戏';
    END IF;

    SELECT status, duration_seconds INTO v_status, v_duration
    FROM public.game_sessions WHERE id = p_session_id FOR UPDATE;

    IF v_status IS NULL THEN
        RAISE EXCEPTION '比赛不存在';
    END IF;
    IF v_status <> 'waiting' THEN
        RAISE EXCEPTION '只有待开始的比赛可以开始（已结束的请复制配置新建一局）';
    END IF;

    DELETE FROM public.game_scores WHERE session_id = p_session_id;

    -- 3 秒准备窗口：所有手机数到同一个开赛时刻
    v_start := now() + interval '3 seconds';
    UPDATE public.game_sessions
    SET status = 'running',
        start_at = v_start,
        end_at = v_start + make_interval(secs => v_duration),
        settled_at = NULL
    WHERE id = p_session_id;

    RETURN '比赛已开始（3 秒准备 + ' || v_duration || ' 秒游戏）';
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;

-- ---------- 2. 提交成绩：可覆盖更新 ----------
CREATE OR REPLACE FUNCTION public.submit_game_score(
    p_session_id UUID,
    p_employee_id UUID,
    p_score INTEGER,
    p_taps INTEGER,
    p_max_combo INTEGER
)
RETURNS TABLE(
    rank_no BIGINT,
    score INTEGER,
    total_players BIGINT,
    reward_points INTEGER
) AS $$
DECLARE
    v_status TEXT;
    v_end TIMESTAMPTZ;
BEGIN
    SELECT status, end_at INTO v_status, v_end
    FROM public.game_sessions WHERE id = p_session_id;

    IF v_status IS NULL THEN
        RAISE EXCEPTION '比赛不存在';
    END IF;
    IF v_status <> 'running' THEN
        RAISE EXCEPTION '当前比赛不在进行中';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM public.employees WHERE id = p_employee_id) THEN
        RAISE EXCEPTION '员工不存在';
    END IF;
    IF now() > v_end + interval '6 seconds' THEN
        RAISE EXCEPTION '本局已结束，成绩未能提交';
    END IF;
    IF p_score IS NULL OR p_taps IS NULL OR p_max_combo IS NULL
       OR p_score < 0 OR p_taps < 0 OR p_max_combo < 0 THEN
        RAISE EXCEPTION '成绩数据无效';
    END IF;
    IF p_taps > 5000 OR p_max_combo > p_taps OR p_score > p_taps * 200 THEN
        RAISE EXCEPTION '成绩数据异常';
    END IF;
    IF p_taps = 0 THEN
        RAISE EXCEPTION '本局未点击钞票，不计入排名';
    END IF;

    INSERT INTO public.game_scores(session_id, employee_id, score, taps, max_combo)
    VALUES (p_session_id, p_employee_id, p_score, p_taps, p_max_combo)
    ON CONFLICT (session_id, employee_id) DO UPDATE
    SET score = EXCLUDED.score,
        taps = EXCLUDED.taps,
        max_combo = EXCLUDED.max_combo,
        submitted_at = now();

    RETURN QUERY
    WITH ranked AS (
        SELECT s.employee_id,
               ROW_NUMBER() OVER (ORDER BY s.score DESC, s.max_combo DESC, s.submitted_at ASC) AS rn
        FROM public.game_scores s
        WHERE s.session_id = p_session_id AND s.is_valid = true AND s.taps > 0
    )
    SELECT r.rn, p_score,
           (SELECT COUNT(*) FROM public.game_scores WHERE session_id = p_session_id AND taps > 0),
           0
    FROM ranked r
    WHERE r.employee_id = p_employee_id;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;
