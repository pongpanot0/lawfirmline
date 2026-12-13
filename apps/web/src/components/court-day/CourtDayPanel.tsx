'use client';
import { caseClientName } from '@/lib/case-party-display';
import { prepareCourtOffline } from '@/lib/court-offline';
import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import {
  ArrowLeft,
  Check,
  CheckCircle2,
  ChevronRight,
  Download,
  FileText,
  Plus,
  Trash2,
} from 'lucide-react';
import { COURT_EVENT_KIND_LABELS, CourtEventKind, EXPENSE_CATEGORIES, TaskStatus } from '@lawfirm/shared';
import { api, ApiError, DocumentItem, TaskItem } from '@/lib/api';
import { CourtDayResponse, CourtDayState, courtDayCopy } from '@/lib/court-day';
import { useAuth } from '@/lib/auth';
import { useLocale } from '@/components/landing/LocaleProvider';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Skeleton } from '@/components/ui/misc';
import { LoadFailed } from '@/components/ui/LoadFailed';
import { PageHeader } from '@/components/samnuan/PageHeader';
import { MoneyInput } from '@/components/ui/MoneyInput';
import { ThaiDateInput } from '@/components/ui/ThaiDateInput';
import { ThaiDateTimeInput } from '@/components/ui/ThaiDateTimeInput';
import {
  bangkokInputToIso,
  bangkokInputValue,
  bangkokDateInputToIso,
  bangkokDateInputValue,
} from '@/lib/bangkok';
import { COURT_DRAFT_PREFIX, parseCourtDayDraft } from '@/lib/court-day-draft';
import { cn } from '@/lib/utils';
import { confirmDialog } from '@/lib/confirm-dialog';
import { useRouter } from 'next/navigation';
import { Select } from '@/components/ui/select';

const inputClass =
  'min-h-11 min-w-0 w-full rounded-lg border border-input bg-card px-3 py-2 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring';
const linkClass =
  'inline-flex min-h-11 items-center gap-2 text-sm font-medium text-primary hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring';
// Flexible footer actions so both fit at 320px without overflow.
const footerButton =
  'h-auto min-h-11 min-w-0 flex-auto whitespace-nowrap px-1 py-2 text-xs leading-tight min-[390px]:text-sm sm:px-3 sm:flex-none sm:basis-auto';

const EXPENSE_CATEGORY_EN: Record<(typeof EXPENSE_CATEGORIES)[number], string> = {
  ค่าเดินทาง: 'Travel',
  ค่าธรรมเนียมศาล: 'Court fees',
  ค่านำหมาย: 'Service of process',
  ค่าพยาน: 'Witness fees',
  ค่าใช้จ่ายในการดำเนินคดี: 'Litigation expenses',
  ค่าคัดสำเนา: 'Copies',
  ค่าอุปกรณ์สำนักงาน: 'Office supplies',
  ค่าที่พัก: 'Accommodation',
  อื่นๆ: 'Other',
};

