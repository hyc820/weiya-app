-- ============================================
-- 2026-12-06 拍品图片：管理员上传图片
-- 1) 创建公开存储桶 auction-images，允许匿名上传（管理员页面使用）
-- 2) create_auction_item 增加 p_image_url 参数
-- 3) 新增 update_auction_item_image 供已有拍品补图/换图
-- ============================================

-- 1) 存储桶：公开读，限制图片类型与 5MB
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES (
    'auction-images',
    'auction-images',
    true,
    5242880,
    ARRAY['image/jpeg', 'image/png', 'image/webp', 'image/gif']
)
ON CONFLICT (id) DO UPDATE
SET public = EXCLUDED.public,
    file_size_limit = EXCLUDED.file_size_limit,
    allowed_mime_types = EXCLUDED.allowed_mime_types;

-- 2) 存储策略（匿名上传 + 读取）
DROP POLICY IF EXISTS "auction_images_insert" ON storage.objects;
CREATE POLICY "auction_images_insert" ON storage.objects
    FOR INSERT TO anon, authenticated
    WITH CHECK (bucket_id = 'auction-images');

DROP POLICY IF EXISTS "auction_images_select" ON storage.objects;
CREATE POLICY "auction_images_select" ON storage.objects
    FOR SELECT TO anon, authenticated
    USING (bucket_id = 'auction-images');

-- 3) 新建拍品支持图片
DROP FUNCTION IF EXISTS public.create_auction_item(TEXT, INTEGER, TIMESTAMPTZ, TIMESTAMPTZ, BOOLEAN, BOOLEAN);

CREATE OR REPLACE FUNCTION public.create_auction_item(
    p_name TEXT,
    p_base INTEGER,
    p_start TIMESTAMPTZ,
    p_end TIMESTAMPTZ,
    p_is_blind BOOLEAN DEFAULT false,
    p_is_trial BOOLEAN DEFAULT false,
    p_image_url TEXT DEFAULT NULL
)
RETURNS UUID AS $$
DECLARE
    v_id UUID;
    v_blind_no INTEGER;
    v_is_blind BOOLEAN := COALESCE(p_is_blind, false);
    v_is_trial BOOLEAN := COALESCE(p_is_trial, false);
    v_display_name TEXT;
    v_has_current BOOLEAN;
    v_image_url TEXT := NULLIF(trim(COALESCE(p_image_url, '')), '');
BEGIN
    IF p_name IS NULL OR length(trim(p_name)) = 0 THEN
        RAISE EXCEPTION '商品名称不能为空';
    END IF;
    IF p_base IS NULL OR p_base < 0 THEN
        RAISE EXCEPTION '起标积分无效';
    END IF;
    IF v_is_trial THEN
        v_is_blind := false;
    END IF;

    IF v_is_blind THEN
        v_blind_no := nextval('public.auction_blind_no_seq');
        v_display_name := '盲盒' || v_blind_no;
    ELSE
        v_display_name := trim(p_name);
    END IF;

    SELECT EXISTS(
        SELECT 1 FROM public.auction_items
        WHERE status = 'active' AND is_current = true
    ) INTO v_has_current;

    INSERT INTO public.auction_items(
        item_no, item_name, image_url, base_points, quantity, start_time, end_time,
        status, is_blind, blind_no, is_trial, is_current
    ) VALUES (
        'ITEM' || to_char(now(), 'YYMMDDHH24MISS') ||
            lpad(nextval('public.auction_item_no_seq')::text, 3, '0'),
        v_display_name,
        v_image_url,
        p_base,
        1,
        p_start,
        p_end,
        'active',
        v_is_blind,
        v_blind_no,
        v_is_trial,
        NOT v_has_current
    ) RETURNING id INTO v_id;

    INSERT INTO public.auction_item_secrets(item_id, real_name)
    VALUES (v_id, trim(p_name));

    IF NOT v_has_current THEN
        DELETE FROM public.app_settings WHERE key = 'display_hold_item';
    END IF;

    RETURN v_id;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;

-- 4) 已有拍品补图/换图（仅管理员）
CREATE OR REPLACE FUNCTION public.update_auction_item_image(
    p_item_id UUID,
    p_image_url TEXT,
    p_operator_id UUID
)
RETURNS TEXT AS $$
DECLARE
    v_role TEXT;
BEGIN
    SELECT role INTO v_role FROM public.employees WHERE id = p_operator_id;
    IF v_role IS DISTINCT FROM 'admin' THEN
        RAISE EXCEPTION '无权限：仅管理员可修改拍品图片';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM public.auction_items WHERE id = p_item_id) THEN
        RAISE EXCEPTION '拍品不存在';
    END IF;

    UPDATE public.auction_items
    SET image_url = NULLIF(trim(COALESCE(p_image_url, '')), '')
    WHERE id = p_item_id;

    RETURN '拍品图片已更新';
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;
