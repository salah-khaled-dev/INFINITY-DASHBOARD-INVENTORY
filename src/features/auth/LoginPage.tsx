import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { AlertCircle, Clock, Eye, EyeOff, LockKeyhole, Settings2 } from 'lucide-react';
import { BRAND_IDENTITY } from '../../brand/brandConfig';
import { BrandLogo } from '../../components/brand/BrandLogo';
import { DeveloperCredit } from '../../components/brand/DeveloperCredit';
import { Button, Field, Input, cn } from '../../design-system/primitives';
import { useAuth } from './AuthProvider';

/**
 * Hero photo. Drop the generated image at this path (public/brand/…) and it is
 * picked up automatically; until then the CSS studio backdrop is shown.
 */
const HERO_IMAGE = '/brand/login-hero-studio.webp';

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function HeroVisual() {
  const [state, setState] = useState<'loading' | 'loaded' | 'missing'>('loading');
  return (
    <div className="absolute inset-0 ib-hero-in" aria-hidden>
      <div className="ib-studio">
        <div className="ib-studio-ceiling" />
        <div className="ib-studio-floor" />
        <div className="ib-studio-spot" />
        <div className="ib-studio-horizon" />
      </div>
      {state !== 'missing' ? (
        <img
          src={HERO_IMAGE}
          alt=""
          decoding="async"
          fetchPriority="high"
          onLoad={() => setState('loaded')}
          onError={() => setState('missing')}
          className={cn(
            'absolute inset-0 size-full object-cover object-[50%_62%] transition-opacity duration-700',
            state === 'loaded' ? 'opacity-100' : 'opacity-0',
          )}
        />
      ) : null}
      {/* Legibility veil for the brand text */}
      <div className="absolute inset-0 bg-[linear-gradient(180deg,rgb(11_17_32/0.72)_0%,rgb(11_17_32/0.18)_38%,rgb(11_17_32/0.35)_62%,rgb(11_17_32/0.92)_100%)]" />
    </div>
  );
}

function BrandLockup({ compact }: { compact?: boolean }) {
  return (
    <div className="flex items-center gap-3 min-w-0">
      <span className={cn('grid place-items-center shrink-0 rounded-[12px] bg-white/[0.06] ring-1 ring-white/15 backdrop-blur-sm', compact ? 'size-11' : 'size-14')}>
        <BrandLogo size={compact ? 26 : 34} variant="plain" />
      </span>
      <span className="min-w-0 leading-snug">
        <span dir="ltr" className={cn('block font-extrabold tracking-[0.16em] text-white', compact ? 'text-[14px]' : 'text-[16px]')}>
          {BRAND_IDENTITY.brandName}
        </span>
        <span className={cn('block font-semibold text-white/70', compact ? 'text-[12px]' : 'text-[13px]')}>{BRAND_IDENTITY.legalName}</span>
      </span>
    </div>
  );
}

const SERVICES = ['أفلام الحماية PPF', 'التظليل', 'العناية والتلميع'];

function Hero() {
  return (
    <section
      aria-label={`${BRAND_IDENTITY.brandName} — ${BRAND_IDENTITY.legalName}`}
      className={cn(
        'relative overflow-hidden bg-ink text-white isolate',
        'h-[188px] min-[400px]:h-[204px] md:h-[400px] lg:h-auto lg:rounded-[22px] lg:order-last',
      )}
    >
      <HeroVisual />
      <div className="relative z-10 h-full flex flex-col justify-between px-5 pt-[calc(env(safe-area-inset-top)+20px)] pb-10 md:px-8 md:pt-8 md:pb-12 lg:p-11 xl:p-14">
        <div className="md:hidden">
          <BrandLockup compact />
        </div>
        <div className="hidden md:block">
          <BrandLockup />
        </div>

        <div className="max-w-[520px]">
          <p className="hidden md:flex items-center gap-2 text-[13px] font-bold text-brand">
            <span className="h-px w-6 bg-brand" aria-hidden />
            حماية وعناية فاخرة بالسيارات
          </p>
          <p className="text-[15px] min-[400px]:text-[16px] md:text-[26px] lg:text-[30px] xl:text-[34px] font-extrabold leading-[1.5] md:mt-3 text-white">
            لمعة تدوم، وحماية بدقة <span className="text-brand">الاحتراف</span>.
          </p>
          <p className="hidden md:block mt-2 text-[14.5px] lg:text-[15px] leading-relaxed text-white/70">
            منصة الإدارة الداخلية للمخزون والإغلاق اليومي وعمليات المؤسسة.
          </p>
          <ul className="hidden lg:flex flex-wrap gap-2 mt-6">
            {SERVICES.map((s) => (
              <li key={s} className="rounded-full px-3 py-1 text-[12.5px] font-bold text-white/85 bg-white/[0.07] ring-1 ring-white/12 backdrop-blur-sm">
                {s}
              </li>
            ))}
          </ul>
        </div>
      </div>
    </section>
  );
}

