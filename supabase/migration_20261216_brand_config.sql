-- ============================================
-- 2026-12-16 品牌配置：年份 + 公司名
-- 活动名固定「尾牙」，各页面按固定句式拼接，避免公司名为空时出现多余空格
-- 存储于 app_settings，key = 'brand'，value 形如 {"year":"2027","company":"某某公司"}
-- 需在 Supabase 控制台 SQL Editor 中手动执行
-- ============================================

CREATE OR REPLACE FUNCTION public.get_brand_config()
RETURNS JSONB AS $$
DECLARE
    v_value JSONB;
BEGIN
    SELECT value INTO v_value FROM public.app_settings WHERE key = 'brand';

    RETURN jsonb_build_object(
        'year', COALESCE(NULLIF(trim(COALESCE(v_value->>'year', '')), ''), '2027'),
        'company', COALESCE(trim(COALESCE(v_value->>'company', '')), '')
    );
END;
$$ LANGUAGE plpgsql SECURITY DEFINER STABLE;

CREATE OR REPLACE FUNCTION public.set_brand_config(
    p_year TEXT,
    p_company TEXT,
    p_operator_id UUID
)
RETURNS JSONB AS $$
DECLARE
    v_role TEXT;
    v_year TEXT;
    v_company TEXT;
    v_value JSONB;
BEGIN
    SELECT role INTO v_role FROM public.employees WHERE id = p_operator_id;
    IF COALESCE(v_role, '') <> 'admin' THEN
        RAISE EXCEPTION '只有管理员可以修改品牌信息';
    END IF;

    v_year := trim(COALESCE(p_year, ''));
    v_company := trim(COALESCE(p_company, ''));

    IF v_year !~ '^[0-9]{4}$' THEN
        RAISE EXCEPTION '年份需填 4 位数字，例如 2027';
    END IF;
    IF char_length(v_company) > 30 THEN
        RAISE EXCEPTION '公司名称最多 30 个字';
    END IF;

    v_value := jsonb_build_object('year', v_year, 'company', v_company);

    INSERT INTO public.app_settings(key, value, updated_at)
    VALUES ('brand', v_value, now())
    ON CONFLICT (key) DO UPDATE
    SET value = EXCLUDED.value,
        updated_at = now();

    RETURN v_value;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;
