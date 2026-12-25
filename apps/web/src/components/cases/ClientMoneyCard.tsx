'use client';

import { useRef, useState, type MouseEvent } from 'react';
import { CircleSlash, Plus, Printer } from 'lucide-react';
import { CLIENT_MONEY_KIND_LABELS, type ClientMoneyView } from '@lawfirm/shared';
import { ActionWithHint } from '@/components/ui/ActionWithHint';
import { Button } from '@/components/ui/button';
import { LoadFailed } from '@/components/ui/LoadFailed';
import { PageLoading } from '@/components/ui/misc';
import { openBillingDocWindow } from '@/lib/billing-doc';
import { buildClientMoneyDocHtml, clientMoneyAmount as money, entryLabel, entryMovement } from '@/lib/client-money-doc';
import { thaiDateLabel } from '@/lib/thai-date';
import v2 from '@/components/case-page/v2.module.css';
import { ClientMoneyDialog, type ClientMoneyAction } from './ClientMoneyDialogs';

const columns = 'lg:grid-cols-[130px_minmax(0,1fr)_minmax(90px,155px)_minmax(120px,auto)_minmax(120px,auto)] lg:gap-x-4';
const actions = [
  ['DEPOSIT', 'รับเงินเพิ่ม'], ['EXPENSE', 'จ่ายรายการที่อนุมัติแล้ว'],
  ['INVOICE', 'ชำระใบแจ้งหนี้พร้อมออกใบเสร็จ'], ['REFUND', 'คืนยอดที่เหลือให้ลูกความ'],
] as const;

