'use client';

import { useCallback, useEffect, useState, type KeyboardEvent } from 'react';
import Link from 'next/link';
import {
  AlertCircle,
  CalendarDays,
  CheckCircle2,
  ChevronDown,
  ClipboardList,
  ListTodo,
  MapPin,
  Plus,
} from 'lucide-react';
import { AgendaItemKind, Role, TaskStatus, type AgendaItem } from '@lawfirm/shared';
import { api, type DashboardStats, type IntakeItem, type MyDayResponse } from '@/lib/api';
import { useAuth, getStoredToken } from '@/lib/auth';
import { bangkokDateInputValue, bangkokDayLabel, bangkokTime } from '@/lib/bangkok';
import { Button, buttonVariants } from '@/components/ui/button';
import { PageLoading } from '@/components/ui/misc';
import { LoadFailed } from '@/components/ui/LoadFailed';
import type { ActionQueue } from './ActionCenter';
import { StandupCard } from './StandupCard';
import { dayOffset } from './today-helpers';

type Task = Awaited<ReturnType<typeof api.getTaskInbox>>[number];
type Item = ActionQueue['items'][number] & {
  task?: Task;
  caseId?: string | null;
  caseTitle?: string | null;
  review?: boolean;
};
type Saved = { day?: string; tab?: Tab; scroll?: number };
const panel = 'min-w-0 overflow-hidden rounded-xl border bg-card';
const link = 'inline-flex min-h-11 items-center text-sm font-semibold text-primary hover:underline';
const tabs = [
  { id: 'mine', label: 'งานของฉัน', icon: ClipboardList },
  { id: 'overdue', label: 'เกินกำหนด', icon: AlertCircle },
  { id: 'review', label: 'รอฉันตรวจ', icon: CheckCircle2 },
] as const;
type Tab = (typeof tabs)[number]['id'];
const kindLabel: Record<AgendaItemKind, string> = {
  [AgendaItemKind.COURT_DATE]: 'นัดศาล',
  [AgendaItemKind.CLIENT_MEETING]: 'พบลูกความ',
  [AgendaItemKind.DEADLINE]: 'ครบกำหนด',
  [AgendaItemKind.TASK]: 'งาน',
  [AgendaItemKind.OTHER]: 'อื่น ๆ',
};
const diffDays = (date: string, today: string) => dayOffset(bangkokDateInputValue(date), today);
const addDays = (day: string, n: number) =>
  new Date(Date.parse(`${day}T00:00:00Z`) + n * 86400000).toISOString().slice(0, 10);
const shortDate = (day: string) =>
  new Intl.DateTimeFormat('th-TH', { timeZone: 'UTC', day: 'numeric', month: 'short' }).format(
    new Date(`${day}T00:00:00Z`),
  );
const fullDate = (day: string) =>
  new Intl.DateTimeFormat('th-TH', {
    timeZone: 'UTC',
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  }).format(new Date(`${day}T00:00:00Z`));
const dayName = (day: string, today: string) =>
  (({ 0: 'วันนี้', 1: 'พรุ่งนี้' }) as Record<number, string>)[dayOffset(day, today)] ??
  bangkokDayLabel(day, 'th-TH');

/** Session-scoped UI memory (day tab, task filter, scroll) so returning to the page lands where the user left. */
function readSaved(key: string): Saved {
  try {
    return JSON.parse(sessionStorage.getItem(key) ?? '{}') ?? {};
  } catch {
    return {};
  }
}
function persist(key: string | null, patch: Saved) {
  if (!key) return;
  try {
    sessionStorage.setItem(key, JSON.stringify({ ...readSaved(key), ...patch }));
  } catch {
    /* storage unavailable */
  }
}
/** Roving focus for a tablist: returns the next index, or null when the key is not a tab key. */
function nextTab(e: KeyboardEvent, index: number, count: number): number | null {
  if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(e.key)) return null;
  e.preventDefault();
  return e.key === 'Home'
    ? 0
    : e.key === 'End'
      ? count - 1
      : (index + (e.key === 'ArrowRight' ? 1 : count - 1)) % count;
}

