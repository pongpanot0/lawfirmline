'use client';

import { useEffect, useState } from 'react';
import { Megaphone, Monitor, Pencil, Plus, Smartphone } from 'lucide-react';
import { FIRM_ROLE_LABELS, type AdminAnnouncement, type AnnouncementStatus } from '@lawfirm/shared';
import { PageHeader } from '@/components/samnuan/PageHeader';
import { Badge, type BadgeProps } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { LoadFailed } from '@/components/ui/LoadFailed';
import { Skeleton } from '@/components/ui/misc';
import { announcementImageUrl, api } from '@/lib/api';
import { thaiDateLabel } from '@/lib/thai-date';
import { AnnouncementEditor } from './AnnouncementEditor';

const status: Record<AnnouncementStatus, { label: string; variant: BadgeProps['variant'] }> = {
  DRAFT: { label: 'ร่าง', variant: 'drafting' },
  SCHEDULED: { label: 'ตั้งเวลาไว้', variant: 'warning' },
  LIVE: { label: 'กำลังแสดง', variant: 'success' },
  ENDED: { label: 'จบแล้ว', variant: 'muted' },
};

export function AnnouncementsPanel({ token }: { token: string }) {
  const [editor, setEditor] = useState<AdminAnnouncement | 'new' | null>(null);
  if (editor) {
    return <AnnouncementEditor token={token} initial={editor === 'new' ? null : editor} onExit={() => setEditor(null)} />;
  }
  return <AnnouncementList token={token} onEdit={setEditor} />;
}

