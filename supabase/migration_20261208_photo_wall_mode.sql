-- ============================================
-- 2026-12-08 展示大屏新增「照片墙」模式
-- 模式：idle（待机）/ game（游戏）/ auction（拍卖）/ photos（照片墙）
-- 需在 Supabase 控制台 SQL Editor 中手动执行
-- ============================================

CREATE OR REPLACE FUNCTION public.get_display_mode()
RETURNS TEXT AS $$
DECLARE
    v_mode TEXT;
BEGIN
    SELECT COALESCE(value->>'mode', 'idle') INTO v_mode
    FROM public.app_settings
    WHERE key = 'display_mode';

    IF v_mode NOT IN ('idle', 'game', 'auction', 'photos') THEN
        v_mode := 'idle';
    END IF;

    RETURN COALESCE(v_mode, 'idle');
END;
$$ LANGUAGE plpgsql SECURITY DEFINER STABLE;

CREATE OR REPLACE FUNCTION public.set_display_mode(
    p_mode TEXT,
    p_operator_id UUID
)
RETURNS TEXT AS $$
DECLARE
    v_role TEXT;
    v_mode TEXT;
BEGIN
    v_mode := lower(COALESCE(p_mode, 'idle'));

    IF v_mode NOT IN ('idle', 'game', 'auction', 'photos') THEN
        RAISE EXCEPTION '无效的大屏模式：%', p_mode;
    END IF;

    SELECT role INTO v_role FROM public.employees WHERE id = p_operator_id;
    IF COALESCE(v_role, '') NOT IN ('admin', 'display') THEN
        RAISE EXCEPTION '没有切换大屏画面的权限';
    END IF;

    INSERT INTO public.app_settings(key, value, updated_at)
    VALUES ('display_mode', jsonb_build_object('mode', v_mode), now())
    ON CONFLICT (key) DO UPDATE
    SET value = EXCLUDED.value,
        updated_at = now();

    RETURN v_mode;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;