export function ClientMoneyCard({ token, caseId, firmName, matter, view, onRetry, onSaved }: {
  token: string;
  caseId: string;
  firmName: string;
  matter: { ownRef: string; title: string } | null;
  view: ClientMoneyView | null | undefined;
  onRetry: () => void;
  onSaved: (view: ClientMoneyView) => void;
}) {
  const [dialog, setDialog] = useState<{ action: ClientMoneyAction; createRequestId: string } | null>(null);
  const [printError, setPrintError] = useState('');
  const heading = useRef<HTMLHeadingElement>(null);
  const open = (event: MouseEvent<HTMLButtonElement>, action: ClientMoneyAction) => {
    event.currentTarget.focus();
    setDialog({ action, createRequestId: crypto.randomUUID() });
  };

  if (view === undefined) return <PageLoading title="กำลังโหลดเงินรับฝากจากลูกความ" lines={2} />;
  if (!view) return <LoadFailed message="โหลดเงินรับฝากจากลูกความไม่สำเร็จ ลองโหลดอีกครั้ง" onRetry={onRetry} />;

  const { entries, canManage } = view;
  const print = () => {
    if (!matter || !firmName) {
      setPrintError('ข้อมูลสำนักงานหรือคดีไม่ครบ โหลดข้อมูลอีกครั้งก่อนพิมพ์');
      return;
    }
    const html = buildClientMoneyDocHtml({ ...matter, firmName, view });
    setPrintError(openBillingDocWindow(html) ? '' : 'เปิดหน้าพิมพ์ไม่ได้ ให้อนุญาตป๊อปอัปแล้วลองอีกครั้ง');
  };

  return (
    <section aria-labelledby="client-money-title" className={`${v2.card} samnuan-paper min-w-0 text-foreground shadow-card`}>
      <div className="p-5">
        <div className="flex flex-wrap items-start justify-between gap-x-3 gap-y-1">
          <h2 ref={heading} tabIndex={-1} id="client-money-title" className="text-xl font-bold">เงินรับฝากจากลูกความ</h2>
          {canManage && entries.length > 0 && (
            <div className="flex flex-wrap items-center gap-x-2">
              <Button type="button" variant="ghost" className="-my-2 px-0 text-[15px] text-muted-foreground" onClick={print} aria-describedby="client-money-print">
                <Printer aria-hidden className="h-4 w-4" />พิมพ์ใบสรุป
              </Button>
              <span id="client-money-print" className="text-[13px] text-muted-foreground">ดูยอดและรายการทั้งหมด</span>
            </div>
          )}
        </div>
        {printError && <p role="alert" className={v2.error}>{printError}</p>}
        {!entries.length ? (
          <div className="mt-4 flex flex-wrap items-center justify-between gap-4 border-t pt-4">
            <div>
              <p className="font-semibold">ยังไม่มีเงินรับฝากในคดีนี้</p>
              <p className={v2.hint}>บันทึกเงินที่ลูกความฝากไว้จ่ายค่าใช้จ่ายหรือชำระใบแจ้งหนี้ของคดีนี้</p>
            </div>
            {canManage && <ActionWithHint size="default" hint="ระบุยอดและวิธีรับเงิน" className="text-[15px]" onClick={e => open(e, { kind: 'DEPOSIT' })}>
              <Plus aria-hidden className="h-4 w-4" />รับเงินฝาก
            </ActionWithHint>}
          </div>
        ) : (
          <div className="mt-4 flex flex-wrap items-center justify-between gap-5">
            <div aria-live="polite" className="min-w-0 tabular-nums">
              <div className="flex flex-wrap items-baseline gap-x-3 font-semibold">
                คงเหลือ <b className="text-right text-[28px] [overflow-wrap:anywhere]">{money(view.balance)}</b>
              </div>
              <div className="text-sm text-muted-foreground">รับฝากแล้ว {money(view.deposited)}</div>
              <div className="text-sm text-muted-foreground">ใช้ไป {money(view.used)}</div>
            </div>
            {canManage && (
              <div className="w-full min-w-0 sm:w-auto">
                <div className="grid grid-cols-2 gap-2 sm:flex sm:flex-wrap">
                  {actions.map(([kind]) => (
                    <Button key={kind} type="button" variant={kind === 'DEPOSIT' ? 'default' : 'outline'}
                      className="px-2 sm:px-4 sm:text-[15px]" aria-describedby={`hint-${kind}`}
                      onClick={e => open(e, { kind })}>
                      {kind === 'DEPOSIT' && <Plus aria-hidden className="h-4 w-4" />}
                      {kind === 'REFUND' ? 'คืนเงิน' : CLIENT_MONEY_KIND_LABELS[kind]}
                    </Button>
                  ))}
                </div>
                <p className={v2.hint}>
                  {actions.map(([kind, hint], index) => <span key={kind}>{index > 0 && ' · '}<span id={`hint-${kind}`}>{hint}</span></span>)}
                </p>
              </div>
            )}
          </div>
        )}
      </div>
      {entries.length > 0 && <>
        <div className={`${columns} hidden border-t bg-[#f8f7f3] px-5 py-2.5 text-[13px] font-semibold text-muted-foreground lg:grid`}>
          <span>วันที่</span><span>รายการ</span><span>ผู้บันทึก</span>
          <span className="text-right">เงินเข้า / ออก</span><span className="text-right">คงเหลือ</span>
        </div>
        <ul aria-label="รายการเงินรับฝาก">
          {entries.map(entry => {
            const cancelled = entry.voidedAt ? 'text-muted-foreground line-through' : '';
            const reason = entry.voidedAt && <>ยกเลิก · {entry.voidReason}</>;
            return (
              <li key={entry.id} className={`${columns} relative grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-2 gap-y-1 border-t p-4 text-sm [overflow-wrap:anywhere] lg:px-5 lg:py-3.5 lg:text-[15px]`}>
                <time dateTime={entry.occurredAt} className="max-lg:text-[13px] max-lg:text-muted-foreground">{thaiDateLabel(entry.occurredAt)}</time>
                <div className="min-w-0 max-lg:col-start-1 max-lg:row-start-2">
                  <div className="flex flex-wrap items-center gap-x-3">
                    <b className={cancelled}>{entryLabel(entry)}</b>
                    {canManage && entry.canVoid && !entry.voidedAt && entry.kind !== 'INVOICE' && (
                      <button type="button" aria-label={`ยกเลิกรายการ ${entryLabel(entry)}`}
                        onClick={e => open(e, { kind: 'VOID', entry })}
                        className="inline-flex min-h-11 items-center gap-1 whitespace-nowrap rounded text-xs text-muted-foreground hover:text-destructive focus-visible:ring-2 max-lg:absolute max-lg:right-4 max-lg:top-0 lg:-my-2.5">
                        <CircleSlash aria-hidden className="h-3.5 w-3.5" />ยกเลิก · ระบุเหตุผล
                      </button>
                    )}
                  </div>
                  {entry.note && <p className={v2.hint}>{entry.note}</p>}
                  {reason && <p className={`${v2.hint} max-lg:hidden`}>{reason}</p>}
                </div>
                <div className="max-lg:col-start-1 max-lg:row-start-3 max-lg:text-[13px] max-lg:text-muted-foreground">
                  <span className="lg:hidden">บันทึกโดย </span>{entry.createdByName}
                </div>
                <div className={`whitespace-nowrap text-right font-semibold tabular-nums max-lg:col-start-2 max-lg:row-start-2 ${cancelled || (entry.kind === 'DEPOSIT' ? 'text-[#227052]' : '')}`}>
                  {entryMovement(entry)}
                </div>
                <div className="whitespace-nowrap text-right font-semibold tabular-nums max-lg:col-start-2 max-lg:row-start-3 max-lg:text-[13px] max-lg:text-muted-foreground">
                  <span className="font-normal lg:hidden">เหลือ </span>{money(entry.balanceAfter)}
                </div>
                {reason && <p className={`${v2.hint} col-span-2 lg:hidden`}>{reason}</p>}
              </li>
            );
          })}
        </ul>
      </>}
      {canManage && dialog && <ClientMoneyDialog {...dialog} view={view} caseId={caseId} token={token}
        onClose={() => setDialog(null)} onSaved={updated => {
          setDialog(null);
          onSaved(updated);
          if (!entries.length || dialog.action.kind === 'VOID') heading.current?.focus();
        }} />}
    </section>
  );
}