function Notice({ tone, icon: Icon, children }: { tone: 'error' | 'info'; icon: typeof AlertCircle; children: ReactNode }) {
  return (
    <div
      role={tone === 'error' ? 'alert' : 'status'}
      className={cn(
        'flex items-start gap-2.5 rounded-md px-3.5 py-3 text-[13.5px] font-semibold leading-relaxed',
        tone === 'error' ? 'bg-waste-soft text-waste ring-1 ring-waste/15' : 'bg-adj-soft text-adj ring-1 ring-adj/15',
      )}
    >
      <Icon className="size-[18px] shrink-0 mt-0.5" strokeWidth={2} aria-hidden />
      <span className="min-w-0">{children}</span>
    </div>
  );
}

export function LoginPage() {
  const { signIn, sessionExpired, configError } = useAuth();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [errors, setErrors] = useState<{ email?: string; password?: string }>({});
  const [formError, setFormError] = useState<string | null>(null);
  const emailRef = useRef<HTMLInputElement>(null);
  const passwordRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    document.title = `تسجيل الدخول — ${BRAND_IDENTITY.brandName}`;
  }, []);

  const onSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (submitting) return;
    const trimmed = email.trim();
    const next: typeof errors = {};
    if (!trimmed) next.email = 'يرجى إدخال البريد الإلكتروني.';
    else if (!EMAIL_RE.test(trimmed)) next.email = 'صيغة البريد الإلكتروني غير صحيحة.';
    if (!password) next.password = 'يرجى إدخال كلمة المرور.';
    setErrors(next);
    setFormError(null);
    if (next.email) return emailRef.current?.focus();
    if (next.password) return passwordRef.current?.focus();

    setSubmitting(true);
    const result = await signIn(trimmed, password);
    // On success the auth gate swaps this page for the dashboard.
    if (!result.ok) {
      setSubmitting(false);
      setFormError(result.message);
      passwordRef.current?.select();
    }
  };

  return (
    <div dir="rtl" className="min-h-dvh bg-surface flex flex-col lg:grid lg:grid-cols-[minmax(440px,0.85fr)_1.15fr] lg:h-dvh lg:min-h-[640px] lg:p-3 lg:gap-3">
      <Hero />

      <main className="relative z-10 flex-1 flex flex-col -mt-6 rounded-t-[24px] bg-surface lg:mt-0 lg:rounded-none lg:overflow-y-auto">
        <div className="flex-1 flex items-start lg:items-center justify-center px-5 pt-7 pb-6 sm:px-8 md:pt-12 lg:py-10">
          <div className="w-full max-w-[380px] ib-form-in">
            <header>
              <h1 className="text-[24px] md:text-[28px] font-extrabold text-ink leading-snug">مرحباً بعودتك</h1>
              <p className="mt-1 text-[14.5px] text-muted leading-relaxed">
                سجّل الدخول للوصول إلى لوحة إدارة <span dir="ltr" className="ltr-inline font-bold text-ink-3">{BRAND_IDENTITY.brandName}</span>
              </p>
            </header>

            <div className="mt-5 flex flex-col gap-2.5 empty:hidden">
              {configError ? (
                <Notice tone="error" icon={Settings2}>
                  إعدادات الاتصال بالخادم غير مكتملة. {import.meta.env.DEV ? configError : 'تواصل مع مسؤول النظام.'}
                </Notice>
              ) : null}
              {sessionExpired && !formError ? (
                <Notice tone="info" icon={Clock}>
                  انتهت الجلسة، يرجى تسجيل الدخول مجدداً.
                </Notice>
              ) : null}
              {formError ? (
                <Notice tone="error" icon={AlertCircle}>
                  {formError}
                </Notice>
              ) : null}
            </div>

            <form noValidate onSubmit={onSubmit} className="mt-5 flex flex-col gap-4" aria-busy={submitting}>
              <Field label="البريد الإلكتروني" error={errors.email}>
                {({ id, describedBy, invalid }) => (
                  <Input
                    ref={emailRef}
                    id={id}
                    type="email"
                    name="email"
                    dir="ltr"
                    inputMode="email"
                    autoComplete="username"
                    autoCapitalize="none"
                    spellCheck={false}
                    placeholder="name@example.com"
                    value={email}
                    onChange={(e) => {
                      setEmail(e.target.value);
                      if (errors.email) setErrors((x) => ({ ...x, email: undefined }));
                    }}
                    disabled={submitting}
                    invalid={invalid}
                    aria-describedby={describedBy}
                    className="h-12 text-left placeholder:text-right"
                  />
                )}
              </Field>

              <Field label="كلمة المرور" error={errors.password}>
                {({ id, describedBy, invalid }) => (
                  <div className="relative">
                    <Input
                      ref={passwordRef}
                      id={id}
                      type={showPassword ? 'text' : 'password'}
                      name="password"
                      dir="ltr"
                      autoComplete="current-password"
                      value={password}
                      onChange={(e) => {
                        setPassword(e.target.value);
                        if (errors.password) setErrors((x) => ({ ...x, password: undefined }));
                      }}
                      disabled={submitting}
                      invalid={invalid}
                      aria-describedby={describedBy}
                      className="h-12 pl-12 text-left"
                    />
                    <button
                      type="button"
                      onClick={() => setShowPassword((v) => !v)}
                      aria-label={showPassword ? 'إخفاء كلمة المرور' : 'إظهار كلمة المرور'}
                      title={showPassword ? 'إخفاء كلمة المرور' : 'إظهار كلمة المرور'}
                      aria-pressed={showPassword}
                      aria-controls={id}
                      className="absolute left-1.5 top-1/2 -translate-y-1/2 grid place-items-center size-9 rounded-[8px] text-muted hover:text-ink hover:bg-ink/5 transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ink/25"
                    >
                      {showPassword ? <EyeOff className="size-[18px]" strokeWidth={1.75} aria-hidden /> : <Eye className="size-[18px]" strokeWidth={1.75} aria-hidden />}
                    </button>
                  </div>
                )}
              </Field>

              <Button
                type="submit"
                variant="primary"
                size="lg"
                block
                loading={submitting}
                disabled={Boolean(configError)}
                className="mt-1 h-12 text-[15.5px] font-extrabold transition-[background-color,transform,box-shadow] active:scale-[0.99] hover:shadow-[0_8px_20px_-10px_rgb(202_138_4/0.7)]"
              >
                {submitting ? 'جاري تسجيل الدخول...' : 'تسجيل الدخول'}
              </Button>
            </form>

            <p className="mt-5 flex items-center gap-2 text-[12.5px] text-muted leading-relaxed">
              <LockKeyhole className="size-3.5 shrink-0 text-faint" strokeWidth={2} aria-hidden />
              الدخول مقصور على الحسابات المعتمدة من إدارة المؤسسة.
            </p>
          </div>
        </div>

        <footer className="shrink-0 flex justify-center px-5 pt-2 pb-[calc(env(safe-area-inset-bottom)+16px)] lg:pb-4">
          <DeveloperCredit className="text-[12.5px]" />
        </footer>
      </main>
    </div>
  );
}
