'use client';

import { useEffect, useState } from 'react';
import { CalendarDays, CalendarPlus, Check, Clock, Copy, Link, LockKeyhole, RefreshCw, TriangleAlert, Unlink } from 'lucide-react';
import { CALENDAR_FEED_SCOPES, type CalendarFeedScope, type CalendarFeedStatus } from '@lawfirm/shared';
import { ActionWithHint } from '@/components/ui/ActionWithHint';
import { Badge } from '@/components/ui/badge';
import { Card } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { LoadFailed } from '@/components/ui/LoadFailed';
import { Skeleton } from '@/components/ui/misc';
import { api, ApiError } from '@/lib/api';
import { getStoredToken } from '@/lib/auth';
import { confirmDialog } from '@/lib/confirm-dialog';
import { formatDate, formatDateTime } from '@/lib/utils';

const scopeLabels = { MINE: 'นัดของฉัน', TEAM: 'นัดทั้งทีม' };

export function CalendarFeedCard() {
  const [feed, setFeed] = useState<CalendarFeedStatus | null>(null);
  const [loadError, setLoadError] = useState('');
  const [scope, setScope] = useState<CalendarFeedScope>('MINE');
  // The secret lives only in this mounted card. The status endpoint never returns it.
  const [url, setUrl] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  async function load() {
    setLoadError('');
    try {
      const status = await api.getCalendarFeed(getStoredToken() ?? '');
      setFeed(status);
      setScope(status.scope);
    } catch (err) {
      setLoadError(err instanceof ApiError ? err.message : 'โหลดข้อมูลลิงก์ปฏิทินไม่สำเร็จ');
    }
  }

  useEffect(() => {
    void load();
    function restore(event: PageTransitionEvent) {
      if (!event.persisted) return;
      setUrl('');
      setFeed(null);
      setNotice('');
      setError('');
      void load();
    }
    window.addEventListener('pageshow', restore);
    return () => window.removeEventListener('pageshow', restore);
  }, []);

  async function save(action: 'rotate' | 'revoke') {
    if (!feed || saving) return;
    const revoke = action === 'revoke';
    if (feed.active) {
      const label = revoke ? 'ยกเลิกลิงก์' : 'สร้างลิงก์ใหม่';
      const question = revoke ? 'ยกเลิกลิงก์ปฏิทิน?' : 'สร้างลิงก์ปฏิทินใหม่?';
      const consequence = revoke ? 'ปฏิทินที่ใช้ลิงก์นี้จะไม่ได้รับข้อมูลนัดใหม่' : 'ต้องเพิ่มลิงก์ใหม่ในปฏิทินอีกครั้ง';
      if (!await confirmDialog(`${question}\nลิงก์เดิมจะใช้ไม่ได้ทันที ${consequence}`, {
        action: label, cancel: 'เก็บลิงก์เดิม', danger: true,
      })) return;
    }
    setSaving(true);
    setError('');
    setNotice('');
    try {
      const token = getStoredToken() ?? '';
      if (revoke) {
        await api.revokeCalendarFeed(token);
        setUrl('');
        setFeed({ ...feed, active: false, createdAt: null, lastFetchedAt: null });
        setNotice('ยกเลิกลิงก์แล้ว');
      } else {
        const created = await api.rotateCalendarFeed(token, scope);
        setUrl(created.url);
        setFeed({ ...feed, active: true, scope: created.scope, createdAt: null, lastFetchedAt: null });
      }
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'บันทึกลิงก์ไม่สำเร็จ ลองอีกครั้ง');
    } finally {
      setSaving(false);
    }
  }

  async function copy() {
    setNotice('');
    setError('');
    try {
      await navigator.clipboard.writeText(url);
      setNotice('คัดลอกลิงก์แล้ว');
    } catch {
      setError('คัดลอกไม่ได้ เลือกลิงก์ในช่องแล้วคัดลอกเอง');
    }
  }

  if (loadError) return <LoadFailed message={loadError} onRetry={load} />;
  if (!feed) return <div role="status" aria-label="กำลังโหลดลิงก์ปฏิทิน"><Skeleton className="h-64" /></div>;

  const webcal = url.replace(/^https?:\/\//i, 'webcal://');
  return (
    <Card className="rounded-xl p-5 shadow-card md:p-7">
      <header className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="flex items-center gap-1.5 whitespace-nowrap text-xl font-bold"><CalendarDays className="size-5" aria-hidden />ปฏิทินในมือถือ</h2>
        {feed.active && <Badge role="status" variant="success" className="gap-1.5 whitespace-nowrap rounded-full px-3 font-semibold">
          <Check className="size-3.5" aria-hidden />{url ? 'สร้างลิงก์แล้ว' : 'ใช้งานอยู่'}
        </Badge>}
      </header>
      <p className="mt-1 text-muted-foreground">ดูวันนัดของสำนวนในปฏิทิน Google หรือ Apple ที่ใช้อยู่</p>
      {!feed.active ? (
        <>
          <fieldset className="mt-6 min-w-0" disabled={saving}>
            <legend className="font-semibold">เลือกนัดที่จะแสดง</legend>
            <div className="mt-2 grid gap-3 lg:grid-cols-2">
              {CALENDAR_FEED_SCOPES.map((value) => {
                const locked = value === 'TEAM' && !feed.teamAllowed;
                return (
                  <label key={value} className={`flex min-h-20 items-center gap-3.5 rounded-lg border p-4 ${locked ? 'cursor-not-allowed bg-muted' : 'cursor-pointer'} ${scope === value ? 'border-primary bg-primary/10 ring-1 ring-inset ring-primary' : 'border-input'}`}>
                    <input type="radio" name="calendar-scope" className="size-5 shrink-0 accent-primary" disabled={locked}
                      value={value} checked={scope === value} onChange={() => setScope(value)} />
                    <span><b className="whitespace-nowrap">{scopeLabels[value]}</b>
                      <small className="block text-sm text-muted-foreground">{locked ? 'ใช้ได้ตั้งแต่แพ็กเกจ Team' : value === 'MINE' ? 'เฉพาะนัดที่คุณรับผิดชอบ' : 'นัดในทุกคดีที่คุณเปิดดูได้'}</small>
                    </span>
                  </label>
                );
              })}
            </div>
          </fieldset>
          <p className="mt-4 flex gap-2.5 text-sm text-muted-foreground"><LockKeyhole className="mt-0.5 size-4 shrink-0" aria-hidden />ในปฏิทินจะเห็นแค่ชนิดนัด ศาล เวลา และเลขคดี ไม่มีชื่อลูกความ</p>
          <div className="mt-6 border-t pt-5 [&_small]:self-center sm:[&>div]:flex-row sm:[&>div]:gap-4">
            <ActionWithHint className="w-full px-4 text-base sm:w-auto" disabled={saving} onClick={() => save('rotate')} hint="รับลิงก์สำหรับเพิ่มนัดที่เลือกในปฏิทิน">
              <Link className="size-4" aria-hidden />สร้างลิงก์ปฏิทิน
            </ActionWithHint>
          </div>
        </>
      ) : (
        <>
          {url ? (
            <label className="mt-5 block font-semibold">ลิงก์ปฏิทินของฉัน
              <Input readOnly autoComplete="off" spellCheck={false} value={url} onFocus={e => e.target.select()} className="mt-1 h-[46px] text-sm font-normal sm:text-base" />
            </label>
          ) : (
            <div className="mt-5 space-y-1 tabular-nums">
              <p className="font-semibold">{scopeLabels[feed.scope]}</p>
              {feed.createdAt && <p>สร้างเมื่อ {formatDate(feed.createdAt)}</p>}
              <p>{feed.lastFetchedAt ? `ดึงข้อมูลล่าสุด ${formatDateTime(feed.lastFetchedAt)}` : 'ยังไม่มีปฏิทินดึงข้อมูล'}</p>
            </div>
          )}
          <p className="mt-3 flex gap-2.5 rounded-lg bg-warning/10 p-3 text-sm leading-relaxed text-warning">
            <TriangleAlert className="mt-1 size-4 shrink-0" aria-hidden />
            {url ? 'เก็บลิงก์นี้ไว้กับตัว ใครมีลิงก์ก็เห็นวันนัดได้ และระบบจะแสดงลิงก์ครั้งนี้ครั้งเดียว' : 'ใครมีลิงก์ก็เห็นวันนัดได้ หากไม่ได้เก็บลิงก์ไว้ ให้สร้างลิงก์ใหม่'}
          </p>
          {url && (
            <div className="mt-5 grid gap-3 sm:flex sm:flex-wrap sm:gap-4 [&_button]:w-full [&_button]:px-4 [&_small]:self-center">
              <ActionWithHint disabled={saving} hint="เปิด Google Calendar เพื่อเพิ่มปฏิทิน"
                onClick={() => window.open(`https://calendar.google.com/calendar/render?cid=${encodeURIComponent(webcal)}`, '_blank', 'noopener,noreferrer')}>
                <CalendarPlus className="size-4" aria-hidden />เพิ่มใน Google
              </ActionWithHint>
              <ActionWithHint disabled={saving} variant="outline" hint="เปิดแอปปฏิทินเพื่อเพิ่มวันนัด" onClick={() => window.location.assign(webcal)}>
                <CalendarDays className="size-4" aria-hidden />เปิดใน Apple
              </ActionWithHint>
              <ActionWithHint disabled={saving} variant="outline" hint="นำไปวางในแอปปฏิทินอื่น" onClick={copy}>
                <Copy className="size-4" aria-hidden />คัดลอกลิงก์
              </ActionWithHint>
            </div>
          )}
          <p className="mt-5 flex gap-2.5 text-sm leading-relaxed text-muted-foreground"><Clock className="mt-1 size-4 shrink-0" aria-hidden />Google อาจอัปเดตช้าหลายชั่วโมง นัดด่วนให้ดูการแจ้งเตือนใน LINE</p>
          <div className="mt-5 grid grid-cols-2 gap-3 border-t pt-5 sm:flex sm:gap-5 [&_button]:w-full [&_small]:self-center">
            <ActionWithHint disabled={saving} variant="outline" hint="ลิงก์เดิมจะใช้ไม่ได้ทันที" onClick={() => save('rotate')}>
              <RefreshCw className="size-4" aria-hidden />สร้างลิงก์ใหม่
            </ActionWithHint>
            <ActionWithHint disabled={saving} variant="ghost" className="text-destructive" hint="หยุดส่งนัดผ่านลิงก์นี้" onClick={() => save('revoke')}>
              <Unlink className="size-4" aria-hidden />ยกเลิกลิงก์
            </ActionWithHint>
          </div>
        </>
      )}
      {error && <p role="alert" className="mt-3 text-sm text-destructive">{error}</p>}
      {notice && <p role="status" className="mt-3 text-sm text-success">{notice}</p>}
    </Card>
  );
}