export function CourtDayPanel({ eventId }: { eventId: string }) {
  const { token, user } = useAuth();
  const draftKey = user
    ? `${COURT_DRAFT_PREFIX}${user.firmId}:${user.id}:${eventId}`
    : null;
  const { locale } = useLocale();
  const t = courtDayCopy[locale];
  const [data, setData] = useState<CourtDayResponse | null>(null);
  const [state, setState] = useState<CourtDayState | null>(null);
  const [tasks, setTasks] = useState<TaskItem[]>([]);
  const [documents, setDocuments] = useState<DocumentItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [conflict, setConflict] = useState(false);
  const [busy, setBusy] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [stage, setStage] = useState(0);
  const [clock, setClock] = useState(() => Date.now());
  const startsAt = data?.event.startAt;
  useEffect(() => {
    if (!startsAt) return;
    const delay = Date.parse(startsAt) - Date.now();
    if (delay <= 0) { if (clock < Date.parse(startsAt)) setClock(Date.now()); return; }
    const timer = window.setTimeout(() => setClock(Date.now()), Math.min(delay + 50, 2 ** 31 - 1));
    return () => window.clearTimeout(timer);
  }, [startsAt, clock]);
  const router = useRouter();
  const [itemTitle, setItemTitle] = useState('');
  const [downloading, setDownloading] = useState('');
  const [offlineUrl, setOfflineUrl] = useState('');
  const [offlineBusy, setOfflineBusy] = useState(false);
  const [showValidation, setShowValidation] = useState(false);
  const [copied, setCopied] = useState(false);
  const [recovered, setRecovered] = useState(false);
  const [draftCached, setDraftCached] = useState(false);
  const clearLocalDraft = () => {
    try {
      if (draftKey) sessionStorage.removeItem(draftKey);
    } catch {}
  };
  const lock = useRef(false);
  const heading = useRef<HTMLHeadingElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const alertBox = useRef<HTMLDivElement>(null);
  // Step from the URL is applied once per opened event, never on conflict reloads.
  const openedFor = useRef('');
  const scrollPending = useRef(false);

  const load = useCallback(async () => {
    if (!token) return;
    setLoading(true);
    setError('');
    try {
      const response = await api.getCourtDay(token, eventId);
      const [caseTasks, caseDocuments] = await Promise.all([
        api.getTasks(token, response.event.caseId),
        api.getDocuments(token, response.event.caseId),
      ]);
      let pending = null;
      try {
        pending = draftKey
          ? parseCourtDayDraft(sessionStorage.getItem(draftKey))
          : null;
      } catch {}
      if (response.workspace.completedAt) pending = null;
      setData(response);
      const restoredState = pending?.state ?? response.workspace.state;
      setState({
        ...restoredState,
        draftRecipientKind: restoredState.draftRecipientKind ?? 'CLIENT',
        draftCustomerId: restoredState.draftCustomerId ?? '',
      });
      setTasks(caseTasks);
      setDocuments(caseDocuments);
      setDirty(!!pending);
      setRecovered(!!pending);
      setDraftCached(!!pending);
      setConflict(!!pending && pending.version !== response.workspace.version);
      if (pending && pending.version !== response.workspace.version)
        setError('CONFLICT');
      if (openedFor.current !== eventId) {
        openedFor.current = eventId;
        // ?step=outcome opens the result form only once the hearing has started.
        const started = new Date(response.event.startAt).getTime() <= Date.now();
        const wantsOutcome =
          new URLSearchParams(window.location.search).get('step') === 'outcome';
        const openOutcome = wantsOutcome && started && !response.workspace.completedAt;
        if (wantsOutcome && !openOutcome) syncStepUrl(false);
        setStage(openOutcome ? 1 : 0);
        setShowValidation(false);
        setOfflineUrl('');
        scrollPending.current = true;
      }
    } catch {
      setError('LOAD_ERROR');
    } finally {
      setLoading(false);
    }
  }, [token, eventId, draftKey]);
  useEffect(() => {
    void load();
  }, [load]);
  useEffect(() => {
    if (loading || !scrollPending.current) return;
    scrollPending.current = false;
    requestAnimationFrame(() => {
      if (stage === 1) heading.current?.focus({ preventScroll: true });
      scrollToTop();
    });
  }, [loading, stage]);
  useEffect(() => {
    if (error) alertBox.current?.scrollIntoView({ block: 'nearest' });
  }, [error]);
  useEffect(() => {
    if ((!dirty || draftCached) && !busy) return;
    const prevent = (e: BeforeUnloadEvent) => {
      e.preventDefault();
    };
    window.addEventListener('beforeunload', prevent);
    return () => window.removeEventListener('beforeunload', prevent);
  }, [dirty, busy, draftCached]);
  useEffect(() => {
    if (!draftKey || !dirty || !state || !data || loading || conflict) return;
    try {
      sessionStorage.setItem(
        draftKey,
        JSON.stringify({
          version: data.workspace.version,
          savedAt: Date.now(),
          state,
        }),
      );
      setDraftCached(true);
    } catch {
      setDraftCached(false);
    }
  }, [draftKey, dirty, state, data, loading, conflict]);

  function edit(patch: Partial<CourtDayState>) {
    setState((current) => (current ? { ...current, ...patch } : current));
    setDirty(true);
    if (!conflict) setError('');
    setCopied(false);
  }
  function scrollToTop() {
    (panel.current?.closest('main') ?? document.querySelector('main'))?.scrollTo({
      top: 0,
      behavior: 'instant',
    });
  }
  // Keeps ?step=outcome in sync for prep/outcome only; review is never deep-linked.
  function syncStepUrl(outcome: boolean) {
    try {
      const url = new URL(window.location.href);
      if (outcome) url.searchParams.set('step', 'outcome');
      else url.searchParams.delete('step');
      const nextUrl = `${url.pathname}${url.search}${url.hash}`;
      const currentUrl = `${window.location.pathname}${window.location.search}${window.location.hash}`;
      if (nextUrl !== currentUrl)
        window.history.replaceState(window.history.state, '', nextUrl);
    } catch {}
  }
  function go(next: number) {
    setStage(next);
    if (next < 2) syncStepUrl(next === 1);
    requestAnimationFrame(() => {
      heading.current?.focus({ preventScroll: true });
      scrollToTop();
    });
  }
  function failure(err: unknown) {
    setConflict(err instanceof ApiError && err.status === 409);
    setError(
      err instanceof ApiError && err.status === 409
        ? t.conflict
        : err instanceof ApiError && err.status === 400
          ? err.message
          : t.error,
    );
  }
  async function save(next?: number) {
    if (!token || !state || !data || lock.current) return;
    lock.current = true;
    setBusy(true);
    setError('');
    try {
      const workspace =
        dirty || !data.workspace.updatedAt
          ? await api.saveCourtDay(
              token,
              eventId,
              data.workspace.version,
              state,
            )
          : data.workspace;
      setData({ ...data, workspace });
      setDirty(false);
      clearLocalDraft();
      setRecovered(false);
      if (next !== undefined) go(next);
    } catch (err) {
      failure(err);
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }
  async function complete() {
    if (!token || !state || !data || lock.current) return;
    lock.current = true;
    setBusy(true);
    setError('');
    try {
      const saved =
        dirty || !data.workspace.updatedAt
          ? await api.saveCourtDay(
              token,
              eventId,
              data.workspace.version,
              state,
            )
          : data.workspace;
      setData({ ...data, workspace: saved });
      setDirty(false);
      clearLocalDraft();
      setRecovered(false);
      const workspace = await api.completeCourtDay(
        token,
        eventId,
        saved.version,
        data.event.updatedAt,
      );
      setData({ ...data, workspace });
      requestAnimationFrame(() => {
        heading.current?.focus({ preventScroll: true });
        scrollToTop();
      });
    } catch (err) {
      failure(err);
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }
  async function download(doc: DocumentItem, version: number) {
    if (!token || !data || downloading) return;
    setDownloading(doc.id);
    setError('');
    try {
      const blob = await api.downloadDocument(
        token,
        data.event.caseId,
        doc.id,
        version,
      );
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download =
        doc.versions?.find((v) => v.version === version)?.filename ??
        doc.filename;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 10000);
    } catch {
      setError(
        locale === 'th'
          ? 'ดาวน์โหลดไม่สำเร็จ กรุณาตรวจการเชื่อมต่อแล้วลองใหม่'
          : 'Download failed. Check your connection and retry.',
      );
    } finally {
      setDownloading('');
    }
  }
  async function copyEntries() {
    if (!state) return;
    try {
      await navigator.clipboard.writeText(
        [
          state.checklist
            .map((x) => `[${x.done ? 'x' : ' '}] ${x.title}`)
            .join('\n'),
          state.notes,
          state.outcome,
          state.nextTitle,
          state.nextAt,
          state.taskTitle,
          state.taskDue,
          state.amount,
        ]
          .filter(Boolean)
          .join('\n\n'),
      );
      setCopied(true);
    } catch {
      setError(
        locale === 'th'
          ? 'คัดลอกไม่สำเร็จ กรุณาเลือกข้อความแล้วคัดลอก'
          : 'Copy failed. Select and copy the text manually.',
      );
    }
  }
  // Leaving with unsaved, uncached edits: stop the link first, ask, then go only on yes.
  const canLeave = (e: React.MouseEvent<HTMLAnchorElement>) => {
    if (busy) { e.preventDefault(); return; }
    if (!dirty || draftCached) return;
    e.preventDefault();
    const href = e.currentTarget.getAttribute('href');
    void confirmDialog(t.leaveConfirm).then((ok) => { if (ok && href) router.push(href); });
  };

  if (loading)
    return (
      <div role="status" aria-label={t.loading} className="mx-auto max-w-4xl space-y-3 pb-4">
        <Skeleton className="h-5 w-24" />
        <Skeleton className="h-9 w-2/3" />
        <Skeleton className="h-4 w-1/2" />
        <Skeleton className="h-14 w-full rounded-xl" />
        <Skeleton className="h-64 w-full rounded-xl" />
      </div>
    );
  if (!data || !state)
    return (
      <div className="mx-auto max-w-5xl space-y-4">
        <Link className={linkClass} href="/my-day">
          <ArrowLeft className="h-4 w-4" aria-hidden />
          {t.back}
        </Link>
        <PageHeader title={t.title} />
        <LoadFailed
          message={error === 'LOAD_ERROR' ? t.loadError : error || t.loadError}
          onRetry={load}
        />
      </div>
    );
  const { event, workspace } = data;
  const date = (value: string) =>
    new Intl.DateTimeFormat(locale === 'th' ? 'th-TH' : 'en-GB', {
      dateStyle: 'medium',
      timeStyle: 'short',
      timeZone: 'Asia/Bangkok',
    }).format(new Date(value));
  const future = Date.parse(event.startAt) > clock;
  const valid =
    !!state.outcome.trim() &&
    (!state.nextHearing ||
      (!!state.nextTitle.trim() &&
        !!state.nextAt &&
        new Date(state.nextAt) > new Date(event.startAt))) &&
    (!state.followUp || !!state.taskTitle.trim()) &&
    (!state.expense ||
      (/^\d+(\.\d{1,2})?$/.test(state.amount) && Number(state.amount) > 0)) &&
    (!state.clientDraft || state.draftRecipientKind !== 'CUSTOMER' || !!state.draftCustomerId);
  const missing = !state.outcome.trim() ? t.resultLabel : state.nextHearing && !state.nextTitle.trim() ? t.nextTitle : state.nextHearing && (!state.nextAt || new Date(state.nextAt) <= new Date(event.startAt)) ? t.nextAt : state.followUp && !state.taskTitle.trim() ? t.taskTitle : state.expense && (!/^\d+(\.\d{1,2})?$/.test(state.amount) || Number(state.amount) <= 0) ? t.amount : t.choosePayer;
  const person = event.assignee ?? event.case.leadLawyer;
  const checked = state.checklist.filter((x) => x.done).length;
  const unavailableDocuments = state.documents.filter(
    (pin) => !documents.some((doc) => doc.id === pin.id),
  );
  const unavailableTasks = state.taskIds.filter(
    (id) => !tasks.some((task) => task.id === id),
  );
  const sectionTitle = [t.prep, t.outcome, t.review][stage];
  const result = workspace.result;

  return (
    <div
      ref={panel}
      className="mx-auto max-w-4xl space-y-3 pb-4"
      data-testid="court-day"
    >
      <div className="flex flex-wrap items-center justify-between gap-x-4">
        <Link href="/my-day" className={linkClass} onClick={canLeave}>
          <ArrowLeft className="h-4 w-4" aria-hidden />
          {t.back}
        </Link>
        <Link
          href={`/cases/${event.caseId}`}
          className={linkClass}
          onClick={canLeave}
        >
          {t.case}
        </Link>
      </div>
      <header className="rounded-xl border border-l-4 border-l-[var(--color-brass)] bg-card px-4 py-3 shadow-sm sm:px-5">
        <p className="min-w-0 break-words text-xs font-medium text-muted-foreground">
          {t.title} · {event.case.ownRef} · {event.case.title}
        </p>
        <h1 className="mt-1 break-words text-xl font-semibold leading-snug sm:text-2xl">
          {event.title}
        </h1>
        <div className="mt-2 flex min-w-0 flex-wrap gap-x-4 gap-y-1 break-words text-sm">
          <p className="font-medium">
            {date(event.startAt)}{' '}
            <span className="font-normal text-muted-foreground">
              · {t.timezone}
            </span>
          </p>
          <p>{event.courtName || event.case.courtName || 'ยังไม่ระบุศาล'}</p>
          <p className="text-muted-foreground">
            {t.attending}: {person.firstName} {person.lastName}
          </p>
          {(event.case.client?.name || caseClientName(event.case.clientName)) && <p>ลูกความ: {event.case.client?.name || caseClientName(event.case.clientName)}</p>}
        </div>
      </header>

      {recovered && (
        <p
          role="status"
          className="rounded-lg bg-muted p-3 text-sm text-muted-foreground"
        >
          {t.recovered}
        </p>
      )}
      {error && (
        <div
          ref={alertBox}
          role="alert"
          className="scroll-mt-20 space-y-2 rounded-xl border border-destructive/30 bg-destructive/5 p-4 text-sm"
        >
          <p>
            {error === 'LOAD_ERROR'
              ? t.loadError
              : error === 'CONFLICT'
                ? t.conflict
                : error}
          </p>
          {conflict && (
            <div className="flex flex-wrap gap-2">
              <Button
                variant="outline"
                className="min-h-11"
                onClick={copyEntries}
              >
                {copied ? t.copied : t.copy}
              </Button>
              <Button
                variant="outline"
                className="min-h-11"
                onClick={async () => {
                  if (!dirty || await confirmDialog(t.reloadConfirm)) {
                    clearLocalDraft();
                    void load();
                  }
                }}
              >
                {t.reload}
              </Button>
            </div>
          )}
        </div>
      )}

      {workspace.completedAt ? (
        <section className="rounded-xl border bg-card p-5 sm:p-7">
          <CheckCircle2 className="mb-3 size-8 text-primary" aria-hidden />
          <h2
            ref={heading}
            tabIndex={-1}
            className="text-xl font-semibold outline-none"
          >
            {t.complete}
          </h2>
          <p className="mt-2 text-sm text-muted-foreground">{t.completeHelp}</p>
          <p className="mt-4 whitespace-pre-wrap break-words rounded-lg bg-muted/50 p-4 text-sm">
            {state.outcome}
          </p>
          <ul className="my-5 space-y-3 text-sm">
            <li className="flex gap-2">
              <Check className="size-4 shrink-0 text-primary" />
              {t.activitySaved}
            </li>
            {result?.nextEventId && (
              <li>
                <Link
                  className={linkClass}
                  href={`/court-day/${result.nextEventId}`}
                >
                  {t.eventSaved}
                  <ChevronRight className="h-4 w-4" aria-hidden />
                </Link>
              </li>
            )}
            {result?.taskId && (
              <li>
                <Link
                  className={linkClass}
                  href={`/cases/${event.caseId}?tab=tasks`}
                >
                  {t.taskSaved}
                  <ChevronRight className="h-4 w-4" aria-hidden />
                </Link>
              </li>
            )}
            {result?.expenseId && (
              <li>
                <Link
                  className={linkClass}
                  href={`/cases/${event.caseId}?tab=billing`}
                >
                  {t.expenseSaved}
                  <ChevronRight className="h-4 w-4" aria-hidden />
                </Link>
              </li>
            )}
            {result?.draftId && (
              <li className="rounded-lg border border-primary/20 bg-primary/5 p-4">
                <p className="font-medium">{t.draftSaved}</p>
                <p className="mt-1 text-muted-foreground">{t.nothingSent}</p>
                <Link
                  className={linkClass}
                  href={`/cases/${event.caseId}?tab=closing-report&draftId=${result.draftId}`}
                >
                  {t.draftOpen}
                  <ChevronRight className="h-4 w-4" aria-hidden />
                </Link>
              </li>
            )}
          </ul>
          <p className="text-xs text-muted-foreground">
            {t.saved} · {date(workspace.completedAt)}
          </p>
        </section>
      ) : (
        <>
          <span id="court-review-hint" className="sr-only">
            {locale === 'th' ? 'เปิดจากปุ่มตรวจรายการก่อนบันทึกในขั้นบันทึกผลนัด' : 'Use Review before recording in the outcome step.'}
          </span>
          <nav aria-label={t.title} className="grid grid-cols-3 border-b">
            {[t.stepPrep, t.stepOutcome, t.stepReview].map((label, index) => {
              const current = stage === index;
              return (
                <button
                  key={label}
                  type="button"
                  aria-current={current ? 'step' : undefined}
                  aria-describedby={index === 2 && !current ? 'court-review-hint' : undefined}
                  // Review opens only through the explicit inspect action.
                  disabled={busy || (index === 1 && future) || (index === 2 && !current)}
                  onClick={() => {
                    if (!current) go(index);
                  }}
                  className={cn(
                    '-mb-px flex min-h-11 min-w-0 items-center justify-center gap-1 border-b-2 px-0 py-2 text-center text-xs font-medium leading-tight focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-default',
                    current
                      ? 'border-primary text-primary'
                      : 'border-transparent text-muted-foreground hover:text-foreground disabled:opacity-60 disabled:hover:text-muted-foreground',
                  )}
                >
                  <span
                    aria-hidden
                    className={cn(
                      'hidden min-[375px]:flex size-5 shrink-0 items-center justify-center rounded-full border text-[11px] tabular-nums',
                      current ? 'border-primary bg-primary text-primary-foreground' : 'border-border',
                    )}
                  >
                    {index + 1}
                  </span>
                  <span className="max-w-full whitespace-nowrap">{label}</span>
                </button>
              );
            })}
          </nav>
          <h2
            ref={heading}
            tabIndex={-1}
            className={cn(
              'scroll-mt-20 text-lg font-semibold outline-none',
              stage === 1 && 'sr-only',
            )}
          >
            {sectionTitle}
          </h2>
          {stage === 0 && future && <p role="status" className="text-sm text-muted-foreground">{t.future}</p>}
          {stage === 0 &&
            (unavailableDocuments.length > 0 ||
              unavailableTasks.length > 0) && (
              <div className="rounded-lg border p-3 text-sm">
                <p>{t.unavailable}</p>
                <Button
                  variant="outline"
                  className="mt-2 min-h-11"
                  disabled={busy}
                  onClick={() =>
                    edit({
                      documents: state.documents.filter((pin) =>
                        documents.some((doc) => doc.id === pin.id),
                      ),
                      taskIds: state.taskIds.filter((id) =>
                        tasks.some((task) => task.id === id),
                      ),
                    })
                  }
                >
                  {t.removeUnavailable}
                </Button>
              </div>
            )}
          <fieldset disabled={busy} className="min-w-0 space-y-5">
            {stage === 0 && (
              <div className="grid min-w-0 gap-5 lg:grid-cols-2">
                <section className="min-w-0 space-y-4 rounded-xl border bg-card p-4 sm:p-5">
                  <div className="flex items-start justify-between gap-3">
                    <div>
                      <h3 className="font-semibold">{t.checklist}</h3>
                      <p className="mt-1 text-xs text-muted-foreground">
                        {t.checklistHelp}
                      </p>
                    </div>
                    {state.checklist.length > 0 && (
                      <span className="shrink-0 text-sm tabular-nums text-muted-foreground">
                        {checked}/{state.checklist.length} {t.done}
                      </span>
                    )}
                  </div>
                  {state.checklist.length === 0 && (
                    <div className="rounded-lg bg-muted/40 p-3">
                      <p className="text-sm text-muted-foreground">
                        {t.emptyChecklist}
                      </p>
                      <Button
                        variant="outline"
                        className="mt-3 min-h-11"
                        onClick={() =>
                          edit({
                            checklist: t.starters.map((title) => ({
                              id: crypto.randomUUID(),
                              title,
                              done: false,
                            })),
                          })
                        }
                      >
                        {t.starter}
                      </Button>
                    </div>
                  )}
                  <ul className="divide-y">
                    {state.checklist.map((item) => (
                      <li key={item.id} className="flex items-start gap-2 py-1">
                        <label className="flex min-h-11 min-w-0 flex-1 cursor-pointer items-center gap-3 py-2 text-sm">
                          <input
                            type="checkbox"
                            className="size-5 shrink-0 accent-primary"
                            checked={item.done}
                            onChange={() =>
                              edit({
                                checklist: state.checklist.map((x) =>
                                  x.id === item.id
                                    ? { ...x, done: !x.done }
                                    : x,
                                ),
                              })
                            }
                          />
                          <span
                            className={cn(
                              'break-words',
                              item.done && 'text-muted-foreground line-through',
                            )}
                          >
                            {item.title}
                          </span>
                        </label>
                        <button
                          type="button"
                          className="flex size-11 shrink-0 items-center justify-center rounded-lg text-muted-foreground hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring"
                          aria-label={`${t.remove}: ${item.title}`}
                          onClick={() =>
                            edit({
                              checklist: state.checklist.filter(
                                (x) => x.id !== item.id,
                              ),
                            })
                          }
                        >
                          <Trash2 className="size-4" />
                        </button>
                      </li>
                    ))}
                  </ul>
                  <form
                    className="flex gap-2"
                    onSubmit={(e) => {
                      e.preventDefault();
                      if (itemTitle.trim() && state.checklist.length < 50) {
                        edit({
                          checklist: [
                            ...state.checklist,
                            {
                              id: crypto.randomUUID(),
                              title: itemTitle.trim(),
                              done: false,
                            },
                          ],
                        });
                        setItemTitle('');
                      }
                    }}
                  >
                    <Input
                      className="min-h-11 min-w-0"
                      aria-label={t.newItem}
                      placeholder={t.newItem}
                      maxLength={200}
                      value={itemTitle}
                      onChange={(e) => setItemTitle(e.target.value)}
                    />
                    <Button
                      type="submit"
                      className="min-h-11 shrink-0"
                      aria-label={t.add}
                      disabled={
                        !itemTitle.trim() || state.checklist.length >= 50
                      }
                    >
                      <Plus className="size-4" />
                    </Button>
                  </form>
                  <label className="block pt-2 text-sm font-medium">
                    {t.notes}
                    <textarea
                      aria-label={t.notes}
                      className={`${inputClass} mt-2`}
                      rows={4}
                      maxLength={10000}
                      value={state.notes}
                      onChange={(e) => edit({ notes: e.target.value })}
                    />
                  </label>
                  <p className="text-xs text-muted-foreground">{t.notesHelp}</p>
                </section>
                <div className="min-w-0 space-y-5">
                  <section className="rounded-xl border bg-card p-4 sm:p-5">
                    <h3 className="font-semibold">{t.documents}</h3>
                    <p className="mt-1 text-xs text-muted-foreground">
                      {t.docHelp}
                    </p>
                    {!documents.length && (
                      <p className="mt-4 text-sm text-muted-foreground">
                        {t.noDocs}
                      </p>
                    )}
                    <ul className="mt-3 divide-y">
                      {documents.map((doc) => {
                        const pin = state.documents.find(
                          (x) => x.id === doc.id,
                        );
                        const filename =
                          (pin
                            ? doc.versions?.find(
                                (v) => v.version === pin.version,
                              )?.filename
                            : undefined) ?? doc.filename;
                        return (
                          <li key={doc.id} className="py-2">
                            <div className="flex items-start gap-2">
                              <label className="flex min-h-11 min-w-0 flex-1 cursor-pointer items-start gap-3 py-2 text-sm">
                                <input
                                  type="checkbox"
                                  className="mt-0.5 size-5 shrink-0 accent-primary"
                                  checked={!!pin}
                                  onChange={() =>
                                    edit({
                                      documents: pin
                                        ? state.documents.filter(
                                            (x) => x.id !== doc.id,
                                          )
                                        : [
                                            ...state.documents,
                                            {
                                              id: doc.id,
                                              version: doc.version,
                                            },
                                          ],
                                    })
                                  }
                                />
                                <span className="min-w-0 break-words">
                                  {filename}
                                  <span className="mt-1 block text-xs text-muted-foreground">
                                    {t.version} {pin?.version ?? doc.version}
                                    {pin && pin.version !== doc.version
                                      ? ` · ${t.newer}`
                                      : ''}
                                  </span>
                                </span>
                              </label>
                              <button
                                type="button"
                                className="flex size-11 shrink-0 items-center justify-center rounded-lg text-primary hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring"
                                disabled={!!downloading}
                                aria-label={`${t.open}: ${filename}`}
                                onClick={() =>
                                  download(doc, pin?.version ?? doc.version)
                                }
                              >
                                <Download
                                  className={cn(
                                    'size-4',
                                    downloading === doc.id && 'animate-pulse',
                                  )}
                                />
                              </button>
                            </div>
                          </li>
                        );
                      })}
                    </ul>
                    <Link
                      className={linkClass}
                      href={`/cases/${event.caseId}?tab=documents`}
                      onClick={canLeave}
                    >
                      <FileText className="size-4" />
                      {t.upload}
                    </Link>
                  </section>
                  <section className="rounded-xl border bg-card p-4 sm:p-5">
                    <h3 className="font-semibold">{t.tasks}</h3>
                    <p className="mt-1 text-xs text-muted-foreground">
                      {t.tasksHelp}
                    </p>
                    {!tasks.length && (
                      <p className="mt-4 text-sm text-muted-foreground">
                        {t.noTasks}
                      </p>
                    )}
                    <ul className="mt-3 divide-y">
                      {tasks.map((task) => (
                        <li key={task.id}>
                          <label className="flex min-h-11 cursor-pointer items-start gap-3 py-3 text-sm">
                            <input
                              type="checkbox"
                              className="mt-0.5 size-5 shrink-0 accent-primary"
                              checked={state.taskIds.includes(task.id)}
                              onChange={() =>
                                edit({
                                  taskIds: state.taskIds.includes(task.id)
                                    ? state.taskIds.filter(
                                        (id) => id !== task.id,
                                      )
                                    : [...state.taskIds, task.id],
                                })
                              }
                            />
                            <span className="min-w-0 break-words">
                              {task.title}
                              <span className="mt-1 block text-xs text-muted-foreground">
                                {task.status === TaskStatus.DONE
                                  ? <span className="inline-flex items-center gap-1"><Check className="h-3.5 w-3.5 text-success" aria-hidden />{t.done}</span>
                                  : locale === 'th'
                                    ? 'ยังไม่เสร็จ'
                                    : 'Not complete'}
                                {task.assignee
                                  ? ` · ${task.assignee.firstName} ${task.assignee.lastName}`
                                  : ''}
                              </span>
                            </span>
                          </label>
                        </li>
                      ))}
                    </ul>
                    <Link
                      href={`/cases/${event.caseId}?tab=tasks`}
                      className={linkClass}
                      onClick={canLeave}
                    >
                      {t.openTasks}
                    </Link>
                  </section>
                </div>
              </div>
            )}
            {stage === 1 && (
              <section className="space-y-5 rounded-xl border bg-card p-4 sm:p-6">
                {future && (
                  <p
                    role="status"
                    className="rounded-lg bg-muted p-3 text-sm text-muted-foreground"
                  >
                    {t.future}
                  </p>
                )}
                <label className="block text-sm font-medium">
                  {t.resultLabel}
                  <textarea
                    aria-label={t.resultLabel}
                    className={`${inputClass} mt-2`}
                    rows={5}
                    value={state.outcome}
                    maxLength={10000}
                    placeholder={t.resultHint}
                    onChange={(e) => edit({ outcome: e.target.value })}
                  />
                </label>
                {state.notes && (
                  <details className="rounded-lg bg-muted/40 p-3 text-sm">
                    <summary className="cursor-pointer py-1 font-medium">
                      {t.notes}
                    </summary>
                    <p className="mt-3 whitespace-pre-wrap break-words">
                      {state.notes}
                    </p>
                  </details>
                )}
                <div>
                <h3 className="text-sm font-semibold">{t.afterHearing}</h3>
                <div className="mt-1 divide-y">
                <Option
                  label={t.nextHearing}
                  checked={state.nextHearing}
                  onChange={() => edit({ nextHearing: !state.nextHearing })}
                >
                  <label className="block text-sm">
                    {t.nextTitle}
                    <Input
                      className="mt-1 min-h-11"
                      value={state.nextTitle}
                      maxLength={200}
                      onChange={(e) => edit({ nextTitle: e.target.value })}
                    />
                  </label>
                  <label className="block text-sm">
                    {t.nextKind}
                    <Select
                      className="mt-1 h-11 w-full rounded-md border border-input bg-background px-3 text-sm"
                      value={state.nextKind ?? ''}
                      onChange={(e) => edit({ nextKind: (e.target.value || undefined) as CourtEventKind | undefined })}
                    >
                      <option value="">—</option>
                      {Object.values(CourtEventKind).map((kind) => (
                        <option key={kind} value={kind}>{COURT_EVENT_KIND_LABELS[kind]}</option>
                      ))}
                    </Select>
                  </label>
                  <label className="block min-w-0 text-sm">
                    {t.nextAt}
                    <ThaiDateTimeInput
                      aria-label={t.nextAt}
                      className="mt-1"
                      value={
                        state.nextAt ? bangkokInputValue(state.nextAt) : ''
                      }
                      onChange={(v) =>
                        edit({
                          nextAt: v ? bangkokInputToIso(v) : '',
                        })
                      }
                    />
                  </label>
                  <p className="text-xs text-muted-foreground">{t.timezone}</p>
                </Option>
                <Option
                  label={t.followUp}
                  checked={state.followUp}
                  onChange={() => edit({ followUp: !state.followUp })}
                >
                  <label className="block text-sm">
                    {t.taskTitle}
                    <Input
                      className="mt-1 min-h-11"
                      maxLength={200}
                      value={state.taskTitle}
                      onChange={(e) => edit({ taskTitle: e.target.value })}
                    />
                  </label>
                  <label className="block text-sm">
                    {t.taskDue}
                    <ThaiDateInput
                      className="mt-1"
                      value={
                        state.taskDue
                          ? bangkokDateInputValue(state.taskDue)
                          : ''
                      }
                      onChange={(v) =>
                        edit({
                          taskDue: v ? bangkokDateInputToIso(v) : '',
                        })
                      }
                    />
                  </label>
                  <p className="text-xs text-muted-foreground">{t.taskOwner}</p>
                </Option>
                <Option
                  label={t.expense}
                  checked={state.expense}
                  onChange={() => edit({ expense: !state.expense })}
                >
                  <label className="block text-sm">
                    {t.expenseCategory}
                    <Select
                      className={`${inputClass} mt-1`}
                      value={state.expenseCategory ?? 'ค่าเดินทาง'}
                      onChange={(e) =>
                        edit({ expenseCategory: e.target.value })
                      }
                    >
                      {EXPENSE_CATEGORIES.map((category) => (
                        <option key={category} value={category}>
                          {locale === 'th' ? category : EXPENSE_CATEGORY_EN[category]}
                        </option>
                      ))}
                    </Select>
                  </label>
                  <label className="block text-sm">
                    {t.amount}
                    <MoneyInput
                      className="mt-1 min-h-11"
                      min={0.01}
                      value={state.amount}
                      onValueChange={(next) => edit({ amount: next })}
                    />
                  </label>
                  <p className="text-xs text-muted-foreground">
                    {t.expenseHelp}
                  </p>
                </Option>
                <Option
                  label={t.clientDraft}
                  checked={state.clientDraft}
                  onChange={() => edit({ clientDraft: !state.clientDraft })}
                >
                  <p className="text-sm text-muted-foreground">{t.draftHelp}</p>
                  <label className="block text-sm">
                    {t.draftRecipient}
                    <Select
                      className={`${inputClass} mt-1`}
                      value={state.draftRecipientKind ?? 'CLIENT'}
                      onChange={(e) => edit({ draftRecipientKind: e.target.value as 'CLIENT' | 'CUSTOMER', draftCustomerId: '' })}
                    >
                      <option value="CLIENT">{t.representedClient}</option>
                      {data.event.case.customers.length > 0 && <option value="CUSTOMER">{t.payer}</option>}
                    </Select>
                  </label>
                  {state.draftRecipientKind === 'CUSTOMER' && (
                    <label className="block text-sm">
                      {t.choosePayer}
                      <Select
                        className={`${inputClass} mt-1`}
                        value={state.draftCustomerId ?? ''}
                        onChange={(e) => edit({ draftCustomerId: e.target.value })}
                      >
                        <option value="">{t.choosePayer}</option>
                        {data.event.case.customers.map(({ customerId, isPrimary, customer }) => (
                          <option key={customerId} value={customerId}>
                            {customer.name}{isPrimary ? ` · ${locale === 'th' ? 'หลัก' : 'Primary'}` : ''}
                          </option>
                        ))}
                      </Select>
                    </label>
                  )}
                </Option>
                </div>
                </div>
              </section>
            )}
            {stage === 2 && (
              <section className="space-y-4 rounded-xl border bg-card p-4 sm:p-6">
                <p className="text-sm text-muted-foreground">{t.reviewHelp}</p>
                <div>
                  <h3 className="text-sm font-medium">{t.resultLabel}</h3>
                  <p className="mt-2 whitespace-pre-wrap break-words rounded-lg bg-muted/40 p-4 text-sm">
                    {state.outcome || t.emptyOutcome}
                  </p>
                </div>
                <dl className="divide-y text-sm">
                  {state.nextHearing && (
                    <ReviewRow
                      title={t.nextHearing}
                      value={`${state.nextTitle || '—'} · ${state.nextAt ? date(state.nextAt) : '—'}`}
                    />
                  )}
                  {state.followUp && (
                    <ReviewRow
                      title={t.followUp}
                      value={`${state.taskTitle || '—'}${state.taskDue ? ` · ${date(state.taskDue)}` : ''}`}
                    />
                  )}
                  {state.expense && (
                    <ReviewRow
                      title={t.expense}
                      value={`฿${state.amount || '—'} · ${t.expenseHelp}`}
                    />
                  )}
                  {state.clientDraft && (
                    <ReviewRow
                      title={t.clientDraft}
                      value={state.draftRecipientKind === 'CUSTOMER'
                        ? data.event.case.customers.find((row) => row.customerId === state.draftCustomerId)?.customer.name ?? t.choosePayer
                        : data.event.case.client?.name ?? caseClientName(data.event.case.clientName) ?? t.representedClient}
                    />
                  )}
                </dl>
                {showValidation && !valid && (
                  <p role="alert" className="text-sm text-destructive">กรุณาตรวจช่อง {missing} <button type="button" className="underline" onClick={() => go(1)}>กลับไปแก้ไข</button></p>
                )}
                {future && (
                  <p className="text-sm text-muted-foreground">{t.future}</p>
                )}
              </section>
            )}
          </fieldset>
          <details key={stage === 0 ? 'prep' : 'result'} open={stage === 0} className="rounded-lg border bg-card p-3"><summary className="disclosure cursor-pointer text-sm font-medium">{locale === 'th' ? 'เก็บไว้ดูตอนไม่มีสัญญาณ' : 'Offline use'}</summary>
            <p className="text-sm font-medium">{locale === 'th' ? 'เตรียมใช้งานเมื่อไม่มีอินเทอร์เน็ต' : 'Prepare for offline use'}</p>
            <p className="mt-1 text-xs text-muted-foreground">{locale === 'th' ? 'บันทึกแฟ้มก่อน แล้วเก็บไฟล์ที่เลือกและแบบบันทึกไว้ในเครื่อง 24 ชั่วโมง รวมไฟล์ไม่เกิน 50 MB' : 'Save first, then store selected files and notes on this device for 24 hours, up to 50 MB.'}</p>
            <div className="mt-2 flex flex-wrap gap-2"><Button type="button" variant="outline" disabled={dirty || busy || offlineBusy || conflict} className="min-h-11" onClick={async () => { if (!token || !user || !data || !state) return; setOfflineBusy(true); try { setOfflineUrl(await prepareCourtOffline(token, user, data, state, locale)); } catch(e) { setError(e instanceof Error ? e.message : t.error); } finally { setOfflineBusy(false); } }}>{offlineBusy ? (locale === 'th' ? 'กำลังเก็บไฟล์…' : 'Saving files…') : (locale === 'th' ? 'เก็บแฟ้มไว้ใช้แบบออฟไลน์' : 'Save an offline pack')}</Button>{offlineUrl && <a className={linkClass} href={offlineUrl}>{locale === 'th' ? 'เปิดแฟ้มออฟไลน์' : 'Open offline pack'}<ChevronRight className="h-4 w-4" aria-hidden /></a>}</div>
          </details>
          <footer className="sticky bottom-0 z-[45] flex flex-col gap-2 rounded-xl border bg-card p-2 shadow-sm sm:flex-row sm:items-center sm:justify-between sm:p-3">
            <p
              role="status"
              aria-live="polite"
              className="min-w-0 px-1 text-xs text-muted-foreground"
            >
              {busy
                ? t.saving
                : stage === 1 && (dirty || !workspace.updatedAt)
                  ? t.reviewSavesDraft
                  : dirty
                    ? t.unsaved
                    : workspace.updatedAt
                      ? stage === 0 ? t.saved : t.draftStatus
                      : sectionTitle}
            </p>
            <div className="flex min-w-0 gap-2 sm:shrink-0">
              {stage > 0 && (
                <Button
                  variant="outline"
                  className={footerButton}
                  disabled={busy}
                  onClick={() => go(stage - 1)}
                >
                  {t.prev}
                </Button>
              )}
              {stage === 0 && (
                <Button
                  variant="outline"
                  className={footerButton}
                  disabled={
                    busy || conflict || (!dirty && !!workspace.updatedAt)
                  }
                  onClick={() => save()}
                >
                  {t.save}
                </Button>
              )}
              {stage === 0 && future ? null : stage < 2 ? (
                <Button
                  className={footerButton}
                  disabled={busy || conflict}
                  onClick={() => save(stage + 1)}
                >
                  {stage === 0 ? t.saveNext : t.inspect}
                </Button>
              ) : (
                <Button
                  className={footerButton}
                  disabled={busy || conflict || future}
                  onClick={() => { if (!valid) { setShowValidation(true); return; } void complete(); }}
                >
                  {busy ? t.saving : t.confirm}
                </Button>
              )}
            </div>
          </footer>
        </>
      )}
    </div>
  );
}
function Option({
  label,
  checked,
  onChange,
  children,
}: {
  label: string;
  checked: boolean;
  onChange: () => void;
  children: React.ReactNode;
}) {
  return (
    <div className="py-1">
      <label className="flex min-h-11 cursor-pointer items-center gap-3 text-sm font-medium">
        <input
          type="checkbox"
          className="size-5 shrink-0 accent-primary"
          checked={checked}
          onChange={onChange}
        />
        {label}
      </label>
      {checked && <div className="mb-3 mt-1 min-w-0 space-y-3 sm:pl-8">{children}</div>}
    </div>
  );
}
function ReviewRow({ title, value }: { title: string; value: string }) {
  return (
    <div className="grid min-w-0 gap-1 py-3 sm:grid-cols-[180px_minmax(0,1fr)] sm:gap-4">
      <dt className="font-medium">{title}</dt>
      <dd className="break-words text-muted-foreground">{value}</dd>
    </div>
  );
}
