'use client';

import { Suspense, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { UserRoundCheck } from 'lucide-react';
import { DEFAULT_ROOT_DOMAIN, REFERRAL_REWARD_MONTHS } from '@lawfirm/shared';
import { api, ApiError } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { getBrowserFirmSlug, redirectToFirmApp } from '@/lib/firm-slug';
import { AuthShell } from '@/components/auth/AuthShell';
import { PasswordInput } from '@/components/auth/PasswordInput';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { ActionWithHint } from '@/components/ui/ActionWithHint';
import { useLocale, useDashboardT } from '@/components/landing/LocaleProvider';
import { fbTrack } from '@/components/FacebookPixel';

export default function RegisterPage() {
  return <Suspense><RegisterForm /></Suspense>;
}

function RegisterForm() {
  const d = useDashboardT();
  const { locale } = useLocale();
  const router = useRouter();
  const code = useSearchParams().get('ref')?.trim() ?? '';
  const [referral, setReferral] = useState<{ code: string; firmName: string } | null>(null);
  const referrer = referral?.code === code ? referral : null;
  const { applySession, user, loading } = useAuth();
  const [form, setForm] = useState({ firmName: '', firstName: '', lastName: '', email: '', password: '' });
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  const [mainSite, setMainSite] = useState('');
  const busy = useRef(false);
  const errorRef = useRef<HTMLParagraphElement>(null);

  useEffect(() => {
    setReferral(null);
    if (!/^[a-z0-9]+$/i.test(code)) return;
    let current = true;
    api.lookupReferral(code).then(({ firmName }) => {
      if (current && firmName) setReferral({ code, firmName });
    }).catch(() => { /* An unverified referral must not interrupt signup. */ });
    return () => { current = false; };
  }, [code]);

  useEffect(() => {
    if (getBrowserFirmSlug()) {
      const local = window.location.hostname.endsWith('.localhost');
      setMainSite(local ? `${window.location.protocol}//localhost:${window.location.port}/register` : `https://${process.env.NEXT_PUBLIC_ROOT_DOMAIN ?? DEFAULT_ROOT_DOMAIN}/register`);
    }
    if (!loading && user && !busy.current) router.replace('/dashboard');
  }, [loading, user, router]);

  useEffect(() => { if (error) errorRef.current?.focus(); }, [error]);

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (busy.current) return;
    busy.current = true;
    setSubmitting(true);
    setError('');
    try {
      const res = await api.register({
        ...form, firmName: form.firmName.trim(), firstName: form.firstName.trim(), lastName: form.lastName.trim(),
        email: form.email.trim().toLowerCase(),
        // Sent even when the firm's name did not load; the server ignores a code it does not know.
        ...(code && { ref: code }),
      });
      fbTrack('CompleteRegistration');
      if (redirectToFirmApp(res.user, res)) return;
      applySession(res.accessToken, res.refreshToken, res.user);
      router.replace('/dashboard');
    } catch (err) {
      setError(err instanceof ApiError ? (err.status === 409 ? d.auth.emailTaken : err.message) : d.auth.registerFailed);
      busy.current = false;
      setSubmitting(false);
    }
  };

  return (
    <AuthShell
      title={locale === 'th' ? (referrer ? 'สมัครใช้งาน' : 'สร้างบัญชีสำหรับสำนักงานของคุณ') : 'Create an account for your office'}
      description={referrer ? '' : locale === 'th' ? 'เริ่มใช้ Samnuan เพื่อจัดการคดี นัดหมาย และงานของทีม' : 'Start using Samnuan to manage cases, appointments, and your team’s work.'}
    >
      {referrer && (
        <div role="status" className="mb-5 mt-4 flex gap-2.5 rounded-lg bg-[#e6f3ec] px-4 py-3 text-sm leading-relaxed text-success">
          <UserRoundCheck className="mt-1 size-4 shrink-0" aria-hidden />
          <p className="min-w-0 [overflow-wrap:anywhere]">
            <b>{referrer.firmName}</b> แนะนำให้คุณใช้สำนวน{' '}
            <span className="sm:block">จ่ายเงินครั้งแรกแล้วได้ใช้ฟรีเพิ่ม <b className="whitespace-nowrap">{REFERRAL_REWARD_MONTHS} เดือน</b></span>
          </p>
        </div>
      )}
      {mainSite ? (
        <div className="space-y-4">
          <p className="text-sm text-muted-foreground">{d.auth.mainSiteRegistration}</p>
          <a href={code ? `${mainSite}?ref=${encodeURIComponent(code)}` : mainSite} className="inline-flex min-h-11 items-center text-sm font-medium text-primary underline">{d.auth.openMainSite}</a>
        </div>
      ) : (
        <form onSubmit={handleSubmit} className="space-y-4" aria-busy={submitting}>
          <div>
            <label htmlFor="firmName" className="text-sm font-medium">{d.auth.firmName}</label>
            <Input id="firmName" name="organization" autoComplete="organization" required minLength={2} maxLength={200} pattern={'.*\\S.*\\S.*'} className="mt-1 h-11" placeholder={d.auth.firmPlaceholder} value={form.firmName} onChange={e => setForm({ ...form, firmName: e.target.value })} />
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <label htmlFor="firstName" className="text-sm font-medium">{d.auth.firstName}</label>
              <Input id="firstName" autoComplete="given-name" required minLength={2} maxLength={100} pattern={'.*\\S.*\\S.*'} className="mt-1 h-11" value={form.firstName} onChange={e => setForm({ ...form, firstName: e.target.value })} />
            </div>
            <div>
              <label htmlFor="lastName" className="text-sm font-medium">{d.auth.lastName}</label>
              <Input id="lastName" autoComplete="family-name" required minLength={2} maxLength={100} pattern={'.*\\S.*\\S.*'} className="mt-1 h-11" value={form.lastName} onChange={e => setForm({ ...form, lastName: e.target.value })} />
            </div>
          </div>
          <div>
            <label htmlFor="email" className="text-sm font-medium">{d.auth.email}</label>
            <Input id="email" name="email" type="email" autoComplete="email" autoCapitalize="none" spellCheck={false} required className="mt-1 h-11" placeholder="you@example.com" value={form.email} onChange={e => setForm({ ...form, email: e.target.value })} />
          </div>
          <div>
            <label htmlFor="password" className="text-sm font-medium">{d.auth.password}</label>
            <PasswordInput id="password" name="password" autoComplete="new-password" required minLength={6} aria-describedby="password-hint" className="mt-1" value={form.password} onChange={e => setForm({ ...form, password: e.target.value })} />
            <p id="password-hint" className="mt-1.5 text-xs text-muted-foreground">{d.auth.passwordHint}</p>
          </div>
          {error && <p ref={errorRef} role="alert" tabIndex={-1} className="rounded-lg bg-destructive/10 p-3 text-sm text-destructive">{error}</p>}
          {referrer && locale === 'th' ? (
            <div className="pt-2 [&_small]:self-center">
              <ActionWithHint type="submit" className="w-full" disabled={loading || submitting} hint="สร้างบัญชีและสำนักงานของคุณ">
                {submitting ? d.auth.creatingFirm : 'สมัครใช้งาน'}
              </ActionWithHint>
            </div>
          ) : (
            <Button type="submit" className="h-11 w-full" disabled={loading || submitting}>{submitting ? d.auth.creatingFirm : d.auth.createFirm}</Button>
          )}
          <p className="text-center text-xs text-muted-foreground">{d.auth.trialNote}</p>
          <p className="text-center text-xs text-muted-foreground"><Link href="/privacy" className="inline-flex min-h-6 items-center underline underline-offset-4">นโยบายความเป็นส่วนตัวของ Samnuan</Link></p>
        </form>
      )}
      <p className="mt-6 border-t pt-5 text-center text-sm text-muted-foreground">{d.auth.haveAccount} <Link href="/login" className="inline-flex min-h-6 items-center font-medium text-primary hover:underline">{d.auth.signIn}</Link></p>
      <p className="mt-3 text-center text-xs leading-relaxed text-muted-foreground">{locale === 'th' ? 'ต้องการเข้าร่วมสำนักงานที่ใช้ Samnuan อยู่แล้ว? ขอคำเชิญจากเจ้าของสำนักงาน' : 'Want to join an office already using Samnuan? Ask the office owner for an invitation.'}</p>
    </AuthShell>
  );
}
