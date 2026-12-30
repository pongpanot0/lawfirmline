'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { Trash2 } from 'lucide-react';
import { useAuth } from '@/lib/auth';
import { api, ApiError, PlatformFirm, PlatformFirmMember, PlatformFirmUpdate, PlatformOverview, type PlatformFirmDeletionResult } from '@/lib/api';
import { bangkokDateInputValue } from '@/lib/bangkok';
import { formatDate } from '@/lib/utils';
import { PageHeader } from '@/components/samnuan/PageHeader';
import { Card, CardContent } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { ActionWithHint } from '@/components/ui/ActionWithHint';
import { DateField, SelectField, TextField } from '@/components/ui/form-fields';
import { SideDrawer } from '@/components/ui/SideDrawer';
import { LoadFailed } from '@/components/ui/LoadFailed';
import { EmptyState, Skeleton } from '@/components/ui/misc';
import { SuperadminFeedback } from '@/components/feedback-app/SuperadminFeedback';
import { AnnouncementsPanel } from '@/components/superadmin/AnnouncementsPanel';
import { DeleteUserDialog } from '@/components/superadmin/DeleteUserDialog';
import { DeleteFirmDialog } from '@/components/superadmin/DeleteFirmDialog';
import { ReferralReviewPanel } from '@/components/superadmin/ReferralReviewPanel';

const STATUSES: PlatformFirm['subscriptionStatus'][] = ['TRIAL', 'ACTIVE', 'PAST_DUE', 'CANCELED', 'EXPIRED'];
const PLANS = ['FREE', 'SOLO', 'TEAM', 'FIRM', 'PROFESSIONAL'] as const;
const STATUS_LABEL: Record<PlatformFirm['subscriptionStatus'], string> = {
  TRIAL: 'ทดลองใช้',
  ACTIVE: 'ใช้งาน',
  PAST_DUE: 'ค้างชำระ',
  CANCELED: 'ยกเลิก',
  EXPIRED: 'หมดอายุ',
};
const STATUS_VARIANT: Record<PlatformFirm['subscriptionStatus'], 'success' | 'warning' | 'destructive' | 'muted'> = {
  TRIAL: 'warning',
  ACTIVE: 'success',
  PAST_DUE: 'destructive',
  CANCELED: 'muted',
  EXPIRED: 'destructive',
};

/** End of the chosen Bangkok day, so "trial until 30 Nov" includes 30 Nov. */
const endOfBangkokDay = (value: string) => new Date(`${value}T23:59:59+07:00`).toISOString();

