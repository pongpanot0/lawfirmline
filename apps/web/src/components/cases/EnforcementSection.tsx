'use client';

import { useEffect, useRef, useState } from 'react';
import { CalendarDays, Circle, CircleCheck, Pencil, Plus, Wallet } from 'lucide-react';
import { ENFORCEMENT_ASSET_KIND_LABELS, ENFORCEMENT_ASSET_STATUS_LABELS } from '@lawfirm/shared';
import { api, type EnforcementView } from '@/lib/api';
import { clientMoneyAmount as money } from '@/lib/client-money-doc';
import { thaiDateLabel } from '@/lib/thai-date';
import { ActionWithHint } from '@/components/ui/ActionWithHint';
import { Button } from '@/components/ui/button';
import { LoadFailed } from '@/components/ui/LoadFailed';
import { InlineEmptyState, Skeleton } from '@/components/ui/misc';
import v2 from '@/components/case-page/v2.module.css';
import { EnforcementDialog, type EnforcementAction } from './EnforcementDialogs';

const columns = 'md:grid-cols-[minmax(0,1fr)_180px_160px_120px] md:gap-x-4 xl:grid-cols-[minmax(0,1fr)_180px_180px_150px]';
const statusStyle = {
  FOUND: 'bg-[#eeebe3]',
  REQUESTED: 'bg-[#e6eef7] text-[#2b5a8a]',
  SEIZED: 'bg-[#e5f3ec] text-[#227052]',
  SOLD: 'bg-[#e5f3ec] text-[#227052]',
  RELEASED: 'bg-muted text-muted-foreground',
};

function Total({ label, amount, positive }: { label: string; amount: number | null; positive?: boolean }) {
  return <div className="flex flex-wrap items-baseline justify-between gap-x-2 md:w-fit md:flex-col md:items-end">
    <dt className={`${v2.label} whitespace-nowrap max-md:!text-sm md:self-start`}>{label}</dt>
    <dd className={`ml-auto whitespace-nowrap text-right text-xl font-bold tabular-nums md:text-2xl ${positive ? 'text-[#227052]' : ''}`}>
      {amount === null ? '—' : money(amount)}
    </dd>
  </div>;
}

