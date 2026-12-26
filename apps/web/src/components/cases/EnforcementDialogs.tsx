'use client';

import { useEffect, useRef, useState, type FormEvent, type RefObject } from 'react';
import { Trash2, X } from 'lucide-react';
import {
  ENFORCEMENT_ASSET_KINDS, ENFORCEMENT_ASSET_KIND_LABELS, ENFORCEMENT_ASSET_STATUSES, ENFORCEMENT_ASSET_STATUS_LABELS,
  type EnforcementAssetKind, type EnforcementAssetStatus,
} from '@lawfirm/shared';
import { api, ApiError, type EnforcementAssetView, type EnforcementRecoveryView, type EnforcementView } from '@/lib/api';
import { bangkokDateInputValue } from '@/lib/bangkok';
import { clientMoneyAmount as money } from '@/lib/client-money-doc';
import { daysInMonth, thaiDateLabel } from '@/lib/thai-date';
import { ActionWithHint } from '@/components/ui/ActionWithHint';
import { Button } from '@/components/ui/button';
import { DateField, SelectField, TextareaField, TextField } from '@/components/ui/form-fields';
import { Modal } from '@/components/ui/misc';
import { MoneyInput } from '@/components/ui/MoneyInput';
import v2 from '@/components/case-page/v2.module.css';

export type EnforcementAction =
  | { kind: 'dates' }
  | { kind: 'search' }
  | { kind: 'asset'; asset?: EnforcementAssetView }
  | { kind: 'recovery' }
  | { kind: 'void'; recovery: EnforcementRecoveryView };

const field = 'h-[46px] border-[#c9ccc6] bg-white px-[.8rem] text-base sm:text-base';
const maxAmount = 9_999_999_999_999.99;

/** Today, or a day already saved that has passed, so the form can still be saved unchanged. */
const followUpMin = (today: string, saved?: string | null) => saved && saved < today ? saved : today;

function afterMonths(today: string, months: number) {
  const [year, month, day] = today.split('-').map(Number);
  const lastDay = daysInMonth(year, month + months);
  return new Date(Date.UTC(year, month - 1 + months, Math.min(day, lastDay))).toISOString().slice(0, 10);
}

function AmountField({ label, value, onChange, required }: {
  label: string; value: string; onChange: (value: string) => void; required?: boolean;
}) {
  return <label className="block min-w-0">
    <span className="block">{label}{required && <span aria-hidden className="ml-1 text-destructive">*</span>}</span>
    <span className="relative mt-1.5 block font-normal">
      <span aria-hidden className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2">฿</span>
      <MoneyInput className={`${field} min-w-0 pl-7 text-right tabular-nums`} placeholder="0.00"
        value={value} onValueChange={onChange} min={required ? 0.01 : 0} max={maxAmount} required={required}
        onBlur={() => { if (value && Number(value) <= maxAmount) onChange(Number(value).toFixed(2)); }} />
    </span>
  </label>;
}