export default function SuperadminPage() {
  const { token } = useAuth();
  const [topTab, setTopTab] = useState<'firms' | 'feedback' | 'referrals' | 'announcements'>('firms');
  const [feedbackOpen, setFeedbackOpen] = useState<number | null>(null);
  const refreshSummary = () => {
    if (!token) return;
    api.getFeedbackSummary(token)
      .then((summary) => setFeedbackOpen(summary.open))
      .catch(() => setFeedbackOpen(null));
  };
  useEffect(() => {
    refreshSummary();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [token]);
  const [overview, setOverview] = useState<PlatformOverview | null>(null);
  const [firms, setFirms] = useState<PlatformFirm[]>([]);
  const [q, setQ] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);
  const [editing, setEditing] = useState<PlatformFirm | null>(null);
  const [firmDeletionNotice, setFirmDeletionNotice] = useState('');
  const closeEditor = useCallback(() => setEditing(null), []);

  const load = () => {
    if (!token) return;
    setLoading(true);
    setError(false);
    Promise.all([api.getPlatformOverview(token), api.getPlatformFirms(token, q.trim() || undefined)])
      .then(([o, f]) => {
        setOverview(o);
        setFirms(f);
      })
      .catch(() => setError(true))
      .finally(() => setLoading(false));
  };

  useEffect(() => {
    const t = setTimeout(load, 250);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [token, q]);

  const stats = overview && [
    { label: 'สำนักงานทั้งหมด', value: Object.values(overview.firmsByStatus).reduce((a, b) => a + (b ?? 0), 0) },
    { label: 'ใช้งาน (จ่าย/ฟรี)', value: overview.firmsByStatus.ACTIVE ?? 0 },
    { label: 'ทดลองใช้', value: overview.firmsByStatus.TRIAL ?? 0 },
    { label: 'ค้างชำระ / หมดอายุ', value: (overview.firmsByStatus.PAST_DUE ?? 0) + (overview.firmsByStatus.EXPIRED ?? 0) },
    { label: 'สมัครใหม่ 30 วัน', value: overview.newFirms30d },
    { label: 'ผู้ใช้ทั้งหมด', value: overview.users },
    { label: 'รายรับ 30 วัน (บาท)', value: overview.revenue30d.toLocaleString('th-TH') },
  ];

  return (
    <div>
      <div className="mb-6 flex w-full flex-wrap border-b border-border">
        {([['firms', 'สำนักงาน'], ['feedback', 'Feedback'], ['referrals', 'การแนะนำ'], ['announcements', 'ประกาศ']] as const).map(([id, label]) => (
          <button
            key={id}
            type="button"
            aria-pressed={topTab === id}
            data-superadmin-tab={id}
            onClick={() => setTopTab(id)}
            className={`min-h-11 flex-1 whitespace-nowrap border-b-2 px-2 py-3 text-sm font-semibold focus-visible:ring-2 focus-visible:ring-ring sm:p-4 sm:text-base ${
              topTab === id ? 'border-primary' : 'border-transparent'
            }`}
          >
            {label}
            {id === 'feedback' && feedbackOpen !== null && (
              <span className="ml-1 rounded-full bg-muted px-2 py-1 text-xs sm:ml-2 sm:text-sm">{feedbackOpen}<span className="sr-only md:not-sr-only"> รอดำเนินการ</span></span>
            )}
          </button>
        ))}
      </div>
      {topTab === 'announcements' ? (
        token && <AnnouncementsPanel token={token} />
      ) : topTab === 'referrals' ? (
        token && <ReferralReviewPanel token={token} />
      ) : topTab === 'feedback' ? (
        token && <SuperadminFeedback token={token} open={feedbackOpen} refreshSummary={refreshSummary} />
      ) : (
        <>
          <PageHeader title="ทุกสำนักงาน" description="ดูและจัดการทุกสำนักงานที่ใช้โปรแกรม" />

          <p role="status" className="mb-4 text-sm text-warning empty:mb-0">{firmDeletionNotice}</p>

          {stats && (
            <div className="mb-6 grid grid-cols-2 gap-3 sm:grid-cols-4 lg:grid-cols-7">
              {stats.map((s) => (
                <Card key={s.label}>
                  <CardContent className="p-4">
                    <p className="text-xs text-muted-foreground">{s.label}</p>
                    <p className="mt-1 text-2xl font-semibold tabular-nums">{s.value}</p>
                  </CardContent>
                </Card>
              ))}
            </div>
          )}

          <TextField
            label="ค้นหา"
            placeholder="ชื่อสำนักงาน, slug หรืออีเมลสมาชิก"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            containerClassName="mb-4 max-w-sm"
          />

          {error ? (
            <LoadFailed message="โหลดรายการสำนักงานไม่สำเร็จ" onRetry={load} />
          ) : firms.length === 0 && loading ? (
            <div role="status" className="space-y-2">{[0, 1, 2].map((i) => <Skeleton key={i} className="h-24 w-full rounded-xl" />)}</div>
          ) : firms.length === 0 ? (
            <EmptyState title="ไม่พบสำนักงาน" />
          ) : (
            <div className="space-y-2">
              {firms.map((firm) => (
                <Card key={firm.id}>
                  <CardContent className="flex flex-wrap items-start justify-between gap-3 p-4">
                    <div className="min-w-0 space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-semibold">{firm.name}</span>
                        <span className="font-mono text-xs text-muted-foreground">{firm.slug}</span>
                        <Badge variant={STATUS_VARIANT[firm.subscriptionStatus]}>{STATUS_LABEL[firm.subscriptionStatus]}</Badge>
                        {firm.subscriptionPlan && <Badge variant="outline">{firm.subscriptionPlan}</Badge>}
                        {firm.stripeManaged && <Badge variant="outline">Stripe</Badge>}
                      </div>
                      <p className="text-sm text-muted-foreground">
                        {firm.ownerEmail ?? 'ไม่มีเจ้าของ'} · สมาชิก {firm.memberCount}/{firm.maxUsers} · คดี {firm.caseCount}
                      </p>
                      <p className="text-xs tabular-nums text-muted-foreground">
                        สมัคร {formatDate(firm.createdAt)}
                        {firm.subscriptionStatus === 'TRIAL' && ` · ทดลองถึง ${formatDate(firm.trialEndAt)}`}
                        {firm.currentPeriodEnd && ` · รอบบิลถึง ${formatDate(firm.currentPeriodEnd)}`}
                      </p>
                    </div>
                    <Button type="button" variant="outline" onClick={() => setEditing(firm)}>จัดการ</Button>
                  </CardContent>
                </Card>
              ))}
            </div>
          )}

          <SideDrawer open={!!editing} title={editing?.name ?? ''} onClose={closeEditor}>
            {editing && token && (
              <FirmEditor
                key={editing.id}
                token={token}
                firm={editing}
                onSaved={() => {
                  closeEditor();
                  load();
                }}
                onMembersChanged={load}
                onDeleted={({ filesFailed }) => {
                  setFirmDeletionNotice(filesFailed > 0 ? `ลบสำนักงานแล้ว แต่ลบไฟล์ไม่สำเร็จ ${filesFailed.toLocaleString('th-TH')} ไฟล์` : '');
                  closeEditor();
                  load();
                }}
              />
            )}
          </SideDrawer>
        </>
      )}
    </div>
  );
}

function FirmEditor({ token, firm, onSaved, onMembersChanged, onDeleted }: {
  token: string;
  firm: PlatformFirm;
  onSaved: () => void;
  onMembersChanged: () => void;
  onDeleted: (result: PlatformFirmDeletionResult) => void;
}) {
  const [initial] = useState(() => ({
    subscriptionStatus: firm.subscriptionStatus,
    subscriptionPlan: firm.subscriptionPlan ?? '',
    maxUsers: String(firm.maxUsers),
    trialEndAt: bangkokDateInputValue(firm.trialEndAt),
    currentPeriodEnd: firm.currentPeriodEnd ? bangkokDateInputValue(firm.currentPeriodEnd) : '',
  }));
  const [form, setForm] = useState(initial);
  const [members, setMembers] = useState<PlatformFirmMember[] | null>(null);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState('');
  const [deletingMember, setDeletingMember] = useState<PlatformFirmMember | null>(null);
  const [deletingFirm, setDeletingFirm] = useState(false);
  const [memberStatus, setMemberStatus] = useState('');
  const [memberRequest, setMemberRequest] = useState(0);
  const [memberLoadFailed, setMemberLoadFailed] = useState(false);
  const membersHeading = useRef<HTMLHeadingElement>(null);

  useEffect(() => {
    let active = true;
    api.getPlatformFirmMembers(token, firm.id)
      .then((result) => { if (active) setMembers(result); })
      .catch(() => { if (active) setMemberLoadFailed(true); });
    return () => { active = false; };
  }, [token, firm.id, memberRequest]);

  const reloadMembers = () => {
    setMemberLoadFailed(false);
    setMemberRequest((request) => request + 1);
  };

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    // Only what changed, so untouched dates keep their exact time and the audit log shows the real edit.
    const changed = (key: keyof typeof form) => form[key] !== initial[key];
    const data: PlatformFirmUpdate = {
      ...(changed('subscriptionStatus') && { subscriptionStatus: form.subscriptionStatus }),
      ...(changed('subscriptionPlan') && form.subscriptionPlan && { subscriptionPlan: form.subscriptionPlan as PlatformFirmUpdate['subscriptionPlan'] }),
      ...(changed('maxUsers') && { maxUsers: Number(form.maxUsers) }),
      ...(changed('trialEndAt') && { trialEndAt: endOfBangkokDay(form.trialEndAt) }),
      ...(changed('currentPeriodEnd') && { currentPeriodEnd: form.currentPeriodEnd ? endOfBangkokDay(form.currentPeriodEnd) : null }),
    };
    if (Object.keys(data).length === 0) return onSaved();
    setSaving(true);
    setSaveError('');
    try {
      await api.updatePlatformFirm(token, firm.id, data);
      onSaved();
    } catch (err) {
      setSaveError(err instanceof ApiError ? err.message : 'บันทึกไม่สำเร็จ ลองใหม่อีกครั้ง');
    } finally {
      setSaving(false);
    }
  };

  return (
    <>
    <div className="space-y-6">
      <form onSubmit={save} className="space-y-3">
        {firm.stripeManaged && (
          <p className="rounded-lg bg-muted p-3 text-sm">
            สำนักงานนี้จ่ายผ่าน Stripe — สถานะ/แพ็กเกจอาจถูก webhook ของ Stripe เขียนทับเมื่อมีรอบบิลใหม่
          </p>
        )}
        <SelectField label="สถานะ" value={form.subscriptionStatus} onChange={(e) => setForm({ ...form, subscriptionStatus: e.target.value as PlatformFirm['subscriptionStatus'] })}>
          {STATUSES.map((s) => <option key={s} value={s}>{STATUS_LABEL[s]} ({s})</option>)}
        </SelectField>
        <SelectField label="แพ็กเกจ" value={form.subscriptionPlan} onChange={(e) => setForm({ ...form, subscriptionPlan: e.target.value as typeof form.subscriptionPlan })}>
          {!firm.subscriptionPlan && <option value="">— ไม่มี —</option>}
          {PLANS.map((p) => <option key={p} value={p}>{p}</option>)}
        </SelectField>
        <TextField label="จำนวนผู้ใช้สูงสุด" type="number" min={1} max={1000} required value={form.maxUsers} onChange={(e) => setForm({ ...form, maxUsers: e.target.value })} />
        <DateField label="ทดลองใช้ถึง (รวมวันนั้น)" required value={form.trialEndAt} onChange={(e) => setForm({ ...form, trialEndAt: e.target.value })} />
        <DateField
          label="รอบบิลถึง (เว้นว่าง = ไม่หมดอายุ)"
          hint="ใช้กับลูกค้าที่โอนเงินเอง: สถานะ ใช้งาน + วันสิ้นสุดรอบ"
          value={form.currentPeriodEnd}
          onChange={(e) => setForm({ ...form, currentPeriodEnd: e.target.value })}
        />
        {saveError && <p className="text-sm text-destructive">{saveError}</p>}
        <Button type="submit" className="shrink-0 whitespace-nowrap" disabled={saving}>{saving ? 'กำลังบันทึก…' : 'บันทึก'}</Button>
      </form>

      <section>
        <h3 ref={membersHeading} tabIndex={-1} className="mb-2 rounded-sm text-sm font-semibold focus-visible:outline focus-visible:outline-2 focus-visible:outline-ring">สมาชิก</h3>
        {memberLoadFailed ? (
          <LoadFailed message="โหลดรายชื่อสมาชิกไม่สำเร็จ" onRetry={reloadMembers} />
        ) : members === null ? (
          <Skeleton className="h-16 w-full rounded-lg" />
        ) : members.length === 0 ? (
          <p className="text-sm text-muted-foreground">ไม่มีสมาชิก</p>
        ) : (
          <ul className="divide-y rounded-lg border">
            {members.map((m) => (
              <li key={m.id} className="flex flex-wrap items-center justify-between gap-x-2 px-3 py-2 text-sm max-[479px]:gap-x-1.5 max-[479px]:px-2.5">
                <span className="min-w-0 [overflow-wrap:anywhere]">
                  {m.firstName} {m.lastName}
                  <span className="block text-xs text-muted-foreground">{m.email}</span>
                </span>
                <div className="ml-auto flex flex-wrap items-center gap-x-2 gap-y-0.5 max-[479px]:gap-x-1.5">
                  <Badge variant="outline" className="shrink-0 whitespace-nowrap rounded-full px-2.5 py-0.5 font-semibold leading-4">{m.role}</Badge>
                  <Button
                    type="button"
                    variant="ghost"
                    className="shrink-0 gap-1.5 whitespace-nowrap px-2 py-0 text-destructive hover:bg-destructive/[.08] max-[479px]:px-1.5"
                    aria-label={`ลบผู้ใช้ ${m.firstName} ${m.lastName}`}
                    onClick={() => setDeletingMember(m)}
                  >
                    <Trash2 aria-hidden="true" className="h-4 w-4 shrink-0" />
                    ลบผู้ใช้
                  </Button>
                </div>
              </li>
            ))}
          </ul>
        )}
        <p className="mt-2 text-xs text-muted-foreground">ลบผู้ใช้เมื่อสมัครผิดหรือเจ้าของบัญชีขอลบ</p>
        <p role="status" className="mt-2 text-sm text-success empty:mt-0">{memberStatus}</p>
      </section>

      <section aria-labelledby="firm-danger-title" className="rounded-lg border border-destructive bg-destructive/[.035] p-4">
        <h3 id="firm-danger-title" className="font-bold">ลบสำนักงาน</h3>
        <p className="mt-1 text-sm">ลบสำนักงานนี้และข้อมูลทั้งหมดถาวร คดี ลูกค้า เอกสาร และงานจะหายไป กู้คืนไม่ได้</p>
        <div className="mt-3">
          <ActionWithHint
            variant="destructive"
            className="shrink-0 whitespace-nowrap"
            hint="ต้องพิมพ์ slug เพื่อยืนยันก่อนลบ"
            onClick={() => setDeletingFirm(true)}
          >
            ลบสำนักงาน…
          </ActionWithHint>
        </div>
      </section>
    </div>

      {/* Outside space-y-6: its sibling margin would pin the modal to the top of the screen. */}
      {deletingMember && (
        <DeleteUserDialog
          token={token}
          member={deletingMember}
          onClose={() => setDeletingMember(null)}
          onDeleted={({ mode }) => {
            setDeletingMember(null);
            membersHeading.current?.focus({ preventScroll: true });
            setMemberStatus(mode === 'DELETED' ? 'ลบบัญชีแล้ว' : 'ล้างข้อมูลส่วนตัวแล้ว');
            setMembers((current) => current?.filter(({ id }) => id !== deletingMember.id) ?? null);
            reloadMembers();
            onMembersChanged();
          }}
        />
      )}
      {deletingFirm && (
        <DeleteFirmDialog
          token={token}
          firm={firm}
          onClose={() => setDeletingFirm(false)}
          onDeleted={onDeleted}
        />
      )}
    </>
  );
}