function AnnouncementList({ token, onEdit }: { token: string; onEdit: (row: AdminAnnouncement | 'new') => void }) {
  const [rows, setRows] = useState<AdminAnnouncement[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let active = true;
    setFailed(false);
    api.getPlatformAnnouncements(token)
      .then((data) => { if (active) setRows(data); })
      .catch(() => { if (active) setFailed(true); });
    return () => { active = false; };
  }, [token, attempt]);

  return (
    <section className="text-[15px] leading-[1.6]">
      <div className="[&>div]:mb-[18px] [&>div]:border-0 [&>div]:pb-0 [&_p]:text-[15px] [&_p]:leading-6 max-sm:[&_h1]:text-[25px] min-[961px]:[&>div]:mb-6 min-[961px]:[&>div]:flex-row min-[961px]:[&>div]:items-center min-[961px]:[&>div]:justify-between">
        <PageHeader title="ประกาศฟีเจอร์ใหม่" description="เขียนครั้งเดียว ขึ้นได้ทั้งเว็บและมือถือ" actions={
          <div className="grid justify-items-start gap-1.5 min-[961px]:justify-items-end">
            <Button type="button" onClick={() => onEdit('new')}><Plus size={18} aria-hidden />เขียนประกาศ</Button>
            <small className="text-[13px] text-muted-foreground">สร้างป๊อปอัปบอกผู้ใช้ว่ามีอะไรใหม่</small>
          </div>
        } />
      </div>
      {failed ? (
        <LoadFailed message="โหลดประกาศไม่สำเร็จ กรุณาลองใหม่" onRetry={() => setAttempt((value) => value + 1)} />
      ) : !rows ? (
        <div role="status" aria-label="กำลังโหลดประกาศ" className="space-y-3">
          {[0, 1, 2].map((i) => <Skeleton key={i} className="h-52 rounded-xl min-[961px]:h-24" />)}
        </div>
      ) : !rows.length ? (
        <div className="rounded-xl border bg-card px-4 py-[72px] text-center shadow-card">
          <Megaphone aria-hidden className="mx-auto mb-4 h-16 w-16 rounded-2xl bg-accent p-4" />
          <h2 className="text-lg font-semibold">ยังไม่มีประกาศ</h2>
          <p className="mt-1.5 text-muted-foreground">เขียนประกาศแรกเมื่อมีฟีเจอร์พร้อมให้ลองใช้</p>
        </div>
      ) : (
        <div className="min-[961px]:overflow-hidden min-[961px]:rounded-xl min-[961px]:border min-[961px]:bg-card min-[961px]:shadow-card">
          <table className="w-full text-left text-sm leading-[1.6] max-[961px]:block min-[961px]:[&_td]:border-t min-[961px]:[&_td]:px-2 min-[961px]:[&_td]:py-[18px] min-[1171px]:[&_td]:px-3.5">
            <thead className="whitespace-nowrap bg-muted text-muted-foreground max-[961px]:hidden [&_th]:px-2 [&_th]:py-3.5 [&_th]:font-medium min-[1171px]:[&_th]:px-3.5">
              <tr>
                <th className="!pl-5">ชื่อประกาศ</th><th>แสดงที่ไหน</th><th>ใครเห็นบ้าง</th>
                <th>ช่วงที่แสดง</th><th>สถานะ</th><th aria-label="แก้ไข" />
              </tr>
            </thead>
            <tbody className="max-[961px]:block">
              {rows.map((row) => {
                const title = row.title.trim() || 'ยังไม่ได้ตั้งชื่อ';
                const { label, variant } = status[row.status];
                return (
                  <tr key={row.id} className="max-[961px]:mb-3 max-[961px]:grid max-[961px]:grid-cols-[minmax(0,1fr)_auto] max-[961px]:items-center max-[961px]:gap-x-1 max-[961px]:gap-y-2 max-[961px]:rounded-xl max-[961px]:border max-[961px]:bg-card max-[961px]:p-4 max-[961px]:pb-3 max-[961px]:shadow-card">
                    <td className="col-span-full min-[961px]:!pl-5">
                      <div className="flex items-center gap-3 text-base min-[961px]:gap-2.5 min-[1171px]:gap-4">
                        {row.imageUrl && (
                          // eslint-disable-next-line @next/next/no-img-element
                          <img className="aspect-video w-20 shrink-0 rounded-[7px] object-contain min-[961px]:w-[76px] min-[1171px]:w-24"
                            src={announcementImageUrl(row.imageUrl)} alt="" onError={(e) => { e.currentTarget.hidden = true; }} />
                        )}
                        <strong className="font-semibold [overflow-wrap:anywhere]">{title}</strong>
                      </div>
                    </td>
                    <td className="col-span-full">
                      <div className="flex flex-wrap gap-3 min-[961px]:max-[1171px]:flex-col min-[961px]:max-[1171px]:gap-1">
                        {row.showWeb && <span className="inline-flex items-center gap-[5px] whitespace-nowrap"><Monitor size={17} aria-hidden />เว็บ</span>}
                        {row.showMobile && <span className="inline-flex items-center gap-[5px] whitespace-nowrap"><Smartphone size={17} aria-hidden />มือถือ</span>}
                      </div>
                    </td>
                    <td className="col-span-full">
                      <span className="mr-2.5 text-muted-foreground min-[961px]:hidden">ใครเห็นบ้าง</span>
                      {row.roles.length ? row.roles.map((role) => FIRM_ROLE_LABELS[role].th).join(', ') : 'ทุกคนในสำนักงาน'}
                    </td>
                    <td className="col-span-full tabular-nums max-[961px]:border-b max-[961px]:pb-3 max-[961px]:text-muted-foreground">
                      {thaiDateLabel(row.startsOn)} <span className="text-muted-foreground min-[961px]:max-[1171px]:block min-[961px]:max-[1171px]:text-xs">ถึง</span> {thaiDateLabel(row.endsOn)}
                    </td>
                    <td>
                      <Badge variant={variant} className="gap-1.5 whitespace-nowrap border-0 px-[9px] py-[3px] text-[13px] font-semibold leading-[1.6]">
                        <span className="h-1.5 w-1.5 rounded-full bg-current" />{label}
                      </Badge>
                    </td>
                    <td className="text-right min-[961px]:!pr-5">
                      <Button type="button" variant="outline" className="px-3 max-[961px]:min-w-[92px]"
                        aria-label={`แก้ไข ${title} ${label}`} onClick={() => onEdit(row)}>
                        <Pencil size={16} aria-hidden />แก้ไข
                      </Button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
