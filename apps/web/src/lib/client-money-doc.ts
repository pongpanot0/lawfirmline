import type { ClientMoneyEntryView, ClientMoneyMethod, ClientMoneyView } from '@lawfirm/shared';
import { thaiDateLabel } from './thai-date.ts';

export const methodLabels: Record<ClientMoneyMethod, string> = {
  TRANSFER: 'โอนเข้าบัญชี', CASH: 'เงินสด', CHEQUE: 'เช็ค', OTHER: 'อื่น ๆ',
};

const currency = new Intl.NumberFormat('th-TH', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
export const clientMoneyAmount = (amount: number) => `฿${currency.format(amount)}`;

export function entryLabel(entry: ClientMoneyEntryView) {
  if (entry.kind === 'INVOICE') return `หักจากเงินรับฝาก · ${entry.label}`;
  return entry.method ? `${entry.label} · ${methodLabels[entry.method]}` : entry.label;
}

export function entryMovement(entry: ClientMoneyEntryView) {
  return (entry.kind === 'DEPOSIT' ? '+' : '−') + clientMoneyAmount(entry.amount);
}

function escapeHtml(value: string) {
  return value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

export function buildClientMoneyDocHtml({
  firmName, ownRef, title, view,
}: {
  firmName: string;
  ownRef: string;
  title: string;
  view: Pick<ClientMoneyView, 'entries' | 'balance' | 'deposited' | 'used'>;
}) {
  const entries = [...view.entries].reverse();
  const period = entries.length
    ? `${thaiDateLabel(entries[0].occurredAt)} – ${thaiDateLabel(entries[entries.length - 1].occurredAt)}`
    : 'ยังไม่มีรายการ';
  const money = (amount: number) => escapeHtml(clientMoneyAmount(amount));
  const rows = entries.map(entry => {
    const mark = (text: string) => entry.voidedAt ? `<s>${escapeHtml(text)}</s>` : escapeHtml(text);
    return `<tr>
      <td>${escapeHtml(thaiDateLabel(entry.occurredAt))}</td>
      <td>${mark(entryLabel(entry))}${entry.note ? `<br>${escapeHtml(entry.note)}` : ''}
        ${entry.voidedAt ? `<br>ยกเลิก · ${escapeHtml(entry.voidReason ?? '')}` : ''}</td>
      <td>${escapeHtml(entry.createdByName)}</td>
      <td class="num">${mark(entryMovement(entry))}</td>
      <td class="num">${money(entry.balanceAfter)}</td>
    </tr>`;
  }).join('');
  return `<!doctype html><html lang="th"><head><meta charset="utf-8">
    <title>ใบสรุปเงินรับฝากจากลูกความ ${escapeHtml(ownRef)}</title>
    <style>
      @page{size:A4;margin:16mm}
      body{font:14px Sarabun,'Noto Sans Thai',sans-serif;color:#142e43;overflow-wrap:anywhere}
      h1{font-size:22px}table{border-collapse:collapse;width:100%}
      tr{break-inside:avoid}td,th{padding:8px;border:1px solid #e2ded5;text-align:left;vertical-align:top}
      th{background:#f2f0ea}.num{text-align:right;font-variant-numeric:tabular-nums;white-space:nowrap}
      s{color:#52616b}
    </style></head><body>
    <strong>${escapeHtml(firmName)}</strong><h1>ใบสรุปเงินรับฝากจากลูกความ</h1>
    <p>คดี ${escapeHtml(ownRef)} — ${escapeHtml(title)}</p><p>ช่วงวันที่ ${escapeHtml(period)}</p>
    <table><thead><tr><th>วันที่</th><th>รายการ</th><th>ผู้บันทึก</th>
    <th class="num">เงินเข้า / ออก</th><th class="num">คงเหลือ</th></tr></thead><tbody>${rows}</tbody></table>
    <p class="num">รับฝากแล้ว ${money(view.deposited)} · ใช้ไป ${money(view.used)}</p>
    <p class="num"><strong>คงเหลือ ${money(view.balance)}</strong></p>
  </body></html>`;
}
