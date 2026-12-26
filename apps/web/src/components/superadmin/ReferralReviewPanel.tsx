'use client';

import { useEffect, useState } from 'react';
import { Check, RefreshCw, TriangleAlert, X } from 'lucide-react';
import { REFERRAL_STATUSES, type ReferralReviewRow, type ReferralStatus } from '@lawfirm/shared';
import { PageHeader } from '@/components/samnuan/PageHeader';
import { ActionWithHint } from '@/components/ui/ActionWithHint';
import { Badge } from '@/components/ui/badge';
import { Card, CardContent } from '@/components/ui/card';
import { SelectField } from '@/components/ui/form-fields';
import { LoadFailed } from '@/components/ui/LoadFailed';
import { EmptyState, Skeleton } from '@/components/ui/misc';
import { api, ApiError } from '@/lib/api';
import { confirmDialog } from '@/lib/confirm-dialog';
import { formatDate } from '@/lib/utils';

const statusLabel = {
  SIGNED_UP: 'สมัครแล้ว ยังไม่จ่าย',
  PAID: 'จ่ายแล้ว รอตรวจ',
  APPROVED: 'อนุมัติแล้ว',
  REJECTED: 'ไม่ผ่านการตรวจ',
};
const actionLabel = { approve: 'อนุมัติ', reject: 'ไม่อนุมัติ', recheck: 'ตรวจซ้ำ' };
const publicDomains = new Set([
  'gmail.com', 'googlemail.com', 'hotmail.com', 'hotmail.co.th', 'outlook.com', 'outlook.co.th',
  'live.com', 'live.co.th', 'msn.com', 'yahoo.com', 'yahoo.co.th', 'ymail.com', 'icloud.com',
  'me.com', 'mac.com', 'proton.me', 'protonmail.com', 'aol.com', 'mail.com', 'gmx.com', 'fastmail.com',
]);

function ownerWarning({ referrer, referred }: ReferralReviewRow) {
  const first = referrer.ownerEmail?.trim().toLowerCase();
  const second = referred.ownerEmail?.trim().toLowerCase();
  if (!first || !second) return '';
  if (first === second) return 'เจ้าของทั้งสองสำนักงานใช้อีเมลเดียวกัน';
  const domain = first.split('@')[1];
  if (domain && domain === second.split('@')[1] && !publicDomains.has(domain)) {
    return `อีเมลเจ้าของทั้งสองสำนักงานใช้โดเมนเดียวกัน (${domain})`;
  }
  return '';
}

function FirmDetails({ label, firm }: { label: string; firm: ReferralReviewRow['referrer'] }) {
  return (
    <div className="min-w-0 space-y-1 [overflow-wrap:anywhere]">
      <p className="whitespace-nowrap text-xs text-muted-foreground">{label}</p>
      <p className="font-semibold">{firm.firmName}</p>
      <p className="text-sm text-muted-foreground">{firm.ownerEmail || 'ไม่มีอีเมลเจ้าของ'}</p>
    </div>
  );
}