export function EnforcementSection({ token, caseId, readOnly, onChanged }: {
  token: string; caseId: string; readOnly: boolean; onChanged: () => void;
}) {
  const [view, setView] = useState<EnforcementView | null>(null);
  const [error, setError] = useState('');
  const [attempt, setAttempt] = useState(0);
  const [action, setAction] = useState<EnforcementAction | null>(null);
  const heading = useRef<HTMLHeadingElement>(null);

  useEffect(() => {
    let active = true;
    setError('');
    api.getEnforcement(token, caseId).then(result => {
      if (active) setView(result);
    }).catch(err => {
      if (active) setError(err instanceof Error ? err.message : 'โหลดข้อมูลบังคับคดีไม่สำเร็จ');
    });
    return () => { active = false; };
  }, [token, caseId, attempt]);

  if (error) return <LoadFailed message={`โหลดข้อมูลบังคับคดีอีกครั้งได้ · ${error}`} onRetry={() => setAttempt(n => n + 1)} />;
  if (!view) return <div role="status"><span className="sr-only">กำลังโหลดข้อมูลบังคับคดี</span><Skeleton className="h-20 w-full" /></div>;
  if (!view.visible) return null;

  const steps = [
    ['ออกคำบังคับ', view.decreeAt],
    ['ออกหมายบังคับคดี', view.writAt],
    ['ตั้งเรื่องบังคับคดี', view.officeFiledAt],
  ] as const;
  const office = [view.officeName, view.officeFileNo && `เรื่องที่ ${view.officeFileNo}`].filter(Boolean).join(' · ');
  const assetById = new Map(view.assets.map(asset => [asset.id, asset]));

  return <section aria-labelledby="enforcement-title" className={`${v2.card} mb-5 min-w-0 shadow-[0_4px_16px_rgba(20,46,67,.06)]`}>
    <div className="p-5">
      <h2 ref={heading} tabIndex={-1} id="enforcement-title" className="text-xl font-bold">บังคับคดีและสืบทรัพย์</h2>
      <dl className="mt-5 grid gap-3 md:grid-cols-3">
        {view.judgmentAmount === null
          ? <div className="text-sm text-muted-foreground"><dt className="sr-only">ยอดตามคำพิพากษา</dt><dd>ยังไม่ได้บันทึกยอดตามคำพิพากษา</dd></div>
          : <Total label="ยอดตามคำพิพากษา" amount={view.judgmentAmount} />}
        <Total label="ได้คืนแล้ว" amount={view.recovered} positive />
        <Total label="คงเหลือ" amount={view.remaining} />
      </dl>
      <p className={v2.hint}>ไม่รวมดอกเบี้ยและค่าใช้จ่าย</p>
      <ol className="mt-5 grid gap-4 border-t border-[#e2e0d8] pt-5 md:grid-cols-3 md:gap-3">
        {steps.map(([label, date]) => {
          const Icon = date ? CircleCheck : Circle;
          return <li key={label} className="flex items-start gap-2 text-sm">
            <Icon aria-hidden className={`mt-0.5 h-[17px] w-[17px] shrink-0 ${date ? 'text-[#227052]' : 'text-muted-foreground'}`} />
            <div className="flex-1 max-md:flex max-md:flex-wrap max-md:justify-between">
              <span className="block whitespace-nowrap">{label}</span>
              <span className="whitespace-nowrap font-semibold">{date ? thaiDateLabel(date) : 'ยังไม่ระบุ'}</span>
            </div>
          </li>;
        })}
      </ol>
      <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm [overflow-wrap:anywhere]">{office || 'ยังไม่ได้ระบุสำนักงานและเลขที่เรื่อง'}</p>
        {!readOnly && <ActionWithHint variant="outline" className={`${v2.btn} ${v2.outline}`}
          hint="บันทึกวันของแต่ละขั้นและเลขที่เรื่อง" onClick={() => setAction({ kind: 'dates' })}>
          <Pencil aria-hidden className="h-4 w-4" />แก้วันที่และสำนักงาน
        </ActionWithHint>}
      </div>
      <div className="mt-5 flex flex-wrap items-center justify-between gap-3 rounded-lg bg-[#f3f7fb] p-4">
        <div>
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
            <b className="inline-flex items-center gap-1 whitespace-nowrap"><CalendarDays aria-hidden className="h-[17px] w-[17px]" />สืบทรัพย์รอบถัดไป</b>
            <strong className="whitespace-nowrap max-md:ml-6">{view.nextSearchAt ? thaiDateLabel(view.nextSearchAt) : 'ยังไม่กำหนด'}</strong>
          </div>
          {!readOnly && <p id="search-hint" className={v2.hint}>{view.nextSearchAt ? 'เปลี่ยนวันแล้ว ระบบจะย้ายนัดและเตือนตามวันใหม่' : 'เลือกวันเพื่อลงนัดในปฏิทินและตั้งเตือน'}</p>}
        </div>
        {!readOnly && <Button variant="outline" className={`${v2.btn} ${v2.outline}`} aria-describedby="search-hint" onClick={() => setAction({ kind: 'search' })}>
          {view.nextSearchAt ? 'เปลี่ยนวัน' : 'กำหนดวัน'}
        </Button>}
      </div>
    </div>

    <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[#e2e0d8] px-5 py-4">
      <div>
        <h3 className="text-lg font-bold">ทรัพย์ที่พบ</h3>
        {!readOnly && view.assets.length > 0 && <p id="asset-hint" className={v2.hint}>เลือกทรัพย์เพื่อแก้ไขหรือลบ</p>}
      </div>
      {!readOnly && <div className="flex flex-wrap gap-x-4 gap-y-3">
        <ActionWithHint className={`${v2.btn} ${v2.primary}`} hint="ระบุทรัพย์และวันติดตาม" onClick={() => setAction({ kind: 'asset' })}>
          <Plus aria-hidden className="h-4 w-4" />เพิ่มทรัพย์
        </ActionWithHint>
        <ActionWithHint variant="outline" className={`${v2.btn} ${v2.outline}`} hint={view.remaining === null ? 'เพิ่มยอดเงินที่ได้รับคืน' : 'หักยอดที่ได้รับจากยอดคงเหลือ'} onClick={() => setAction({ kind: 'recovery' })}>
          <Wallet aria-hidden className="h-4 w-4" />บันทึกเงินที่ได้คืน
        </ActionWithHint>
      </div>}
    </div>
    {view.assets.length === 0 ? <div className="px-5 pb-4"><InlineEmptyState title="ยังไม่ได้บันทึกทรัพย์" /></div> : <>
      <div className={`${columns} hidden border-t border-[#e2e0d8] bg-[#f8f7f3] px-5 py-2.5 text-[13px] font-semibold text-muted-foreground md:grid`}>
        <span>ชนิดและรายละเอียด</span><span className="text-right">มูลค่าประเมิน</span><span className="pl-4">สถานะ</span><span className="text-right">ติดตามอีกครั้ง</span>
      </div>
      {view.assets.map(asset => {
        const Row = readOnly ? 'div' : 'button';
        return <Row key={asset.id} {...(!readOnly && { type: 'button' as const, 'aria-describedby': 'asset-hint', onClick: () => setAction({ kind: 'asset', asset }) })}
          className={`${columns} grid w-full grid-cols-[minmax(0,1fr)_auto] items-center gap-1 border-t border-[#e2e0d8] p-4 text-left text-sm md:px-5 md:py-3.5 md:text-[15px] ${readOnly ? '' : 'hover:bg-muted focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring'}`}>
          <span className="min-w-0">
            <b className="whitespace-nowrap">{ENFORCEMENT_ASSET_KIND_LABELS[asset.kind]}</b>
            <span className={`${v2.hint} block [overflow-wrap:anywhere]`}>{asset.description}</span>
            {readOnly && asset.note && <span className={`${v2.hint} block [overflow-wrap:anywhere]`}>{asset.note}</span>}
          </span>
          <span className="w-fit whitespace-nowrap font-semibold tabular-nums max-md:row-start-2 md:justify-self-end md:text-right">
            <span className={`${v2.label} block md:hidden`}>มูลค่าประเมิน</span>
            {asset.estimatedValue === null ? '—' : money(asset.estimatedValue)}
          </span>
          <span className="max-md:col-start-2 max-md:row-start-1 max-md:self-start max-md:text-right md:pl-4">
            <span className={`${statusStyle[asset.status]} inline-flex whitespace-nowrap rounded-full px-3 py-1 text-sm font-semibold`}>{ENFORCEMENT_ASSET_STATUS_LABELS[asset.status]}</span>
          </span>
          <span className="whitespace-nowrap text-right">
            <span className={`${v2.label} block md:hidden`}>ติดตามอีกครั้ง</span>
            {asset.nextAt ? thaiDateLabel(asset.nextAt) : '—'}
          </span>
        </Row>;
      })}
    </>}

    <div className="border-t border-[#e2e0d8] px-5 py-4">
      <h3 className="text-lg font-bold">เงินที่ได้คืน</h3>
      <div className="mt-2 divide-y divide-[#e2e0d8]">
        {!view.recoveries.length && <InlineEmptyState title="ยังไม่ได้บันทึกเงินที่ได้คืน" />}
        {view.recoveries.map(row => {
          const asset = row.assetId && assetById.get(row.assetId);
          return <div key={row.id} className="flex flex-wrap items-center justify-between gap-3 py-2">
            <div className="min-w-0 flex-[1_1_9rem] [overflow-wrap:anywhere]">
              <div className={row.voidedAt ? 'text-muted-foreground line-through' : ''}>
                <b className="block w-fit whitespace-nowrap text-right tabular-nums">{money(row.amount)}</b>
                <p className={v2.hint}>{[thaiDateLabel(row.receivedAt), asset && asset.description, row.note].filter(Boolean).join(' · ')}</p>
              </div>
              {row.voidedAt && <p className="mt-1 text-sm">ยกเลิกแล้ว · {row.voidReason}</p>}
            </div>
            {!readOnly && !row.voidedAt && <Button variant="ghost" className={`${v2.btn} ${v2.ghost}`} aria-describedby="void-hint"
              onClick={() => setAction({ kind: 'void', recovery: row })}>ยกเลิกรายการ</Button>}
          </div>;
        })}
      </div>
      {!readOnly && view.recoveries.some(row => !row.voidedAt) &&
        <p id="void-hint" className={v2.hint}>{view.remaining === null ? 'ยกเลิกแล้วจะไม่นับยอดนี้' : 'ยกเลิกแล้วยอดคงเหลือจะเพิ่มกลับ'} ต้องใส่เหตุผล</p>}
    </div>

    {action && !readOnly && <EnforcementDialog action={action} token={token} caseId={caseId} view={view}
      onClose={() => setAction(null)} onSaved={updated => {
        setView(updated);
        setAction(null);
        onChanged();
      }} fallbackFocus={heading} />}
  </section>;
}