export function TodayPage() {
  const { token, user } = useAuth();
  const [data, setData] = useState<{
    tasks: Task[];
    queue: ActionQueue;
    day: MyDayResponse;
    stats: DashboardStats | null;
    intakes: IntakeItem[];
  } | null>(null);
  const [error, setError] = useState('');
  const [partial, setPartial] = useState(false);
  const [rowErrors, setRowErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState('');
  const [tab, setTab] = useState<Tab>('mine');
  const [day, setDay] = useState<string | null>(null);
  const [hasDayTabs, setHasDayTabs] = useState(false);
  useEffect(() => {
    const narrow = window.matchMedia('(width < 40rem)');
    const update = () => setHasDayTabs(narrow.matches);
    update();
    narrow.addEventListener('change', update);
    return () => narrow.removeEventListener('change', update);
  }, []);
  const [now, setNow] = useState(() => Date.now());
  const load = useCallback(async () => {
    const auth = token ?? getStoredToken();
    if (!auth) return;
    try {
      const [tasks, queue, day, stats, intakes] = await Promise.all([
        api.getTaskInbox(auth),
        api.getActionQueue(auth),
        api.getMyDay(auth),
        api.getDashboardStats(auth).catch(() => null),
        api.getIntakes(auth, { limit: 6 }).catch(() => null),
      ]);
      setData({ tasks, queue, day, stats, intakes: intakes?.items ?? [] });
      setPartial(!stats || !intakes);
      setError('');
      setNow(Date.now());
    } catch (err) {
      setError(err instanceof Error ? err.message : 'โหลดข้อมูลไม่สำเร็จ');
    }
  }, [token]);
  useEffect(() => {
    void load();
  }, [load]);

  const today = data ? data.day.today || bangkokDateInputValue(new Date()) : '';
  const storeKey = user?.id && today ? `today-page:${user.firmId}:${user.id}:${today}` : null;
  useEffect(() => {
    if (!storeKey) return;
    const saved = readSaved(storeKey);
    if (saved.day) setDay(saved.day);
    if (tabs.some((t) => t.id === saved.tab)) setTab(saved.tab!);
    const main = document.getElementById('workspace-content');
    if (!main) return;
    const restore = requestAnimationFrame(() => main.scrollTo(0, saved.scroll ?? 0));
    let frame = 0;
    const onScroll = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => persist(storeKey, { scroll: main.scrollTop }));
    };
    main.addEventListener('scroll', onScroll, { passive: true });
    return () => {
      cancelAnimationFrame(restore);
      cancelAnimationFrame(frame);
      main.removeEventListener('scroll', onScroll);
    };
  }, [storeKey]);
  // Re-render when the next hearing starts so its action flips from เตรียมแฟ้ม to บันทึกผลนัด.
  useEffect(() => {
    if (!data) return;
    const next = [...data.day.todayItems, ...data.day.tomorrow]
      .map((item) => Date.parse(item.at))
      .filter((at) => at > now)
      .sort((a, b) => a - b)[0];
    const timer = next
      ? window.setTimeout(() => setNow(Date.now()), Math.min(next - Date.now() + 250, 2 ** 31 - 1))
      : undefined;
    const onVisible = () => {
      if (document.visibilityState === 'visible') setNow(Date.now());
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [data, now]);

  const complete = async (item: Item) => {
    const auth = token ?? getStoredToken();
    if (!auth || !item.task || busy) return;
    setBusy(item.id);
    setRowErrors((prev) => ({ ...prev, [item.id]: '' }));
    try {
      if (item.task.caseId)
        await api.updateTask(auth, item.task.caseId, item.task.id, { status: TaskStatus.DONE });
      else await api.updateTodo(auth, item.task.id, { status: TaskStatus.DONE });
      await load();
    } catch (err) {
      setRowErrors((prev) => ({
        ...prev,
        [item.id]: err instanceof Error ? err.message : 'บันทึกไม่สำเร็จ ลองใหม่อีกครั้ง',
      }));
    } finally {
      setBusy('');
    }
  };
  const chooseTab = (id: Tab) => {
    setTab(id);
    persist(storeKey, { tab: id });
  };
  const chooseDay = (key: string) => {
    setDay(key);
    persist(storeKey, { day: key });
  };

  if (error && !data) return <LoadFailed message={error} onRetry={() => void load()} />;
  if (!data) return <PageLoading lines={5} />;

  const tomorrow = addDays(today, 1);
  const actionById = new Map(data.queue.items.map((item) => [item.id, item]));
  const events = [...data.day.todayItems, ...data.day.tomorrow]
    .filter((item) => item.kind !== AgendaItemKind.TASK)
    .filter((item, i, all) => all.findIndex((other) => other.id === item.id) === i)
    .sort((a, b) => a.at.localeCompare(b.at));
  const ackFor = (item: AgendaItem) => {
    const ack = actionById.get(`ack:${item.entityId}`);
    return ack && ack.ownerId === user?.id ? ack : undefined;
  };
  const ackIds = new Set(
    events
      .map(ackFor)
      .filter(Boolean)
      .map((ack) => ack!.id),
  );
  const dayKeys = [
    ...new Set([today, tomorrow, ...events.map((item) => bangkokDateInputValue(item.at))]),
  ].sort();
  const eventsOn = (key: string) => events.filter((item) => bangkokDateInputValue(item.at) === key);
  const phoneDays = [today, tomorrow];
  const selectedDay =
    day && phoneDays.includes(day)
      ? day
      : eventsOn(today).length || !eventsOn(tomorrow).length
        ? today
        : tomorrow;

  const taskItems: Item[] = data.tasks.map((task) => {
    const action = actionById.get(`task:${task.id}`);
    return {
      id: `task:${task.id}`,
      kind: action?.kind ?? 'TASK',
      title: task.title,
      detail: action?.detail ?? null,
      caseRef: task.case?.ownRef ?? action?.caseRef ?? null,
      caseTitle: task.case?.title,
      caseId: task.caseId,
      owner: task.assignee ? `${task.assignee.firstName} ${task.assignee.lastName}` : (action?.owner ?? null),
      ownerId: task.assigneeId ?? action?.ownerId ?? null,
      dueAt: action?.dueAt ?? task.dueDate ?? null,
      url:
        action?.url ??
        (task.caseId ? `/cases/${task.caseId}?tab=tasks&task=${task.id}` : `/todos?task=${task.id}`),
      task,
    };
  });
  const ids = new Set(taskItems.map((item) => item.id));
  const byDue = (a: Item, b: Item) => (a.dueAt ?? '9999').localeCompare(b.dueAt ?? '9999');
  // Acknowledgements shown inline on their appointment row leave the task list; everything else stays.
  const mine: Item[] = [...taskItems, ...data.queue.items.filter((item) => !ids.has(item.id))]
    .filter((item) => item.ownerId === user?.id && !ackIds.has(item.id))
    .sort(byDue);
  const actionReviews = mine.filter((item) =>
    ['DATE_REVIEW', 'DOCUMENT_REVIEW', 'CLIENT_DRAFT', 'CUSTOMER_DRAFT'].includes(item.kind),
  );
  const review: Item[] = [
    ...actionReviews,
    ...data.day.reviewQueue.map((item) => ({
      id: `review:${item.id}`,
      kind: 'REVIEW',
      title: item.title,
      detail: null,
      caseRef: item.caseRef,
      caseTitle: item.caseTitle,
      caseId: item.caseId,
      owner: item.workerName,
      ownerId: user?.id ?? null,
      dueAt: item.dueDate,
      url: item.caseId ? `/cases/${item.caseId}/tasks?task=${item.id}` : `/todos?task=${item.id}`,
      review: true,
    })),
  ].sort(byDue);
  const overdue = mine.filter((item) => item.dueAt && diffDays(item.dueAt, today) < 0);
  const counts: Record<Tab, number> = { mine: mine.length, overdue: overdue.length, review: review.length };
  const shown = tab === 'review' ? review : tab === 'overdue' ? overdue : mine;
  const caseIds = new Set((data.stats?.recentCases ?? []).slice(0, 4).map((item) => item.id));
  const matters = [
    ...data.intakes
      .filter((item) => item.case?.id && !caseIds.has(item.case.id))
      .map((item) => ({
        id: item.case!.id,
        title: item.title || item.description || 'คดีก่อนฟ้อง',
        detail: item.insurerName || item.clientName || '',
        at: item.receivedDate,
      })),
    ...(data.stats?.recentCases ?? [])
      .slice(0, 4)
      .map((item) => ({ id: item.id, title: item.title, detail: item.ownRef, at: item.updatedAt })),
  ]
    .sort((a, b) => b.at.localeCompare(a.at))
    .slice(0, 6);

  const caseLine = (ref?: string | null, title?: string | null) =>
    (ref || title) && (
      <span className="block break-words text-sm text-muted-foreground">
        {ref && <span className="font-semibold text-foreground">{ref}</span>}
        {ref && title && ' · '}
        {title}
      </span>
    );
  const dueLabel = (dueAt?: string | null) => {
    if (!dueAt) return <span className="text-muted-foreground">ไม่กำหนด</span>;
    const offset = diffDays(dueAt, today);
    if (offset < 0)
      return (
        <span className="inline-flex items-center gap-1 font-medium text-destructive">
          <AlertCircle className="h-4 w-4 shrink-0" aria-hidden />
          เกินกำหนด {Math.abs(offset)} วัน
        </span>
      );
    const time = bangkokTime(dueAt);
    return (
      <span className="text-muted-foreground">
        <span className="font-medium">{dayName(bangkokDateInputValue(dueAt), today)}</span>
        {time !== '00:00' && ` · ${time}`}
      </span>
    );
  };

  const eventRow = (item: AgendaItem) => {
    const court = item.kind === AgendaItemKind.COURT_DATE;
    const started = now >= Date.parse(item.at);
    const ack = ackFor(item);
    const titleId = `today-event-${item.id}`;
    return (
      <li key={item.id} className="flex flex-wrap items-start gap-x-4 gap-y-3 px-4 py-4 sm:px-5">
        <div className="flex min-w-0 flex-[1_1_14rem] gap-3">
          <div className="w-14 shrink-0">
            <span className="block text-lg font-bold tabular-nums leading-6">
              {item.allDay ? 'ทั้งวัน' : bangkokTime(item.at)}
            </span>
            <span className="text-xs text-muted-foreground">{kindLabel[item.kind]}</span>
          </div>
          <div
            className={`min-w-0 border-l-2 pl-3 ${court ? 'border-[var(--color-brass)]' : 'border-border'}`}
          >
            <span id={titleId} className="block break-words font-semibold">
              {item.title}
              {caseLine(item.caseRef, item.caseTitle)}
            </span>
            {item.location && (
              <span className="mt-0.5 flex gap-1 text-sm text-muted-foreground">
                <MapPin className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
                <span className="min-w-0 break-words">{item.location}</span>
              </span>
            )}
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-1 sm:ml-auto min-[380px]:max-sm:pl-[4.25rem] xl:flex-col xl:items-stretch xl:pl-0">
          {court &&
            (started ? (
              <Link
                href={`/court-day/${item.entityId}?step=outcome`}
                aria-describedby={titleId}
                className={buttonVariants({ size: 'sm' })}
              >
                บันทึกผลนัด
              </Link>
            ) : (
              <Link
                href={`/court-day/${item.entityId}`}
                aria-describedby={titleId}
                className={buttonVariants({ variant: 'outline', size: 'sm' })}
              >
                เตรียมแฟ้ม
              </Link>
            ))}
          {ack ? (
            <Link
              href={ack.url}
              aria-describedby={titleId}
              className={buttonVariants({ variant: 'ghost', size: 'sm', className: 'text-primary' })}
            >
              ดูนัดและรับงาน
            </Link>
          ) : (
            <Link
              href={item.caseId ? `/cases/${item.caseId}?tab=calendar&eventId=${item.entityId}` : item.url}
              aria-describedby={titleId}
              className={buttonVariants({ variant: 'ghost', size: 'sm', className: 'text-primary' })}
            >
              ดูนัด
            </Link>
          )}
        </div>
      </li>
    );
  };

  const taskRow = (item: Item) => {
    const titleId = `today-task-${item.id}`;
    return (
      <li key={item.id} className="px-4 py-3 sm:px-5">
        <div className="flex items-center gap-3">
          <Link href={item.url} className="min-h-11 min-w-0 flex-1 hover:underline">
            <span className="mb-1 block text-sm">{dueLabel(item.dueAt)}</span>
            <span id={titleId} className="block break-words font-semibold">
              {item.title}
            </span>
            {caseLine(item.caseRef, item.caseTitle)}
          </Link>
          {item.task && item.ownerId === user?.id && (
            <Button
              variant="outline"
              size="sm"
              disabled={!!busy}
              aria-describedby={titleId}
              onClick={() => void complete(item)}
            >
              เสร็จแล้ว
            </Button>
          )}
        </div>
        {rowErrors[item.id] && (
          <p role="alert" className="mt-2 text-sm text-destructive">
            {rowErrors[item.id]}{' '}
            <button type="button" className="min-h-11 underline" disabled={!!busy} onClick={() => void complete(item)}>
              ลองอีกครั้ง
            </button>
          </p>
        )}
      </li>
    );
  };

  return (
    <div className="mx-auto max-w-[1440px] min-w-0 space-y-4 pt-4 sm:space-y-6">
      <StandupCard />
      {partial && (
        <p role="alert" className="rounded-lg border border-warning/50 bg-warning/10 p-3 text-sm">
          โหลดเรื่องและคดีล่าสุดได้ไม่ครบ{' '}
          <button className="min-h-11 underline" onClick={() => void load()}>
            ลองอีกครั้ง
          </button>
        </p>
      )}
      {error && (
        <p role="alert" className="rounded-lg border border-destructive/40 p-3 text-sm">
          {error}{' '}
          <button className="min-h-11 underline" onClick={() => void load()}>
            ลองอีกครั้ง
          </button>
        </p>
      )}
      <header className="flex flex-wrap items-center justify-between gap-2">
        <div className="min-w-0">
          <h1 className="text-2xl font-semibold sm:text-3xl">งานวันนี้</h1>
          <p className="mt-1 text-xs sm:text-sm text-muted-foreground">{fullDate(today)}</p>
        </div>
        {(user?.role === Role.ADMIN || user?.role === Role.LAWYER) && (
          <Link href="/cases/new" className={buttonVariants({ variant: 'outline', size: 'sm' })}>
            <Plus className="h-4 w-4" aria-hidden />
            เปิดคดีใหม่
          </Link>
        )}
      </header>

      <div className="grid items-start gap-6 xl:grid-cols-[minmax(0,1.24fr)_minmax(0,1fr)]">
        <section className={panel} aria-labelledby="today-events-title">
          <div className="flex flex-wrap items-center justify-between gap-x-4 border-b px-4 sm:px-5">
            <h2
              id="today-events-title"
              className="flex min-h-14 items-center gap-2 text-base font-semibold sm:text-lg"
            >
              <CalendarDays className="h-5 w-5" aria-hidden />
              นัดหมาย ({events.length})
            </h2>
            <Link href="/court-schedule" className={link}>
              ดูตารางนัด →
            </Link>
          </div>
          <div role="tablist" aria-label="เลือกวัน" className="grid grid-cols-2 border-b sm:hidden">
            {phoneDays.map((key, index) => (
              <button
                key={key}
                id={`today-day-${key}`}
                type="button"
                role="tab"
                aria-selected={selectedDay === key}
                aria-controls={`today-day-panel-${key}`}
                tabIndex={selectedDay === key ? 0 : -1}
                onClick={() => chooseDay(key)}
                onKeyDown={(e) => {
                  const next = nextTab(e, index, phoneDays.length);
                  if (next !== null) {
                    chooseDay(phoneDays[next]);
                    document.getElementById(`today-day-${phoneDays[next]}`)?.focus();
                  }
                }}
                className={`flex min-h-11 min-w-0 items-center justify-center gap-1.5 border-b-2 px-2 text-sm font-semibold ${selectedDay === key ? 'border-primary bg-muted' : 'border-transparent text-muted-foreground'}`}
              >
                <span className="truncate">
                  {dayName(key, today)} {shortDate(key)}
                </span>
                <span className="rounded-full bg-muted px-1.5 text-xs">{eventsOn(key).length}</span>
              </button>
            ))}
          </div>
          {dayKeys.map((key) => {
            const items = eventsOn(key);
            const onPhone = key === selectedDay || !phoneDays.includes(key);
            return (
              <div
                key={key}
                id={`today-day-panel-${key}`}
                role={hasDayTabs && phoneDays.includes(key) ? 'tabpanel' : undefined}
                aria-labelledby={hasDayTabs && phoneDays.includes(key) ? `today-day-${key}` : undefined}
                hidden={hasDayTabs && !onPhone}
                className={`${onPhone ? '' : 'hidden'} ${items.length ? 'sm:block' : 'sm:hidden'}`}
              >
                <h3 className="hidden sm:flex items-center justify-between gap-2 border-b bg-muted/50 px-4 py-2 text-sm font-semibold sm:px-5">
                  <span>
                    {dayName(key, today)} {shortDate(key)}
                  </span>
                  <span className="text-xs font-normal text-muted-foreground">{items.length} นัด</span>
                </h3>
                {items.length ? (
                  <ul className="divide-y">{items.map(eventRow)}</ul>
                ) : (
                  <p className="px-4 py-6 text-sm text-muted-foreground">ไม่มีนัด{dayName(key, today)}</p>
                )}
              </div>
            );
          })}
          {!events.length && (
            <p className="hidden p-6 text-sm text-muted-foreground sm:block">ไม่มีนัดวันนี้และพรุ่งนี้</p>
          )}
        </section>

        <div className="min-w-0 space-y-6">
          <section className={panel} aria-labelledby="today-tasks-title">
            <div className="flex flex-wrap items-center justify-between gap-x-4 border-b px-4 sm:px-5">
              <h2
                id="today-tasks-title"
                className="flex min-h-14 items-center gap-2 text-base font-semibold sm:text-lg"
              >
                <ListTodo className="h-5 w-5" aria-hidden />
                รายการงาน
              </h2>
              <Link href="/todos" className={link}>
                ดูงานทั้งหมด →
              </Link>
            </div>
            <div role="tablist" aria-label="เลือกรายการงาน" className="flex border-b">
              {tabs.map(({ id, label, icon: Icon }, index) => (
                <button
                  key={id}
                  id={`today-tab-${id}`}
                  type="button"
                  role="tab"
                  aria-selected={tab === id}
                  aria-controls="today-tasks-panel"
                  tabIndex={tab === id ? 0 : -1}
                  onClick={() => chooseTab(id)}
                  onKeyDown={(e) => {
                    const next = nextTab(e, index, tabs.length);
                    if (next !== null) {
                      chooseTab(tabs[next].id);
                      document.getElementById(`today-tab-${tabs[next].id}`)?.focus();
                    }
                  }}
                  className={`flex min-h-11 min-w-0 flex-1 items-center justify-center gap-1 border-b-2 px-1 text-xs min-[390px]:text-sm font-semibold ${tab === id ? 'border-primary bg-muted' : 'border-transparent text-muted-foreground'}`}
                >
                  <Icon className="hidden h-4 w-4 shrink-0 min-[1400px]:block" aria-hidden />
                  <span className="truncate">{label}</span>
                  <span className="rounded-full bg-muted px-1.5 text-xs">{counts[id]}</span>
                </button>
              ))}
            </div>
            <div id="today-tasks-panel" role="tabpanel" aria-labelledby={`today-tab-${tab}`}>
              {shown.length ? (
                <ul className="divide-y">{shown.map(taskRow)}</ul>
              ) : (
                <p className="p-6 text-sm text-muted-foreground">ไม่มีงานในรายการนี้</p>
              )}
            </div>
          </section>
          <details className={panel}>
            <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between px-4 py-3 font-semibold sm:px-5 [&::-webkit-details-marker]:hidden">
              เรื่องและคดีล่าสุด ({matters.length})
              <ChevronDown
                className="h-4 w-4 transition-transform [details[open]_&]:rotate-180"
                aria-hidden
              />
            </summary>
            <div className="divide-y border-t">
              {matters.map((item) => (
                <Link
                  key={item.id}
                  href={`/cases/${item.id}`}
                  className="block min-h-11 px-4 py-3 text-sm hover:bg-muted sm:px-5"
                >
                  <span className="block break-words font-semibold">{item.title}</span>
                  <span className="block break-words text-muted-foreground">{item.detail}</span>
                </Link>
              ))}
            </div>
          </details>
        </div>
      </div>
    </div>
  );
}
