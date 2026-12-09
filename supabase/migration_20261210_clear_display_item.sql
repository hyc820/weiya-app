-- 清除大屏当前拍品（回到「等待上架拍品」状态）
-- 背景：管理员后台需要能选择「无」，让大屏回到等待上架，而不是始终有一件拍品上屏。
-- 执行方式：在 Supabase SQL Editor 中执行一次。

CREATE OR REPLACE FUNCTION public.clear_display_item(
    p_operator_id UUID
)
RETURNS TEXT AS $$
DECLARE
    v_role TEXT;
BEGIN
    SELECT role INTO v_role FROM public.employees WHERE id = p_operator_id;
    IF COALESCE(v_role, '') <> 'admin' THEN
        RAISE EXCEPTION '只有管理员可以设置大屏当前拍品';
    END IF;

    -- 清除当前拍品标记与历史结标停留，大屏回到等待上架
    UPDATE public.auction_items
    SET is_current = false
    WHERE is_current = true;

    DELETE FROM public.app_settings WHERE key = 'display_hold_item';

    RETURN '大屏已回到等待上架拍品状态';
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;
