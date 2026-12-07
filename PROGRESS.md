# INFINITY BRIGHT — نظام المخزون والإغلاق اليومي

> آخر تحديث: 2026-12-07 (بعد تدقيق الجاهزية للإنتاج)
> الاسم القانوني: مؤسسة نوادر الفرسان للتجارة

## ما هو التطبيق

تطبيق داخلي (عربي RTL) لإدارة مخزون أفلام الحماية PPF والتظليل ومواد العناية، مع نموذج إغلاق يومي مستقل للطباعة.
البيانات محفوظة في Supabase Postgres، والدخول عبر Supabase Auth لحساب مالك واحد (`public.app_owner`).
لا توجد بيانات تجريبية ولا تعبئة تلقائية: الوحدات وطرق الدفع فقط مبنية في الترحيلات.

## القواعد الأساسية

- كل رصيد يُحسب من الحركات: افتتاحي + وارد − خارج − هالك ± تسويات. لا يوجد تعديل يدوي للرصيد.
- الكميات numeric(14,3) في قاعدة البيانات، وأعداد صحيحة بالألف من الوحدة داخل التطبيق.
- PPF لامع ومطفي: لفة 15 م. التظليل 01/02/03: لفة 30 م. PPF ألوان: طول مرن. البوليش بالعبوة/القطعة.
- لا يُسمح بأي رصيد سالب، بما في ذلك الحركات بتاريخ سابق التي تكسر حركات لاحقة (يُتحقق في الواجهة وفي القاعدة).
- الحركات لا تُعدل ولا تُحذف (Trigger)؛ التصحيح بحركة «تسوية» موثقة بسبب.
- الهالك نوع حركة منفصل، بأسبابه: قص خاطئ، تلف، عيب، أخرى (وصف إلزامي).
- رقم الحركة هو مفتاح منع التكرار: نفس النموذج لا يُسجل مرتين.
- إذا بقي وقت الحركة على «الآن» تُسجل باللحظة الفعلية (وليس بداية الدقيقة).
- الإغلاق اليومي مستقل عن المخزون: مسودة واحدة (revision تفاؤلي) ← اعتماد يعيد حساب الإجماليات في الخادم ← سجل CLOSED واحد لكل تاريخ. التعديل بعد الاعتماد بسبب إلزامي مع حفظ النسخة السابقة.
- كل الكتابة عبر دوال SECURITY DEFINER (`save_product`, `post_inventory_movement`, `save_closing_draft`, `finalize_daily_closing`, `amend_daily_closing`, `import_backup`) تتحقق من المالك؛ RLS مفعّل على كل الجداول ولا صلاحيات لـ anon.

## البنية

```
src/
  app/            AppShell، router (hash)، navigation
  design-system/  primitives + overlays
  features/
    auth/         AuthProvider + AuthGate (Supabase Auth)
    dashboard/    لوحة التحكم
    products/     الأصناف + ProductDrawer
    inventory/    data (supabaseRepository)، domain، operations، balances، movements، reports
    daily-closing/ closing.ts + closingService + supabaseClosingRepository + DailyClosingPage
    settings/     النسخ الاحتياطي والاستعادة، التصنيفات، الوحدات
  lib/            supabase.ts، db.ts (رسائل أخطاء IB:*)، calculations، export/xlsx، dates
  components/brand, components/documents   (الشعار وقوالب A4)
  utils/pdfExport.ts  تصدير PDF (صورة نقطية لكل صفحة؛ الطباعة من المتصفح تعطي نصًا متجهًا)
supabase/
  migrations/     المخطط، الدوال، RLS
  tests/db-check.mjs   اختبارات القاعدة على PGlite (بدون شبكة)
  scripts/cleanup-e2e.sql   حذف سجلات QA-TEST فقط
e2e/              اختبارات المتصفح الحية (Edge/Chrome المثبت)
```

## الأوامر

```bash
npm run dev
npm run build        # tsc + vite build
npm test             # Vitest
npm run test:db      # PGlite: المخطط + RLS + الدوال
npx vite preview --port 4173 --strictPort   # ثم (يتطلب .env.test.local ببيانات حساب المالك):
node e2e/login.mjs
node e2e/live-db.mjs
node e2e/anon-access.mjs
node e2e/audit.mjs test-artifacts     # التدقيق الكامل: لقطات + PDF في test-artifacts/
npx supabase db query --remote --yes --file supabase/scripts/cleanup-e2e.sql   # تنظيف سجلات QA-TEST
```

## قبل الإنتاج (من تقرير التدقيق)

- تعطيل التسجيل العام في Supabase Auth (Authentication → Sign In / Providers → Allow new users to sign up).
- تغيير كلمة مرور حساب المالك إلى كلمة قوية.
- إضافة ترويسات الأمان (CSP، X-Frame-Options…) في منصة الاستضافة.
- قرار تجاري: فاتورة إغلاق بطريقة دفع غير «آجل» ومبلغ مدفوع فارغ تُحتسب متبقية بالكامل.

## تبعيات

- `html2canvas-pro` بدل `html2canvas`: الأصلية تفشل مع ألوان oklch التي يولدها Tailwind v4.
- `jspdf` 4.x (الإصدار 2.x عليه ثغرات حرجة).
- `@electric-sql/pglite` و `vitest` و `playwright-core` للتطوير فقط.
- ملفات Excel تُكتب بمولّد داخلي (`src/lib/export/xlsx.ts`) بلا مكتبة خارجية.
