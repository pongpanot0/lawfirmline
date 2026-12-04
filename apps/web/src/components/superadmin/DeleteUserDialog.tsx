'use client';

import { useEffect, useId, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { AlertTriangle } from 'lucide-react';
import { FIRM_ROLE_LABELS, type FirmRole } from '@lawfirm/shared';
import { Button } from '@/components/ui/button';
import { TextField } from '@/components/ui/form-fields';
import { Skeleton } from '@/components/ui/misc';
import { api, ApiError, type PlatformFirmMember, type PlatformUserDeletionResult } from '@/lib/api';

const roleLabel = (role: string) => FIRM_ROLE_LABELS[role as FirmRole]?.th ?? role;

const USER_BLOCKER_LABELS = {
  SELF: 'ลบบัญชีของตัวเองไม่ได้',
  PLATFORM_ADMIN: 'ลบบัญชีผู้ดูแลระบบไม่ได้',
};

function normalizeEmail(email: string) {
  return email.trim().toLowerCase();
}

export function DeleteUserDialog({ token, member, onClose, onDeleted }: {
  token: string;
  member: PlatformFirmMember;
  onClose: () => void;
  onDeleted: (result: PlatformUserDeletionResult) => void;
}) {
  return (
    <DeletionDialog
      token={token}
      targetId={member.id}
      initialTitle={`ลบบัญชี ${member.email}`}
      loadPreview={api.getPlatformUserDeletionPreview}
      deleteTarget={api.deletePlatformUser}
      onClose={onClose}
      onDeleted={onDeleted}
      describe={(preview) => {
        const { user, memberships, blockers, ownerlessFirms, workRecords, mode } = preview;
        const anonymize = mode === 'ANONYMIZE';
        const title = `${anonymize ? 'ล้างข้อมูลส่วนตัวของ' : 'ลบบัญชี'} ${user.email}`;
        if (blockers.length) {
          return { title, details: <DeletionBlockers messages={blockers.map(({ code }) => USER_BLOCKER_LABELS[code])} /> };
        }
        return {
          title,
          description: anonymize
            ? `บัญชีนี้มีงานในระบบ ${workRecords.toLocaleString('th-TH')} รายการ (คดี งาน และเวลาทำงาน) จึงลบถาวรไม่ได้ ระบบจะลบชื่อ อีเมล และรหัสผ่าน นำออกจากทุกสำนักงาน และออกจากระบบทุกเครื่อง คดีและงานยังอยู่ครบ โดยแสดงชื่อเป็น “ผู้ใช้ที่ถูกลบ”`
            : 'บัญชีนี้ยังไม่มีงานในระบบ จะถูกลบถาวรและกู้คืนไม่ได้',
          details: (
            <>
              {ownerlessFirms.map(({ firmId, firmName }) => (
                <p key={firmId} className="rounded-lg border border-warning/35 bg-warning/[.075] p-3 text-sm text-warning [overflow-wrap:anywhere]">
                  {firmName} จะไม่เหลือเจ้าของสำนักงาน
                </p>
              ))}
              <div className="rounded-lg bg-muted p-3 text-sm [overflow-wrap:anywhere]">
                <p className="font-semibold">เป็นสมาชิกของ</p>
                <ul className="mt-1 grid gap-1" role="list">
                  {memberships.map(({ firmId, firmName, role }) => (
                    <li key={firmId}>{firmName} · {roleLabel(role)}</li>
                  ))}
                </ul>
              </div>
            </>
          ),
          confirmation: {
            label: 'พิมพ์อีเมลนี้เพื่อยืนยัน',
            expected: user.email,
            action: anonymize ? 'ล้างข้อมูลและลบบัญชี' : 'ลบบัญชีถาวร',
            normalize: normalizeEmail,
          },
        };
      }}
    />
  );
}

export function DeletionBlockers({ messages }: { messages: string[] }) {
  return (
    <div className="rounded-lg border border-destructive/35 bg-destructive/[.065] p-3 text-sm text-destructive">
      <p className="font-semibold">ยังลบไม่ได้</p>
      <ul className="mt-1 grid list-disc gap-1 pl-[19px]">
        {messages.map((message) => <li key={message}>{message}</li>)}
      </ul>
    </div>
  );
}

type DeletionDetails = {
  title: string;
  description?: string;
  details: ReactNode;
  confirmation?: {
    label: string;
    expected: string;
    action: string;
    normalize?: (value: string) => string;
  };
};

export function DeletionDialog<Preview, Result>({
  token, targetId, initialTitle, loadPreview, deleteTarget, describe, onClose, onDeleted,
}: {
  token: string;
  targetId: string;
  initialTitle: string;
  loadPreview: (token: string, id: string) => Promise<Preview>;
  deleteTarget: (token: string, id: string, confirmation: string) => Promise<Result>;
  describe: (preview: Preview) => DeletionDetails;
  onClose: () => void;
  onDeleted: (result: Result) => void;
}) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);
  const titleId = useId();
  const descriptionId = useId();
  const [request, setRequest] = useState(0);
  const [preview, setPreview] = useState<Preview>();
  const [loadFailed, setLoadFailed] = useState(false);
  const [typed, setTyped] = useState('');
  const [sending, setSending] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    dialog.showModal();
    closeRef.current?.focus({ preventScroll: true });

    // The drawer listens on window. Let the native dialog handle Tab and Escape.
    const stopDrawerKeys = (event: KeyboardEvent) => {
      if (dialog.open && (event.key === 'Tab' || event.key === 'Escape')) event.stopPropagation();
    };
    document.addEventListener('keydown', stopDrawerKeys);
    return () => {
      document.removeEventListener('keydown', stopDrawerKeys);
      dialog.close();
    };
  }, []);

  useEffect(() => {
    let active = true;
    loadPreview(token, targetId)
      .then((result) => { if (active) setPreview(result); })
      .catch(() => { if (active) setLoadFailed(true); });
    return () => { active = false; };
  }, [loadPreview, request, targetId, token]);

  const content = preview === undefined ? undefined : describe(preview);
  const confirmation = content?.confirmation;
  const normalize = confirmation?.normalize;
  const matches = confirmation && (normalize
    ? normalize(typed) === normalize(confirmation.expected)
    : typed === confirmation.expected);

  const cancel = () => {
    if (sending) return;
    dialogRef.current?.close();
    onClose();
  };

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!matches || sending) return;
    setSending(true);
    setError('');

    let result: Result;
    try {
      result = await deleteTarget(token, targetId, typed);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'ลบไม่สำเร็จ ลองใหม่อีกครั้ง');
      setSending(false);
      return;
    }

    dialogRef.current?.close();
    onDeleted(result);
  };

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby={titleId}
      aria-describedby={content?.description ? descriptionId : undefined}
      onCancel={(event) => { event.preventDefault(); cancel(); }}
      className="m-auto max-h-[calc(100dvh-24px)] w-[min(92vw,28rem)] max-w-none overflow-auto rounded-xl border bg-card p-0 text-foreground shadow-xl backdrop:bg-black/40"
    >
      <form onSubmit={submit} className="grid gap-4 p-5">
        <header className="flex items-start gap-3">
          <AlertTriangle aria-hidden="true" className="mt-0.5 h-5 w-5 shrink-0 text-destructive" />
          <div className="min-w-0">
            <h2 id={titleId} className="text-base font-semibold [overflow-wrap:anywhere]">{content?.title ?? initialTitle}</h2>
            {content?.description && (
              <p id={descriptionId} className="mt-2 text-pretty text-sm text-muted-foreground [overflow-wrap:anywhere]">{content.description}</p>
            )}
          </div>
        </header>
        {content ? content.details : loadFailed ? (
          <div className="space-y-2">
            <p role="alert" className="text-sm text-destructive">โหลดข้อมูลไม่สำเร็จ ลองใหม่อีกครั้ง</p>
            <Button type="button" variant="outline" size="sm" className="shrink-0 whitespace-nowrap" onClick={() => {
              closeRef.current?.focus();
              setLoadFailed(false);
              setRequest((previous) => previous + 1);
            }}>ลองใหม่</Button>
          </div>
        ) : (
          <div role="status" aria-label="กำลังโหลดข้อมูล" className="space-y-2">
            <Skeleton className="h-16 w-full rounded-lg" />
            <Skeleton className="h-11 w-full rounded-lg" />
          </div>
        )}
        {confirmation && (
          <TextField
            label={confirmation.label}
            placeholder={confirmation.expected}
            value={typed}
            onChange={(event) => { setTyped(event.target.value); setError(''); }}
            autoComplete="off"
            autoCapitalize="none"
            spellCheck={false}
            readOnly={sending}
            error={error}
          />
        )}
        <div className="flex flex-wrap justify-end gap-2 max-[479px]:grid max-[479px]:grid-cols-1">
          <Button ref={closeRef} type="button" variant="outline" className="shrink-0 whitespace-nowrap focus-visible:ring-offset-card" disabled={sending} onClick={cancel}>
            {confirmation ? 'ยกเลิก' : 'ปิด'}
          </Button>
          {confirmation && (
            <Button
              type="submit"
              variant="destructive"
              disabled={!matches || sending}
              className="shrink-0 whitespace-nowrap focus-visible:ring-offset-card disabled:bg-muted disabled:text-muted-foreground disabled:opacity-100"
            >
              {sending ? 'กำลังลบ…' : confirmation.action}
            </Button>
          )}
        </div>
      </form>
    </dialog>
  );
}