export function ReferralReviewPanel({ token }: { token: string }) {
  const [status, setStatus] = useState<ReferralStatus | ''>('PAID');
  const [rows, setRows] = useState<ReferralReviewRow[] | null>(null);
  const [revision, setRevision] = useState(0);
  const [loadError, setLoadError] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  useEffect(() => {
    let current = true;
    setLoadError('');
    setRows(null);
    api.getPlatformReferrals(token, status || undefined)
      .then(data => { if (current) setRows(data); })
      .catch(err => { if (current) setLoadError(err instanceof ApiError ? err.message : 'โหลดรายการแนะนำไม่สำเร็จ'); });
    return () => { current = false; };
  }, [token, status, revision]);

  async function review(row: ReferralReviewRow, action: keyof typeof actionLabel) {
    if (saving) return;
    const label = actionLabel[action];
    if (action !== 'recheck') {
      const effect = action === 'approve' ? 'ผู้แนะนำจะได้สิทธิ์เพิ่ม 2 เดือนเมื่อใช้แพ็กเกจที่ชำระเงิน' : 'ผู้แนะนำจะไม่ได้รับสิทธิ์เพิ่ม 2 เดือน';
      const message = [`${label}การแนะนำนี้?`, `${row.referrer.firmName} แนะนำ ${row.referred.firmName}`, ownerWarning(row), effect].filter(Boolean).join('\n');
      if (!await confirmDialog(message, { action: label, danger: action === 'reject' })) return;
    }
    setSaving(true);
    setError('');
    setNotice('');
    try {
      await api.reviewReferral(token, row.id, action);
      setNotice(`${label}รายการของ ${row.referred.firmName} แล้ว`);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'บันทึกผลตรวจไม่สำเร็จ ตรวจสถานะแล้วลองอีกครั้ง');
    } finally {
      // Approval may already be committed even if the subsequent Stripe credit failed.
      setRevision(n => n + 1);
      setSaving(false);
    }
  }

  return (
    <div>
      <PageHeader title="การแนะนำสำนักงาน" description="ตรวจชื่อสำนักงานและอีเมลเจ้าของทั้งสองฝ่ายก่อนให้สิทธิ์ผู้แนะนำ" />
      <SelectField label="สถานะ" containerClassName="mb-4 max-w-xs" value={status} disabled={saving}
        onChange={e => { setStatus(e.target.value as ReferralStatus | ''); setError(''); setNotice(''); }}>
        <option value="">ทุกสถานะ</option>
        {REFERRAL_STATUSES.map(value => <option key={value} value={value}>{statusLabel[value]}</option>)}
      </SelectField>
      {error && <p role="alert" className="mb-4 text-sm text-destructive">{error}</p>}
      {notice && <p role="status" className="mb-4 text-sm text-success [overflow-wrap:anywhere]">{notice}</p>}
      {loadError ? (
        <LoadFailed message={loadError} onRetry={() => setRevision(n => n + 1)} />
      ) : !rows ? (
        <div role="status" aria-label="กำลังโหลดรายการแนะนำ" className="space-y-2">
          {[0, 1, 2].map(i => <Skeleton key={i} className="h-32 rounded-xl" />)}
        </div>
      ) : rows.length === 0 ? (
        <EmptyState title={status ? 'ไม่มีรายการในสถานะนี้' : 'ยังไม่มีรายการแนะนำ'} />
      ) : (
        <ul className="space-y-2">
          {rows.map(row => {
            const warning = ownerWarning(row);
            const waiting = row.status === 'APPROVED' && !row.referrer.rewardedAt;
            return (
              <li key={row.id}>
                <Card>
                  <CardContent className="space-y-4 p-4">
                    <div className="grid gap-4 md:grid-cols-[1fr_1fr_auto]">
                      <FirmDetails label="สำนักงานผู้แนะนำ" firm={row.referrer} />
                      <FirmDetails label="สำนักงานที่สมัคร" firm={row.referred} />
                      <div className="space-y-1 md:text-right">
                        <Badge variant={row.status === 'PAID' || waiting ? 'warning' : row.status === 'APPROVED' ? 'success' : 'muted'} className="whitespace-nowrap">
                          {waiting ? 'อนุมัติแล้ว รอให้สิทธิ์' : statusLabel[row.status]}
                        </Badge>
                        <p className="text-sm tabular-nums">{row.paidAt ? `จ่ายครั้งแรก ${formatDate(row.paidAt)}` : 'ยังไม่จ่ายเงิน'}</p>
                        {row.needsCheck && <p className="text-sm text-warning">ต้องตรวจสิทธิ์ซ้ำ</p>}
                      </div>
                    </div>
                    {warning && <p className="flex gap-2 rounded-lg bg-warning/10 p-3 text-sm text-warning [overflow-wrap:anywhere]">
                      <TriangleAlert className="mt-0.5 size-4 shrink-0" aria-hidden />{warning}
                    </p>}
                    {(row.status === 'PAID' || row.needsCheck || waiting) && (
                      <div className="flex flex-wrap gap-3 border-t pt-3 [&_button]:w-full [&_small]:self-center">
                        {row.status === 'PAID' && (
                          <>
                            <ActionWithHint hint="ให้สิทธิ์ผู้แนะนำ" disabled={saving} onClick={() => review(row, 'approve')}>
                              <Check className="size-4" aria-hidden />อนุมัติ
                            </ActionWithHint>
                            <ActionWithHint variant="outline" className="text-destructive" hint="ไม่ให้สิทธิ์ผู้แนะนำ" disabled={saving} onClick={() => review(row, 'reject')}>
                              <X className="size-4" aria-hidden />ไม่อนุมัติ
                            </ActionWithHint>
                          </>
                        )}
                        {(row.needsCheck || waiting) && (
                          <ActionWithHint hint="ตรวจและให้สิทธิ์ที่ค้าง" variant="outline" disabled={saving} onClick={() => review(row, 'recheck')}>
                            <RefreshCw className="size-4" aria-hidden />ตรวจซ้ำ
                          </ActionWithHint>
                        )}
                      </div>
                    )}
                  </CardContent>
                </Card>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
