'use client';

import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Info, TriangleAlert, X } from 'lucide-react';
import {
  CLIENT_MONEY_KIND_LABELS, CLIENT_MONEY_METHODS,
  type ClientMoneyEntryView, type ClientMoneyKind, type ClientMoneyMethod, type ClientMoneyView,
} from '@lawfirm/shared';
import { api, ApiError, type CreateClientMoneyEntryInput } from '@/lib/api';
import { bangkokDateInputValue } from '@/lib/bangkok';
import { clientMoneyAmount as money, entryLabel, methodLabels } from '@/lib/client-money-doc';
import { thaiDateLabel } from '@/lib/thai-date';
import { Button } from '@/components/ui/button';
import { DateField, SelectField, TextareaField } from '@/components/ui/form-fields';
import { Modal } from '@/components/ui/misc';
import { MoneyInput } from '@/components/ui/MoneyInput';
import v2 from '@/components/case-page/v2.module.css';

export type ClientMoneyAction = { kind: ClientMoneyKind } | { kind: 'VOID'; entry: ClientMoneyEntryView };

const confirmLabels = {
  DEPOSIT: 'บันทึกรับเงินฝาก', EXPENSE: 'บันทึกการจ่าย', INVOICE: 'หักเงินและออกใบเสร็จ',
  REFUND: 'บันทึกการคืนเงิน', VOID: 'ยืนยันยกเลิกรายการ',
};
const afterLabels = {
  DEPOSIT: 'ยอดหลังรับฝาก', EXPENSE: 'ยอดหลังจ่าย', REFUND: 'ยอดหลังคืนเงิน', VOID: 'ยอดหลังยกเลิก',
};

const limit = 9_999_999_999.99;
const satang = (amount: number) => Math.round(amount * 100);
const fieldStyle = '[&_label]:whitespace-nowrap [&_label]:text-base [&_label]:font-semibold [&_p]:text-[13px] [&_li]:min-h-11';