export function EnforcementDialog({ action, token, caseId, view, onClose, onSaved, fallbackFocus }: {
  action: EnforcementAction; token: string; caseId: string; view: EnforcementView;
  onClose: () => void; onSaved: (view: EnforcementView) => void; fallbackFocus: RefObject<HTMLElement | null>;
}) {
  const today = bangkokDateInputValue(new Date());
  const asset = action.kind === 'asset' ? action.asset : undefined;
  const [kind, setKind] = useState<EnforcementAssetKind>(asset?.kind ?? 'LAND');
  const [status, setStatus] = useState<EnforcementAssetStatus>(asset?.status ?? 'FOUND');
  const [amount, setAmount] = useState(asset?.estimatedValue?.toFixed(2) ?? '');
  const [nextSearchAt, setNextSearchAt] = useState(view.nextSearchAt ?? '');
  const [deleting, setDeleting] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const pending = useRef(false);
  const close = useRef<HTMLButtonElement>(null);
  const track = status !== 'SOLD' && status !== 'RELEASED';

  useEffect(() => {
    const opener = document.activeElement;
    return () => {
      if (opener instanceof HTMLElement && opener.isConnected && opener !== document.body) opener.focus();
      else fallbackFocus.current?.focus();
    };
  }, [fallbackFocus]);
  useEffect(() => { close.current?.focus(); }, [deleting]);

  const [title, saveLabel, hint] = deleting
    ? ['ลบทรัพย์ออกจากรายการ', 'ยืนยันลบทรัพย์', 'ลบทรัพย์และนัดติดตาม']
    : {
        dates: ['แก้วันที่และสำนักงาน', 'บันทึกข้อมูล', 'เว้นวันที่ว่างเพื่อลบวันเดิม'],
        search: ['สืบทรัพย์รอบถัดไป', 'บันทึกวัน', view.nextSearchAt && !nextSearchAt ? 'ลบนัดและการเตือนเดิม' : 'ลงนัดและเตือนตามวันที่เลือก'],
        asset: [asset ? 'แก้ไขทรัพย์' : 'เพิ่มทรัพย์ที่พบ', 'บันทึกทรัพย์', asset ? 'บันทึกข้อมูลที่แก้ไข' : 'เพิ่มทรัพย์ในคดีนี้'],
        recovery: ['บันทึกเงินที่ได้คืน', 'บันทึกเงินที่ได้คืน', 'เพิ่มยอดเงินที่ได้รับคืน'],
        void: ['ยกเลิกรายการเงินที่ได้คืน', 'ยืนยันยกเลิกรายการ', 'เก็บรายการและเหตุผลไว้'],
      }[action.kind];

  function save(form: FormData) {
    const text = (name: string) => String(form.get(name) ?? '').trim();
    switch (action.kind) {
      case 'dates':
        return api.updateEnforcement(token, caseId, {
          decreeAt: text('decreeAt') || null, writAt: text('writAt') || null, officeFiledAt: text('officeFiledAt') || null,
          officeName: text('officeName') || null, officeFileNo: text('officeFileNo') || null,
        });
      case 'search':
        return api.updateEnforcement(token, caseId, { nextSearchAt: nextSearchAt || null });
      case 'asset': {
        if (asset && deleting) return api.deleteEnforcementAsset(token, caseId, asset.id);
        const description = text('description');
        if (!description) throw new Error('ระบุรายละเอียดทรัพย์');
        const data = {
          kind, description, status, estimatedValue: amount ? Number(amount) : null,
          nextAt: track ? text('nextAt') || null : null, note: text('note') || null,
        };
        return asset ? api.updateEnforcementAsset(token, caseId, asset.id, data) : api.createEnforcementAsset(token, caseId, data);
      }
      case 'recovery':
        return api.createEnforcementRecovery(token, caseId, {
          amount: Number(amount), receivedAt: text('receivedAt'), assetId: text('assetId') || null, note: text('note') || null,
        });
      case 'void':
        if (!text('reason')) throw new Error('ระบุเหตุผลที่ยกเลิก');
        return api.voidEnforcementRecovery(token, caseId, action.recovery.id, text('reason'));
    }
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending.current) return;
    const form = new FormData(event.currentTarget);
    event.currentTarget.focus({ preventScroll: true });
    pending.current = true;
    setSaving(true);
    setError('');
    try {
      onSaved(await save(form));
    } catch (err) {
      pending.current = false;
      setSaving(false);
      setError(err instanceof ApiError ? err.serverMessage || err.message : err instanceof Error ? err.message : 'บันทึกไม่สำเร็จ ลองอีกครั้ง');
    }
  }

  const dismiss = () => { if (!pending.current) onClose(); };
  const toggleDelete = () => { setError(''); setDeleting(!deleting); };
  return <Modal open ariaLabel={title} onClose={dismiss}
    className="samnuan-paper max-h-[calc(100dvh-2rem)] max-w-xl rounded-2xl border-0 bg-card p-0 leading-normal text-foreground shadow-2xl">
    <form tabIndex={-1} onSubmit={submit} aria-busy={saving} onKeyDown={event => {
      if (event.key !== 'Tab') return;
      const items = event.currentTarget.querySelectorAll<HTMLElement>('button:enabled, input:enabled, select:enabled:not([tabindex="-1"]), textarea:enabled');
      const first = items[0], last = items[items.length - 1];
      if (!first || event.target === event.currentTarget || event.target === (event.shiftKey ? first : last)) {
        event.preventDefault();
        (event.shiftKey ? last : first)?.focus();
      }
    }}>
      <header className="flex items-center justify-between gap-2 border-b border-[#e2e0d8] px-4 py-4 sm:px-6">
        <h2 className="text-xl font-bold">{title}</h2>
        <Button ref={close} type="button" variant="ghost" size="icon" aria-label="ปิดโดยไม่บันทึก" title="ปิดโดยไม่บันทึก"
          aria-describedby="save-hint" onClick={dismiss} disabled={saving}><X aria-hidden className="h-4 w-4" /></Button>
      </header>
      <fieldset disabled={saving || deleting} hidden={deleting}
        className="min-w-0 space-y-5 px-4 py-5 sm:px-6 [&_label]:whitespace-nowrap [&_label]:text-base [&_label]:font-semibold [&_li]:min-h-11 [&_li]:[overflow-wrap:anywhere] [&_p]:text-[13px]">
        {action.kind === 'dates' && <>
          <DateField label="วันออกคำบังคับ" name="decreeAt" className={field} max={today} defaultValue={view.decreeAt ?? ''} />
          <DateField label="วันออกหมายบังคับคดี" name="writAt" className={field} max={today} defaultValue={view.writAt ?? ''} />
          <DateField label="วันตั้งเรื่องบังคับคดี" name="officeFiledAt" className={field} max={today} defaultValue={view.officeFiledAt ?? ''} />
          <TextField label="ชื่อสำนักงานบังคับคดี" name="officeName" className={field} maxLength={300} defaultValue={view.officeName ?? ''} />
          <TextField label="เลขที่เรื่อง" name="officeFileNo" className={field} maxLength={100} defaultValue={view.officeFileNo ?? ''} />
        </>}
        {action.kind === 'search' && <>
          <div>
            <div className="grid grid-cols-3 gap-2">
              {[3, 6, 12].map(months => {
                const day = afterMonths(today, months);
                return <Button key={months} type="button" variant={nextSearchAt === day ? 'default' : 'outline'}
                  aria-pressed={nextSearchAt === day} aria-describedby="months-hint" onClick={() => setNextSearchAt(day)}>{months} เดือน</Button>;
              })}
            </div>
            <p id="months-hint" className={v2.hint}>นับจากวันนี้ หรือเลือกวันเองด้านล่าง</p>
          </div>
          <DateField label="วันสืบทรัพย์" className={field} value={nextSearchAt} min={followUpMin(today, view.nextSearchAt)} onChange={event => setNextSearchAt(event.target.value)}
            required={!view.nextSearchAt} hint={view.nextSearchAt ? 'เว้นว่างเพื่อลบนัดและการเตือน' : undefined} />
        </>}
        {action.kind === 'asset' && <>
          <SelectField label="ชนิดทรัพย์" className={field} value={kind} onChange={event => setKind(event.target.value as EnforcementAssetKind)}>
            {ENFORCEMENT_ASSET_KINDS.map(key => <option key={key} value={key}>{ENFORCEMENT_ASSET_KIND_LABELS[key]}</option>)}
          </SelectField>
          <TextField label="รายละเอียด" className={field} name="description" required maxLength={1000} defaultValue={asset?.description} />
          <div className="grid grid-cols-2 items-end gap-4">
            <AmountField label="มูลค่าประเมิน" value={amount} onChange={setAmount} />
            <SelectField label="สถานะ" className={`${field} max-sm:px-1 max-sm:text-sm`} containerClassName="min-w-0"
              value={status} onChange={event => setStatus(event.target.value as EnforcementAssetStatus)}>
              {ENFORCEMENT_ASSET_STATUSES.map(key => <option key={key} value={key}>{ENFORCEMENT_ASSET_STATUS_LABELS[key]}</option>)}
            </SelectField>
          </div>
          <DateField label="ติดตามอีกครั้งวันที่" name="nextAt" className={field} min={followUpMin(today, asset?.nextAt)} defaultValue={asset?.nextAt ?? ''} disabled={!track}
            hint={track ? 'ขึ้นในปฏิทินและเตือนให้' : 'ขายหรือถอนแล้ว ระบบจะลบนัดติดตาม'} />
        </>}
        {action.kind === 'recovery' && <>
          <AmountField label="จำนวนเงินที่ได้คืน" value={amount} onChange={setAmount} required />
          <DateField label="วันที่ได้รับเงิน" name="receivedAt" className={field} defaultValue={today} max={today} required />
          <SelectField label="ทรัพย์ที่เกี่ยวข้อง (ไม่บังคับ)" name="assetId" className={field} defaultValue="">
            <option value="">ไม่ระบุทรัพย์</option>
            {view.assets.map(item => <option key={item.id} value={item.id}>{ENFORCEMENT_ASSET_KIND_LABELS[item.kind]} · {item.description}</option>)}
          </SelectField>
        </>}
        {(action.kind === 'recovery' || action.kind === 'asset') &&
          <TextareaField label="หมายเหตุ (ไม่บังคับ)" name="note" maxLength={1000} defaultValue={asset?.note ?? ''}
            className="min-h-[68px] resize-y border-[#c9ccc6] bg-white leading-normal sm:text-base" rows={2} />}
        {action.kind === 'void' && <>
          <div className="flex flex-wrap justify-between gap-2">
            <span>{thaiDateLabel(action.recovery.receivedAt)}</span>
            <b className="ml-auto text-right tabular-nums">{money(action.recovery.amount)}</b>
          </div>
          {action.recovery.note && <p className="[overflow-wrap:anywhere]">{action.recovery.note}</p>}
          <TextareaField label="เหตุผลที่ยกเลิก" name="reason" maxLength={500} required rows={3} />
        </>}
        {asset && <ActionWithHint variant="ghost" className="text-destructive" hint="ตรวจสอบก่อนยืนยันลบ" onClick={toggleDelete}>
          <Trash2 aria-hidden className="h-4 w-4" />ลบทรัพย์
        </ActionWithHint>}
      </fieldset>
      {deleting && asset && <div className="space-y-3 px-4 py-5 sm:px-6">
        <p className="font-semibold [overflow-wrap:anywhere]">{ENFORCEMENT_ASSET_KIND_LABELS[asset.kind]} · {asset.description}</p>
        <p>ระบบจะลบนัดและการเตือนของทรัพย์นี้ รายการเงินที่ได้คืนจะยังอยู่ครบ</p>
      </div>}
      <footer className="border-t border-[#e2e0d8] px-4 py-4 sm:px-6">
        {error && <p role="alert" className="mb-3 text-sm text-destructive [overflow-wrap:anywhere]">{error}</p>}
        <div className="flex flex-wrap justify-end gap-2">
          <Button type="button" variant="ghost" className="text-[.95rem] text-muted-foreground max-sm:px-2.5"
            disabled={saving} aria-describedby="save-hint" onClick={deleting ? toggleDelete : dismiss}>
            {deleting ? 'กลับไปแก้ไข' : action.kind === 'void' ? 'ปิด' : 'ยกเลิก'}
          </Button>
          <Button type="submit" variant={deleting || action.kind === 'void' ? 'destructive' : 'default'}
            className="text-[.95rem] max-sm:px-2.5" disabled={saving || (action.kind === 'search' && !view.nextSearchAt && !nextSearchAt)} aria-describedby="save-hint">
            {saving ? 'กำลังบันทึก…' : saveLabel}
          </Button>
        </div>
        <p id="save-hint" className={`${v2.hint} text-right`}>{hint} · {deleting ? 'กลับไปแก้ไขเพื่อเก็บทรัพย์ไว้' : action.kind === 'void' ? 'ปิดเพื่อเก็บยอดเดิม' : 'ยกเลิกเพื่อปิดโดยไม่บันทึก'}</p>
      </footer>
    </form>
  </Modal>;
}
