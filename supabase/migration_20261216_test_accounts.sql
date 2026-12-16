-- ============================================
-- 2026-12-16 预置测试账号（工号 + 姓名登录用）
-- TEST01 管理员 / TEST02 关主 / TEST03 员工 / TEST04 大屏
-- 已存在则只更新姓名、部门、角色，不影响积分与签到状态
-- 需在 Supabase 控制台 SQL Editor 中手动执行
-- ============================================

INSERT INTO public.employees (employee_no, name, department, role)
VALUES
    ('TEST01', '测试管理员', '测试部', 'admin'),
    ('TEST02', '测试关主', '测试部', 'gamemaster'),
    ('TEST03', '测试员工', '测试部', 'employee'),
    ('TEST04', '测试大屏', '测试部', 'display')
ON CONFLICT (employee_no) DO UPDATE
SET name = EXCLUDED.name,
    department = EXCLUDED.department,
    role = EXCLUDED.role;

-- 清理测试账号（活动结束后按需执行；积分流水会随员工级联删除）
-- DELETE FROM public.employees WHERE employee_no IN ('TEST01', 'TEST02', 'TEST03', 'TEST04');
