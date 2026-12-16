# إعداد دخول PIN للوحة إدارة المتجر

تظهر صفحة الإدارة الآن بخانة PIN فقط. لا تضع قيمة PIN داخل GitHub أو ملفات المتصفح.

## 1. إعداد قاعدة البيانات
افتح Supabase SQL Editor وشغّل محتوى:
`supabase/migrations/20261216010000_add_admin_pin_rate_limit.sql`

## 2. إعداد Secrets
من Supabase Dashboard → Edge Functions → Secrets أضف:
- `ADMIN_PIN`: رمز الدخول الذي اخترته (يُحفظ هنا فقط ولا يُكتب في GitHub).
- `ADMIN_LOGIN_EMAIL`: البريد الإلكتروني لحساب المدير الموجود في Supabase Auth والمضاف إلى جدول `public.store_admins`.

لا تضف `service_role` يدويًا إذا كان متاحًا تلقائيًا ضمن بيئة Edge Functions. لا تنشر أي Secret في ملفات الموقع.

## 3. نشر الوظيفة
انشر وظيفة باسم `admin-pin-auth` من الملف:
`supabase/functions/admin-pin-auth/index.ts`

تأكد أن `verify_jwt = false` لهذه الوظيفة؛ فهي تتحقق من PIN داخل الخادم، وتُصدر رمز Magic Link قصير العمر بعد التحقق، ثم يتحقق المتصفح منه للحصول على جلسة Supabase.

## 4. اختبار الدخول
1. افتح صفحة الإدارة بعد تحديث GitHub Pages.
2. أدخل PIN.
3. بعد نجاح PIN، أكمل تسجيل البصمة/الوجه. أول مرة قد تحتاج رمز التفعيل `ADMIN_WEBAUTHN_ENROLLMENT_SECRET` الموجود في إعداد WebAuthn السابق.
4. لا تُفتح لوحة الإدارة إلا إذا كان البريد المحدد عضوًا في `store_admins` واجتاز التحقق الحيوي.

تُحدّ الوظيفة محاولات PIN بخمس محاولات لكل عنوان IP خلال 15 دقيقة. هذه الحماية طبقة إضافية وليست بديلًا عن حماية حساب Supabase والبصمة.
