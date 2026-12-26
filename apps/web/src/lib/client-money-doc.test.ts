import assert from 'node:assert/strict';
import test from 'node:test';
import type { ClientMoneyEntryView } from '@lawfirm/shared';
import { buildClientMoneyDocHtml } from './client-money-doc.ts';

const deposit: ClientMoneyEntryView = {
  id: '1', kind: 'DEPOSIT', label: 'รับเงินฝาก', method: 'TRANSFER', amount: 2000,
  occurredAt: '2026-10-05', createdByName: 'สมใจ', balanceAfter: 2000, note: null,
  canVoid: true, voidedAt: null, voidReason: null,
};
const expense: ClientMoneyEntryView = {
  ...deposit, id: '2', occurredAt: '2026-11-03', kind: 'EXPENSE', label: 'ค่าคัดเอกสาร',
  method: null, amount: 450.75, balanceAfter: 1549.25,
};
const header = { firmName: 'สำนักงานตัวอย่าง', ownRef: 'REF-1', title: 'ผิดสัญญา' };

test('prints the full period in Buddhist years, chronological movements and closing balance', () => {
  const html = buildClientMoneyDocHtml({
    ...header, view: { entries: [expense, deposit], deposited: 2000, used: 450.75, balance: 1549.25 },
  });
  assert.match(html, /สำนักงานตัวอย่าง/);
  assert.match(html, /REF-1 — ผิดสัญญา/);
  assert.match(html, /5 ต.ค. 2569 – 3 พ.ย. 2569/);
  assert.match(html, /\+฿2,000\.00[\s\S]+−฿450\.75/);
  assert.match(html, /คงเหลือ ฿1,549\.25/);
});

test('keeps a voided row and its reason without reducing the balance', () => {
  const voided = { ...expense, voidedAt: '2026-11-04', voidReason: 'บันทึกซ้ำ', balanceAfter: 2000, canVoid: false };
  const html = buildClientMoneyDocHtml({
    ...header, view: { entries: [voided, deposit], deposited: 2000, used: 0, balance: 2000 },
  });
  assert.ok(html.includes('<s>ค่าคัดเอกสาร</s>'));
  assert.ok(html.includes('<s>−฿450.75</s>'));
  assert.match(html, /ยกเลิก · บันทึกซ้ำ/);
  assert.match(html, /คงเหลือ ฿2,000\.00/);
});

test('escapes the firm, case and all user-supplied ledger text', () => {
  const value = `<script>alert("x" & 'y')</script>`;
  const entry = { ...expense, label: value, note: value, createdByName: value, voidReason: value, voidedAt: '2026-11-04' };
  const html = buildClientMoneyDocHtml({
    firmName: value, title: value, ownRef: value,
    view: { entries: [entry], deposited: 0, used: 0, balance: 0 },
  });
  assert.doesNotMatch(html, /<script>/i);
  assert.equal(html.split('&lt;script&gt;alert(&quot;x&quot; &amp; &#39;y&#39;)&lt;/script&gt;').length - 1, 8);
});
