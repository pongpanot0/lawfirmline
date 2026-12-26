'use client';

import { useEffect, useState } from 'react';
import { Building2, Check, Clock, Copy, MessageCircle, UserRoundCheck, X } from 'lucide-react';
import { REFERRAL_REWARD_MONTHS, type ReferralOverview } from '@lawfirm/shared';
import { ActionWithHint } from '@/components/ui/ActionWithHint';
import { Badge } from '@/components/ui/badge';
import { Card } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { LoadFailed } from '@/components/ui/LoadFailed';
import { InlineEmptyState, Skeleton } from '@/components/ui/misc';
import { api, ApiError } from '@/lib/api';
import { formatDate } from '@/lib/utils';

const months = `${REFERRAL_REWARD_MONTHS} เดือน`;

const badges = {
  SIGNED_UP: ['สมัครแล้ว ยังไม่จ่าย', 'muted', UserRoundCheck],
  PAID: ['จ่ายแล้ว รอตรวจ', 'warning', Clock],
  APPROVED: ['อนุมัติแล้ว รอให้สิทธิ์', 'warning', Clock],
  REWARDED: [`ได้เพิ่ม ${months}แล้ว`, 'success', Check],
  REJECTED: ['ไม่ผ่านการตรวจ', 'destructive', X],
} as const;

function ReferralBadge({ item }: { item: ReferralOverview['items'][number] }) {
  const [label, variant, Icon] = badges[item.status === 'APPROVED' && item.rewardedAt ? 'REWARDED' : item.status];
  return (
    <Badge variant={variant} className="gap-1.5 whitespace-nowrap rounded-full font-semibold sm:px-3 sm:text-sm">
      <Icon className="size-3.5" aria-hidden />{label}
    </Badge>
  );
}

export function ReferralCard({ token }: { token: string }) {
  const [overview, setOverview] = useState<ReferralOverview | null>(null);
  const [error, setError] = useState('');
  const [attempt, setAttempt] = useState(0);
  const [copyState, setCopyState] = useState<'idle' | 'copied' | 'failed'>('idle');

  useEffect(() => {
    let current = true;
    setError('');
    api.getReferralOverview(token)
      .then(data => { if (current) setOverview(data); })
      .catch(err => { if (current) setError(err instanceof ApiError ? err.message : 'โหลดข้อมูลการแนะนำไม่สำเร็จ'); });
    return () => { current = false; };
  }, [token, attempt]);

  async function copy(url: string) {
    try {
      await navigator.clipboard.writeText(url);
      setCopyState('copied');
    } catch {
      setCopyState('failed');
    }
  }

  if (error) return <LoadFailed message={error} onRetry={() => setAttempt(n => n + 1)} />;
  if (!overview) return <div role="status" aria-label="กำลังโหลดข้อมูลการแนะนำ"><Skeleton className="h-64" /></div>;

  return (
    <Card className="rounded-xl p-5 shadow-card md:p-7">
      <h2 className="text-xl font-bold">แนะนำสำนักงานเพื่อน</h2>
      <p className="mt-2 max-w-3xl text-muted-foreground">
        เมื่อเพื่อนสมัครผ่านลิงก์นี้และจ่ายเงินครั้งแรก เพื่อนได้ใช้ฟรีเพิ่ม <span className="whitespace-nowrap">{months}</span> และสำนักงานคุณได้ <span className="whitespace-nowrap">{months}</span>หลังทีมงานตรวจแล้ว
      </p>
      <div className="mt-5 grid gap-3 lg:grid-cols-[minmax(0,1fr)_auto]">
        <label className="min-w-0 font-semibold leading-6">ลิงก์แนะนำของสำนักงาน
          <Input readOnly value={overview.url} onFocus={e => e.target.select()} className="mt-1 h-[46px] text-sm font-normal sm:text-base" />
        </label>
        <div className="grid grid-cols-2 gap-3 lg:pt-7 lg:[&_button]:h-[46px] [&_button]:w-full [&_small]:self-center">
          <ActionWithHint className="lg:px-5" hint="นำไปวางในข้อความ" onClick={() => copy(overview.url)}>
            <Copy className="size-4" aria-hidden />คัดลอกลิงก์
          </ActionWithHint>
          <ActionWithHint variant="outline" className="lg:px-4" hint="เลือกแชตก่อนส่ง"
            onClick={() => window.open(`https://line.me/R/share?text=${encodeURIComponent(overview.url)}`, '_blank', 'noopener,noreferrer')}>
            <MessageCircle className="size-4" aria-hidden />ส่งทาง LINE
          </ActionWithHint>
        </div>
      </div>
      {copyState === 'copied' && <p role="status" className="mt-2 text-sm text-success">คัดลอกลิงก์แล้ว</p>}
      {copyState === 'failed' && <p role="alert" className="mt-2 text-sm text-destructive">คัดลอกไม่ได้ เลือกลิงก์ในช่องแล้วคัดลอกเอง</p>}
      <div className="mt-6 border-t pt-5">
        <h3 className="mb-2 text-lg font-bold">สำนักงานที่แนะนำ</h3>
        {overview.items.length === 0 ? (
          <InlineEmptyState title="ยังไม่มีสำนักงานสมัครผ่านลิงก์นี้" />
        ) : (
          <ul className="divide-y">
            {overview.items.map(item => (
              <li key={item.id} className="flex min-h-16 items-center justify-between gap-3 py-3">
                <div className="flex min-w-0 items-center gap-3 text-sm font-medium [overflow-wrap:anywhere] sm:text-base">
                  <Building2 className="hidden size-4 shrink-0 text-muted-foreground sm:block" aria-hidden />{item.firmName}
                </div>
                <div className="shrink-0 text-right">
                  <ReferralBadge item={item} />
                  {item.rewardedAt && <p className="mt-1 text-xs tabular-nums text-muted-foreground">ได้รับเมื่อ {formatDate(item.rewardedAt)}</p>}
                </div>
              </li>
            ))}
          </ul>
        )}
      </div>
    </Card>
  );
}
