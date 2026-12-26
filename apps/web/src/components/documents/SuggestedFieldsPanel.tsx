'use client';

import { useState, type ReactNode } from 'react';
import { Check, CheckCheck, TriangleAlert } from 'lucide-react';
import { PartyRole, PARTY_ROLE_LABELS } from '@lawfirm/shared';
import { caseReview, partyNames, type CurrentFields } from '@/lib/efiling-case';
import { InlineEmptyState } from '@/components/ui/misc';
import styles from '@/components/case-page/v2.module.css';
import { FieldSuggestion, SuggestibleField } from '@/lib/api';
import { Button } from '@/components/ui/button';
import { formatDate } from '@/lib/utils';

const FIELD_LABELS: Record<SuggestibleField, string> = {
  blackCaseNumber: 'หมายเลขคดีดำ',
  redCaseNumber: 'หมายเลขคดีแดง',
  filedAt: 'วันฟ้อง',
  plaintiffNames: 'โจทก์',
  defendantNames: 'จำเลย',
  title: 'ชื่อเรื่อง',
  opposingParty: 'คู่กรณี',
  courtName: 'ศาล',
  incidentDate: 'วันเกิดเหตุ',
  claimedAmount: 'ทุนทรัพย์ที่เรียกร้อง',
  estimatedDamage: 'ความเสียหายโดยประมาณ',
  assuredName: 'ผู้เอาประกันภัย',
  shipperName: 'ผู้ส่งสินค้า',
  consigneeName: 'ผู้รับสินค้า',
  contractingCarrierName: 'ผู้ขนส่งตามสัญญา',
  actualCarrierName: 'ผู้ขนส่งจริง',
  origin: 'ต้นทาง',
  destination: 'ปลายทาง',
  transportMode: 'วิธีขนส่ง',
  transportDocumentNumber: 'เลข B/L / AWB / ใบรับขน',
  arrivalDate: 'วันที่สินค้าถึง',
  lossDate: 'วันที่พบความเสียหาย',
  goodsDescription: 'รายละเอียดสินค้า',
  movementTerm: 'เงื่อนไขการขนส่ง',
  damageDescription: 'ลักษณะความเสียหาย',
  damagedWeight: 'น้ำหนักที่เสียหาย',
  currency: 'สกุลเงิน',
};

/** Money and dates read very differently as raw values than as fields. */
function display(field: SuggestibleField, value: string): string {
  if (!value) return '';
  if (field === 'filedAt' || field === 'incidentDate' || field === 'arrivalDate' || field === 'lossDate') return formatDate(value);
  if (field === 'claimedAmount' || field === 'estimatedDamage') {
    const amount = Number(value);
    return Number.isFinite(amount) ? `${amount.toLocaleString('th-TH')} บาท` : value;
  }
  return value;
}

export interface SuggestedFieldsPanelProps {
  suggestions: FieldSuggestion[];
  /** What each field holds right now, so a lawyer sees what would change. */
  current: Partial<Record<SuggestibleField, string>>;
  /**
   * Fields this form actually has. A value the form cannot hold is not shown:
   * offering it would only be a button that does nothing.
   */
  accepts: SuggestibleField[];
  onApply: (field: SuggestibleField, value: string) => void;
}

/**
 * What the documents said, next to what the form holds.
 *
 * Nothing here writes itself into the form. Every value carries the sentence it
 * came from, and applying one is a click — because a figure a lawyer did not
 * choose is a figure that ends up in a filing nobody checked. Where the
 * documents disagree, every reading is listed rather than resolved.
 */