export function ClientMoneyDialog({ action, createRequestId, token, caseId, view, onClose, onSaved }: {
  action: ClientMoneyAction;
  createRequestId: string;
  token: string;
  caseId: string;
  view: ClientMoneyView;
  onClose: () => void;
  onSaved: (view: ClientMoneyView) => void;
}) {
  const { balance, payableExpenses, payableInvoices } = view;
  const { kind } = action;
  const title = kind === 'VOID' ? 'ยกเลิกรายการ' :
    kind === 'EXPENSE' ? 'จ่ายค่าใช้จ่ายจากเงินฝาก' : CLIENT_MONEY_KIND_LABELS[kind];
  const today = bangkokDateInputValue(new Date());
  const [date, setDate] = useState(today);
  const [method, setMethod] = useState<ClientMoneyMethod>('TRANSFER');
  const [note, setNote] = useState('');
  const [expenseId, setExpenseId] = useState(() => payableExpenses.find(e => e.amount > 0 && e.amount <= balance)?.id);
  const [invoiceId, setInvoiceId] = useState(payableInvoices[0]?.id);
  const expense = payableExpenses.find(e => e.id === expenseId);
  const invoice = payableInvoices.find(i => i.id === invoiceId);
  const invoiceAmount = (id: string) => Math.min(balance, payableInvoices.find(i => i.id === id)?.outstanding ?? 0, limit).toFixed(2);
  const [amount, setAmount] = useState(() => kind === 'INVOICE' && invoice ? invoiceAmount(invoice.id) : '');
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const pending = useRef(false);
  const close = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    const opener = document.activeElement as HTMLElement | null;
    close.current?.focus();
    return () => { opener?.focus(); };
  }, []);

  const value = kind === 'VOID' ? action.entry.amount : kind === 'EXPENSE' ? expense?.amount ?? 0 : Number(amount);
  const adds = kind === 'DEPOSIT' || (kind === 'VOID' && action.entry.kind !== 'DEPOSIT');
  const after = (satang(balance) + (adds ? 1 : -1) * satang(value)) / 100;
  const amountError = after < 0 ? 'เกินยอดคงเหลือ รับเงินฝากเพิ่มก่อน'
    : kind === 'INVOICE' && invoice && value > invoice.outstanding ? 'เกินยอดค้างชำระในใบแจ้งหนี้'
    : kind !== 'VOID' && kind !== 'EXPENSE' && value > limit ? `ระบุยอดไม่เกิน ${money(limit)}`
    : amount && value <= 0 ? 'ระบุจำนวนเงินมากกว่า 0 บาท' : '';
  const dateError = date > today ? 'เลือกวันที่ไม่เกินวันนี้' : '';
  const invalid = !view.canManage || !date || !!dateError || !!amountError || value <= 0 ||
    (kind === 'INVOICE' && !invoice) || (kind === 'EXPENSE' && !expense) ||
    (kind === 'VOID' && (!note.trim() || !action.entry.canVoid || action.entry.kind === 'INVOICE'));
  const hint = {
    DEPOSIT: 'เพิ่มยอดเงินรับฝากของคดีนี้', EXPENSE: 'หักเงินฝากเต็มยอดที่เลือก',
    INVOICE: invalid ? 'ตรวจยอดก่อนชำระ' : `ยืนยันชำระ ${money(value)}`,
    REFUND: 'หักยอดที่คืนให้ลูกความ', VOID: 'เก็บรายการและเหตุผลไว้ในประวัติ',
  }[kind];

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending.current || invalid) return;
    event.currentTarget.focus({ preventScroll: true });
    pending.current = true;
    setSaving(true);
    setError('');
    try {
      if (kind === 'VOID') {
        onSaved(await api.voidClientMoneyEntry(token, caseId, action.entry.id, note.trim()));
        return;
      }
      const base = { occurredAt: date, createRequestId };
      const input: CreateClientMoneyEntryInput = kind === 'EXPENSE'
        ? { ...base, kind, expenseId: expense!.id }
        : kind === 'INVOICE'
          ? { ...base, kind, invoiceId: invoice!.id, amount: value }
          : { ...base, kind, amount: value, method, note: note.trim() || undefined };
      onSaved(await api.createClientMoneyEntry(token, caseId, input));
    } catch (err) {
      pending.current = false;
      setSaving(false);
      setError(err instanceof ApiError ? err.serverMessage || err.message : 'บันทึกไม่สำเร็จ ตรวจสอบการเชื่อมต่อแล้วลองอีกครั้ง');
    }
  }

  const dismiss = () => { if (!pending.current) onClose(); };
  const usesMethod = kind === 'DEPOSIT' || kind === 'REFUND';
  return (
    <Modal open ariaLabel={title} onClose={dismiss} className="samnuan-paper max-h-[calc(100dvh-2rem)] max-w-xl rounded-2xl border-0 bg-card p-0 leading-normal text-foreground shadow-2xl">
      <form tabIndex={-1} onSubmit={submit} aria-busy={saving} onKeyDown={event => {
        if (event.key !== 'Tab') return;
        const controls = event.currentTarget.querySelectorAll<HTMLElement>('button:enabled, input:enabled, select:enabled:not([tabindex="-1"]), textarea:enabled');
        const first = controls[0], last = controls[controls.length - 1];
        if (!first || event.target === event.currentTarget || (event.shiftKey ? event.target === first : event.target === last)) {
          event.preventDefault();
          (event.shiftKey ? last : first)?.focus();
        }
      }}>
        <header className="flex items-center justify-between gap-2 border-b px-4 py-4 sm:px-6">
          <h2 className="text-[19px] font-bold sm:text-xl">{title}</h2>
          <Button ref={close} type="button" variant="ghost" size="icon" disabled={saving} aria-label="ปิดโดยไม่บันทึก" onClick={dismiss}>
            <X aria-hidden className="h-4 w-4" />
          </Button>
        </header>
        <fieldset disabled={saving} className="min-w-0 space-y-5 px-4 py-5 sm:px-6">
          {kind === 'EXPENSE' && (
            <fieldset className="min-w-0">
              <legend className="font-semibold">เลือกค่าใช้จ่าย</legend>
              <p className={v2.hint}>เฉพาะรายการที่อนุมัติแล้วและยังไม่ออกใบแจ้งหนี้</p>
              <div className="mt-3 space-y-2">
                {!payableExpenses.length && <p role="status">ยังไม่มีค่าใช้จ่ายที่จ่ายจากเงินฝากได้</p>}
                {payableExpenses.map(e => {
                  const unavailable = e.amount > balance || e.amount <= 0;
                  return (
                    <label key={e.id} className={`flex items-center gap-2 rounded-lg border p-3 text-[15px] sm:gap-3 sm:px-3.5 sm:text-base ${unavailable
                      ? 'bg-[#f4f3ef] text-muted-foreground max-sm:items-start'
                      : expenseId === e.id ? 'border-primary bg-[#e9eef3] ring-1 ring-inset ring-primary' : 'border-input bg-white'}`}>
                      <input type="radio" name="expense" checked={expenseId === e.id} onChange={() => setExpenseId(e.id)}
                        disabled={unavailable} className="h-[19px] w-[19px] shrink-0 accent-primary" />
                      <span className="min-w-0 [overflow-wrap:anywhere]">
                        <b>{e.description}</b>
                        <span className={`mt-0.5 block text-[13px] ${unavailable ? 'text-destructive' : 'text-muted-foreground'}`}>
                          {e.amount > balance ? 'เกินยอดคงเหลือ รับเงินฝากเพิ่มก่อน' : e.amount <= 0 ? 'ไม่มียอดให้จ่าย' : thaiDateLabel(e.date)}
                        </span>
                      </span>
                      <strong className="ml-auto whitespace-nowrap text-right tabular-nums">{money(e.amount)}</strong>
                    </label>
                  );
                })}
              </div>
            </fieldset>
          )}
          {kind === 'INVOICE' && (
            <SelectField label="ใบแจ้งหนี้" containerClassName={fieldStyle} className="h-[46px] bg-white text-base tabular-nums"
              value={invoiceId ?? ''} disabled={!payableInvoices.length || saving}
              hint="เลือกได้เฉพาะใบที่ส่งแล้วและยังค้างชำระ"
              onChange={event => { setInvoiceId(event.target.value); setAmount(invoiceAmount(event.target.value)); }}>
              {!payableInvoices.length && <option value="">ยังไม่มีใบแจ้งหนี้ที่ค้างชำระ</option>}
              {payableInvoices.map(i => <option key={i.id} value={i.id}>{i.invoiceNumber} · ค้าง {money(i.outstanding)}</option>)}
            </SelectField>
          )}
          {usesMethod && <DateField label="วันที่" required value={date} max={today} error={dateError} containerClassName={fieldStyle}
            onChange={event => setDate(event.target.value)} />}
          {(usesMethod || (kind === 'INVOICE' && invoice)) && (
            <div>
              <label htmlFor="client-money-amount" className="block whitespace-nowrap font-semibold">
                {usesMethod ? 'จำนวนเงิน' : 'ยอดที่หักจากเงินฝาก'}
              </label>
              <div className="relative mt-1">
                <span aria-hidden className="pointer-events-none absolute left-3 top-3">฿</span>
                <MoneyInput id="client-money-amount" required value={amount} onValueChange={setAmount}
                  onBlur={() => { if (amount && value <= limit) setAmount(value.toFixed(2)); }}
                  aria-invalid={!!amountError} aria-describedby={amountError ? 'amount-error' : kind === 'INVOICE' ? 'amount-hint' : undefined}
                  className="h-[46px] bg-white pl-8 text-right tabular-nums aria-[invalid=true]:border-destructive sm:text-base" />
              </div>
              {kind === 'INVOICE' && <p id="amount-hint" className={v2.hint}>หักได้ไม่เกินเงินฝากคงเหลือ {money(balance)} และยอดค้างชำระ</p>}
              {amountError && <p id="amount-error" role="alert" className={v2.error}>{amountError}</p>}
            </div>
          )}
          {usesMethod && <>
            <SelectField label={kind === 'DEPOSIT' ? 'วิธีรับเงิน' : 'วิธีคืนเงิน'} value={method} containerClassName={fieldStyle}
              onChange={event => setMethod(event.target.value as ClientMoneyMethod)}
              hint={method === 'CHEQUE' ? 'บันทึกเมื่อเช็คผ่านแล้วเท่านั้น' : undefined}>
              {CLIENT_MONEY_METHODS.map(m => <option key={m} value={m}>{methodLabels[m]}</option>)}
            </SelectField>
            <TextareaField label="หมายเหตุ" containerClassName={fieldStyle} value={note} maxLength={500} onChange={event => setNote(event.target.value)} />
          </>}
          {kind === 'VOID' && <>
            <p className="[overflow-wrap:anywhere]">{entryLabel(action.entry)} · {thaiDateLabel(action.entry.occurredAt)} · {money(value)}</p>
            <TextareaField label="เหตุผลที่ยกเลิก" required maxLength={500} value={note} containerClassName={fieldStyle}
              onChange={event => setNote(event.target.value)} />
            {amountError && <p role="alert" className={v2.error}>ยกเลิกไม่ได้ เพราะยอดเงินรับฝากจะติดลบ</p>}
          </>}
          <div aria-live="polite" className="space-y-2 rounded-lg bg-[#f3f7fb] p-4 text-[15px] tabular-nums sm:text-base [&>p]:flex [&>p]:flex-wrap [&>p]:items-baseline [&>p]:justify-between [&>p]:gap-x-2 [&_b]:ml-auto [&_b]:text-right">
            {kind === 'INVOICE' && invoice ? <>
              <p>เงินฝากหลังหัก <b>{amountError ? '—' : money(after)}</b></p>
              <p>ยอดค้างในใบแจ้งหนี้หลังหัก <b>{amountError ? '—' : money((satang(invoice.outstanding) - satang(value)) / 100)}</b></p>
            </> : <>
              <p>เงินฝากคงเหลือ <span className="ml-auto">{money(balance)}</span></p>
              {kind !== 'INVOICE' && <p className="font-bold">{afterLabels[kind]} <b className="text-xl">{amountError ? '—' : money(after)}</b></p>}
            </>}
          </div>
          {kind === 'EXPENSE' && <p className="flex items-start gap-2 text-sm"><Info aria-hidden className="mt-0.5 h-4 w-4 shrink-0" />รายการนี้จะไม่ไปรอเรียกเก็บในใบแจ้งหนี้อีก</p>}
          {kind === 'INVOICE' && <p className="flex items-start gap-2 rounded-lg bg-[#fbf3e0] p-3 text-sm font-semibold text-[#6b4f0b]">
            <TriangleAlert aria-hidden className="mt-0.5 h-4 w-4 shrink-0" />
            <span>ออกใบเสร็จให้ทันที <span className="inline-block">และยกเลิกรายการนี้ภายหลังไม่ได้ในรุ่นนี้</span></span>
          </p>}
        </fieldset>
        <footer className="border-t px-4 py-4 sm:px-6">
          {error && <p role="alert" className="mb-3 text-sm text-destructive [overflow-wrap:anywhere]">{error}</p>}
          <div className="flex flex-wrap justify-end gap-2">
            <Button type="button" variant="ghost" disabled={saving} onClick={dismiss} className="px-2.5 text-[15px] text-muted-foreground sm:px-4">
              {kind === 'VOID' ? 'ปิด' : 'ยกเลิก'}
            </Button>
            <Button type="submit" variant={kind === 'VOID' ? 'destructive' : 'default'} disabled={saving || invalid}
              className="px-2.5 text-[15px] sm:px-4" aria-describedby="client-money-confirm">
              {saving ? 'กำลังบันทึก…' : confirmLabels[kind]}
            </Button>
          </div>
          <p id="client-money-confirm" className={`${v2.hint} text-right`}>{hint} · {kind === 'VOID' ? 'ปิดโดยไม่บันทึก' : 'ยกเลิกเพื่อปิดโดยไม่บันทึก'}</p>
        </footer>
      </form>
    </Modal>
  );
}