export function SuggestedFieldsPanel({
  suggestions,
  current,
  accepts,
  onApply,
}: SuggestedFieldsPanelProps) {
  const [applied, setApplied] = useState<string[]>([]);
  const usable = suggestions.filter((suggestion) => accepts.includes(suggestion.field));
  if (usable.length === 0) return null;

  const key = (suggestion: FieldSuggestion) => `${suggestion.field}:${suggestion.value}`;

  const byField = usable.reduce<Partial<Record<SuggestibleField, FieldSuggestion[]>>>(
    (grouped, suggestion) => {
      (grouped[suggestion.field] ??= []).push(suggestion);
      return grouped;
    },
    {},
  );

  // Only fields the form has not filled, and only where the documents agree —
  // a contested value is a decision, not a bulk action.
  const uncontestedEmpty = Object.entries(byField).filter(
    ([field, items]) =>
      items!.length === 1 && !current[field as SuggestibleField]?.trim(),
  );

  const apply = (suggestion: FieldSuggestion) => {
    onApply(suggestion.field, suggestion.value);
    setApplied((previous) => [...new Set([...previous, key(suggestion)])]);
  };

  return (
    <section className="rounded-xl border border-border bg-card p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 className="text-sm font-semibold">ข้อมูลที่พบในเอกสาร</h3>
          <p className="mt-0.5 text-xs text-muted-foreground">
            ตรวจแล้วกดใช้ทีละช่อง — ระบบไม่กรอกให้เอง
          </p>
        </div>
        {uncontestedEmpty.length > 0 && (
          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={() => uncontestedEmpty.forEach(([, items]) => apply(items![0]))}
          >
            ใช้ค่าที่ยังว่าง ({uncontestedEmpty.length} ช่อง)
          </Button>
        )}
      </div>

      <ul className="mt-3 space-y-3">
        {Object.entries(byField).map(([field, items]) => {
          const typed = field as SuggestibleField;
          const now = current[typed]?.trim();
          return (
            <li key={field} className="rounded-lg border border-border p-3">
              <div className="flex flex-wrap items-baseline gap-x-2 gap-y-1">
                <span className="text-sm font-medium">{FIELD_LABELS[typed]}</span>
                <span className="text-xs text-muted-foreground">
                  {now ? `ตอนนี้: ${display(typed, now)}` : 'ตอนนี้: ยังไม่ได้กรอก'}
                </span>
                {items!.length > 1 && (
                  <span className="text-xs text-warning">
                    เอกสารไม่ตรงกัน {items!.length} ค่า — เลือกเอง
                  </span>
                )}
              </div>

              <ul className="mt-2 space-y-2">
                {items!.map((suggestion) => {
                  const isApplied = applied.includes(key(suggestion));
                  const isCurrent = now === suggestion.value;
                  return (
                    <li
                      key={key(suggestion)}
                      className="flex flex-wrap items-start justify-between gap-2 rounded-md bg-muted/40 p-2"
                    >
                      <div className="min-w-0 flex-1">
                        <p className="break-words text-sm">
                          {display(suggestion.field, suggestion.value)}
                        </p>
                        <p className="mt-1 break-words text-xs text-muted-foreground">
                          {suggestion.sourceFilename ? `${suggestion.sourceFilename}: ` : ''}
                          <q>{suggestion.sourceExcerpt}</q>
                        </p>
                      </div>
                      <Button
                        type="button"
                        size="sm"
                        variant={isCurrent || isApplied ? 'ghost' : 'outline'}
                        disabled={isCurrent}
                        onClick={() => apply(suggestion)}
                      >
                        {isCurrent ? 'ใช้ค่านี้อยู่' : isApplied ? 'ใช้อีกครั้ง' : 'ใช้ค่านี้'}
                      </Button>
                    </li>
                  );
                })}
              </ul>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

function caseValue(field: SuggestibleField, value: string) {
  if (field === 'claimedAmount' || field === 'estimatedDamage') {
    return '฿' + Number(value).toLocaleString('th-TH', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  }
  return display(field, value);
}

export function CaseSuggestedFieldsPanel({
  header, suggestions, current, role, onRoleChange, clientBlocked, inCourt, onApply,
}: {
  header: ReactNode;
  suggestions: FieldSuggestion[];
  current: CurrentFields;
  role: string;
  onRoleChange: (role: PartyRole) => void;
  clientBlocked: string;
  inCourt: boolean;
  onApply: (items: FieldSuggestion[], bulk?: boolean) => void;
}) {
  const [choices, setChoices] = useState<CurrentFields>({});
  const { rows, empty } = caseReview(suggestions, current, role, clientBlocked);
  const ourSide = role === PartyRole.PLAINTIFF ? PartyRole.PLAINTIFF
    : role === PartyRole.DEFENDANT ? PartyRole.DEFENDANT : null;
  const otherSide = ourSide === PartyRole.PLAINTIFF ? PartyRole.DEFENDANT : PartyRole.PLAINTIFF;
  if (!rows.length) return <>{header}<div className="mt-4"><InlineEmptyState title="ไม่พบข้อมูลสำหรับกรอกคดี" description="ดูสรุปเอกสารหรือกรอกเองด้านล่าง" /></div></>;

  return (
    <>
      <div className="grid min-w-0 items-center gap-4 md:grid-cols-[minmax(0,1fr)_auto]">
        {header}
        <div className="flex flex-wrap items-center gap-x-5 gap-y-2 md:col-span-2 md:row-start-2">
          <b id="efiling-side">เราว่าความให้</b>
          <div role="radiogroup" aria-labelledby="efiling-side" className="grid grid-cols-2 gap-2 max-md:w-full">
            {[PartyRole.PLAINTIFF, PartyRole.DEFENDANT].map(side => (
              <label key={side} className={`${styles.btn} ${styles.opt} ${ourSide === side ? styles.on : ''} min-h-[46px] cursor-pointer whitespace-nowrap focus-within:ring-2 focus-within:ring-ring`}>
                <input className="sr-only" type="radio" name="efiling-side" checked={ourSide === side} onChange={() => onRoleChange(side)} />
                {ourSide === side && <Check aria-hidden className="h-4 w-4" />}{PARTY_ROLE_LABELS[side]}
              </label>
            ))}
          </div>
          <p className={styles.hint}>{ourSide
            ? `ใช้ชื่อ${PARTY_ROLE_LABELS[ourSide]}เป็นลูกความ และชื่อ${PARTY_ROLE_LABELS[otherSide]}เป็นคู่กรณี`
            : 'เลือกฝ่ายก่อนใช้ชื่อลูกความและคู่กรณี'}</p>
        </div>
        <div className="md:col-start-2 md:row-start-1 md:text-right">
          <Button type="button" className={`${styles.btn} ${styles.primary} max-md:w-full`} disabled={!empty.length} onClick={() => onApply(empty, true)}>
            <CheckCheck aria-hidden className="h-4 w-4" /> ใช้ค่าที่ยังว่าง ({empty.length} ช่อง)
          </Button>
          <p className={styles.hint}>ไม่รวมค่าที่เอกสารไม่ตรงกัน{!ourSide && ' และชื่อคู่ความ'}</p>
        </div>
      </div>
      <p className={`${styles.hint} !mt-5 pb-3`}>ตรวจข้อความต้นฉบับแล้วกด “ใช้ค่านี้” เพื่อเติมทีละช่องในแบบฟอร์มด้านล่าง</p>
      {rows.map(({ field, readings, values, target, blocked, now }) => {
        const conflict = values.length > 1;
        const selected = conflict ? choices[field] : values[0];
        const item = readings.find(r => r.value === selected);
        const money = field === 'claimedAmount' || field === 'estimatedDamage';
        const label = field === 'title' ? 'ชื่อคดี' : field === 'claimedAmount' ? 'ทุนทรัพย์' : field === 'estimatedDamage' ? 'ความเสียหาย' : FIELD_LABELS[field];
        const applied = item && now && !blocked && (field !== 'blackCaseNumber' || inCourt) && (target ? partyNames(now).join('\n') === partyNames(item.value).join('\n')
          : money ? Number(now) === Number(item.value) : field === 'incidentDate' ? now === item.value.slice(0, 10) : now === item.value);
        const destination = target === 'client' ? 'ชื่อลูกความ' : target === 'opponent' ? 'ชื่อคู่กรณี'
          : field === 'redCaseNumber' ? 'เลขคดีแดง' : field === 'estimatedDamage' ? 'ยอดเสียหาย' : label;
        const hint = blocked || (!item ? (money ? 'เลือกยอดก่อน' : 'เลือกค่าก่อน')
          : field === 'blackCaseNumber' ? 'เลือก “อยู่ในศาลแล้ว”'
          : now ? 'แทนค่าเดิม' : `เติม${destination}`);
        const sources = (value: string) => readings.filter(r => r.value === value).map((r, index) => (
          <span key={index} className="block whitespace-pre-line text-sm text-muted-foreground">
            “{r.sourceExcerpt}”{r.sourceFilename && <> · {r.sourceFilename}</>}
          </span>
        ));
        return (
          <div key={field} className={`grid min-w-0 items-center gap-x-3 gap-y-1 border-t border-[#e2e0d8] py-4 last:pb-0 md:grid-cols-[9.7rem_minmax(0,1fr)_7.4rem] md:py-3.5 ${conflict ? 'gap-y-2' : 'grid-cols-[minmax(0,1fr)_auto]'}`}>
            <b className="whitespace-nowrap md:row-span-2 max-md:self-end max-md:text-sm max-md:text-muted-foreground">{label}</b>
            {conflict ? (
              <fieldset className="min-w-0 space-y-2 rounded-lg bg-[#fbf3df] px-4 py-3 md:row-span-2">
                <legend className="sr-only">{label}</legend>
                <p className="text-sm font-semibold text-[#735200]"><TriangleAlert aria-hidden className="inline h-4 w-4" /> เอกสารไม่ตรงกัน {values.length} ค่า เลือกเอง</p>
                {values.map(value => (
                  <label key={value} className="flex min-h-11 cursor-pointer items-center gap-3">
                    <input type="radio" className="h-5 w-5 shrink-0" name={`review-${field}`} checked={selected === value} onChange={() => setChoices(previous => ({ ...previous, [field]: value }))} />
                    <span className="min-w-0 flex-1"><b className={`block whitespace-pre-line ${money ? 'tabular-nums' : ''}`}>{caseValue(field, value)}</b>{sources(value)}</span>
                  </label>
                ))}
              </fieldset>
            ) : (
              <strong className={`min-w-0 whitespace-pre-line max-md:col-start-1 max-md:row-start-2 max-md:self-start ${money ? 'tabular-nums' : ''}`}>{caseValue(field, values[0])}</strong>
            )}
            <div className={`text-center ${conflict ? '' : 'max-md:col-start-2 max-md:row-span-2 max-md:row-start-1'} md:col-start-3 md:row-start-1 md:row-span-2`}>
              {applied ? <span className="inline-flex items-center gap-1 whitespace-nowrap rounded-full bg-[#e6f3ec] px-3 py-1 text-sm font-semibold text-[#227052]"><Check aria-hidden className="h-4 w-4" /> ใช้แล้ว</span> : <>
                <Button type="button" variant="outline" className={`${styles.btn} ${styles.outline} w-[100px] md:w-full`}
                  disabled={!!blocked || !item} aria-label={`ใช้ค่านี้ สำหรับ${label}`} aria-describedby={`hint-${field}`} onClick={() => item && onApply([item])}>ใช้ค่านี้</Button>
                <p id={`hint-${field}`} className={`${styles.hint} whitespace-nowrap max-md:!text-xs`}>{hint}</p>
              </>}
            </div>
            {!conflict && <div className="min-w-0 max-md:col-span-2 md:col-start-2">{sources(values[0])}</div>}
            {now && !applied && <p className={`whitespace-pre-line text-sm text-muted-foreground max-md:col-span-full md:col-start-2 ${money ? 'tabular-nums' : ''}`}>ค่าเดิม · {caseValue(field, now)}</p>}
          </div>
        );
      })}
    </>
  );
}
