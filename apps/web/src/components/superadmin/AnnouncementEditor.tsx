'use client';

import { useEffect, useRef, useState } from 'react';
import { ArrowLeft, Info, Monitor, Pause, Save, Send, Smartphone, Trash2, Upload } from 'lucide-react';
import {
  ANNOUNCEMENT_BODY_MAX, ANNOUNCEMENT_DEFAULT_DAYS, ANNOUNCEMENT_IMAGE_MAX_BYTES,
  ANNOUNCEMENT_PATH_MAX, ANNOUNCEMENT_ROLES, ANNOUNCEMENT_TITLE_MAX, FIRM_ROLE_LABELS,
  validateAnnouncement, type AdminAnnouncement, type AnnouncementErrors, type AnnouncementInput,
} from '@lawfirm/shared';
import { AnnouncementDialog } from '@/components/announcements/AnnouncementDialog';
import { announcementSaveSteps } from '@/components/announcements/announcement-logic';
import { Button } from '@/components/ui/button';
import { DateField, TextareaField, TextField } from '@/components/ui/form-fields';
import { announcementImageUrl, api, ApiError } from '@/lib/api';
import { bangkokDateInputValue } from '@/lib/bangkok';
import { confirmDialog } from '@/lib/confirm-dialog';
import { publishActionFeedback } from '@/lib/action-feedback';
import { cn } from '@/lib/utils';

const imageTypes = ['image/png', 'image/jpeg', 'image/webp'];
const imageHint = `PNG, JPG หรือ WebP ไม่เกิน ${ANNOUNCEMENT_IMAGE_MAX_BYTES / 1024 / 1024} MB`;
const block = 'grid min-w-0 gap-[18px] p-4 min-[601px]:p-6';
const field = 'min-w-0 [&>label]:text-[15px] [&>label]:font-semibold [&>label]:leading-6 [&>p]:leading-[1.6] min-[601px]:[&>p]:text-[13px] [&>p[role=alert]]:text-sm [&>p[role=alert]]:font-medium';
const input = 'leading-6 aria-[invalid=true]:border-destructive min-[601px]:!text-[15px]';
const choice = 'inline-flex min-h-11 cursor-pointer items-center gap-2 whitespace-nowrap font-medium [&>input]:h-[19px] [&>input]:w-[19px] [&>input]:cursor-pointer [&>input]:accent-primary';
const choices = 'flex flex-wrap gap-x-3 gap-y-1 text-sm min-[601px]:gap-x-6 min-[601px]:text-[15px]';
const counter = 'absolute right-0 top-0 text-[13px] leading-6 tabular-nums text-muted-foreground';
const hint = 'block text-xs leading-[1.6] text-muted-foreground min-[601px]:text-[13px]';

function defaultEnd(day: string) {
  if (!day) return '';
  const date = new Date(`${day}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + ANNOUNCEMENT_DEFAULT_DAYS);
  return date.toISOString().slice(0, 10);
}

function initialValues(row: AdminAnnouncement | null): AnnouncementInput {
  const startsOn = row?.startsOn ?? bangkokDateInputValue(new Date());
  return {
    title: row?.title ?? '', body: row?.body ?? '',
    showWeb: row?.showWeb ?? true, showMobile: row?.showMobile ?? true,
    webPath: row?.webPath ?? null, mobilePath: row?.mobilePath ?? null, minMobileVersion: row?.minMobileVersion ?? null,
    roles: row?.roles ?? [], startsOn, endsOn: row?.endsOn ?? defaultEnd(startsOn),
    publish: !!row && row.status !== 'DRAFT',
  };
}

function confirmDiscard() {
  return confirmDialog('ทิ้งการแก้ไขที่ยังไม่ได้บันทึกใช่ไหม', { action: 'ทิ้งการแก้ไข', danger: true });
}

// The console tabs and sign-out button live outside the editor. Ask before their handlers run.
function useLeaveGuard(dirty: boolean, saving: boolean) {
  useEffect(() => {
    if (!dirty && !saving) return;
    let approved = false;
    function unload(event: BeforeUnloadEvent) {
      if (approved) return;
      event.preventDefault();
      event.returnValue = '';
    }
    async function leave(event: MouseEvent) {
      if (approved || !(event.target instanceof Element)) return;
      const target = event.target.closest<HTMLElement>('[data-superadmin-tab][aria-pressed="false"], header button, a[href]');
      if (!target || (target.matches('a') && (event.metaKey || event.ctrlKey || event.shiftKey))) return;
      event.preventDefault();
      event.stopPropagation();
      if (saving || !await confirmDiscard() || !target.isConnected) return;
      approved = true;
      target.click();
    }
    window.addEventListener('beforeunload', unload);
    document.addEventListener('click', leave, true);
    return () => {
      window.removeEventListener('beforeunload', unload);
      document.removeEventListener('click', leave, true);
    };
  }, [dirty, saving]);
}

type EditorProps = { token: string; initial: AdminAnnouncement | null; onExit: () => void };

export function AnnouncementEditor({ token, initial, onExit }: EditorProps) {
  const [saved, setSaved] = useState(initial);
  const [original] = useState(() => initialValues(initial));
  const [values, setValues] = useState(original);
  const [specific, setSpecific] = useState(original.roles.length > 0);
  const [errors, setErrors] = useState<AnnouncementErrors>({});
  const [failure, setFailure] = useState('');
  const [saving, setSaving] = useState(false);
  // undefined preserves the saved picture, null removes it.
  const [image, setImage] = useState<File | null | undefined>();
  const [imageError, setImageError] = useState(false);
  const [objectUrl, setObjectUrl] = useState<string | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const form = useRef<HTMLFormElement>(null);
  const focusError = useRef(false);
  const published = !!saved && saved.status !== 'DRAFT';
  const dirty = image !== undefined || specific !== (original.roles.length > 0) || JSON.stringify(values) !== JSON.stringify(original);
  useLeaveGuard(dirty, saving);

  useEffect(() => {
    if (!image) return;
    const url = URL.createObjectURL(image);
    setObjectUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [image]);
  const imageSrc = image ? objectUrl : image === undefined && saved?.imageUrl ? announcementImageUrl(saved.imageUrl) : null;

  useEffect(() => {
    if (saving || !focusError.current) return;
    focusError.current = false;
    form.current?.querySelector<HTMLElement>('[aria-invalid="true"], [data-failure]')?.focus();
  }, [errors, saving, failure]);

  function update(patch: Partial<AnnouncementInput>) {
    setValues({ ...values, ...patch });
    const next = { ...errors };
    for (const key of Object.keys(patch) as (keyof AnnouncementInput)[]) delete next[key];
    if ('showWeb' in patch || 'showMobile' in patch) {
      delete next.showWeb;
      delete next.showMobile;
      if (patch.showWeb === false) delete next.webPath;
      if (patch.showMobile === false) {
        delete next.mobilePath;
        delete next.minMobileVersion;
      }
    }
    setErrors(next);
    setFailure('');
  }

  function chooseImage(file?: File) {
    if (!file) return;
    const invalid = !file.size || !imageTypes.includes(file.type) || file.size > ANNOUNCEMENT_IMAGE_MAX_BYTES;
    setImageError(invalid);
    if (!invalid) setImage(file);
    setFailure('');
  }

  async function save(publish: boolean) {
    if (saving) return;
    const data: AnnouncementInput = {
      ...values, publish,
      webPath: values.showWeb ? values.webPath || null : null,
      mobilePath: values.showMobile ? values.mobilePath || null : null,
      minMobileVersion: values.showMobile ? values.minMobileVersion || null : null,
      roles: specific ? values.roles : [],
    };
    const invalid = validateAnnouncement(data);
    if (specific && !data.roles.length) invalid.roles = 'เลือกอย่างน้อยหนึ่งตำแหน่ง';
    setErrors(invalid);
    setFailure('');
    if (imageError || Object.keys(invalid).length) {
      focusError.current = true;
      return;
    }

    setSaving(true);
    let row = saved;
    let message = 'บันทึกประกาศไม่สำเร็จ ลองใหม่อีกครั้ง';
    try {
      for (const step of announcementSaveSteps(published, publish, image !== undefined)) {
        if (step === 'draft') {
          const draft = { ...data, publish: false };
          row = row ? await api.updatePlatformAnnouncement(token, row.id, draft)
            : await api.createPlatformAnnouncement(token, draft);
          // Keep the id even when the following upload or publication fails.
          setSaved(row);
        } else if (step === 'image' && row) {
          message = (published && publish ? '' : 'บันทึกข้อความแล้ว แต่') +
            (image ? 'อัปโหลดรูปไม่สำเร็จ ลองใหม่อีกครั้ง' : 'ลบรูปไม่สำเร็จ ลองใหม่อีกครั้ง');
          row = image ? await api.uploadPlatformAnnouncementImage(token, row.id, image)
            : await api.deletePlatformAnnouncementImage(token, row.id);
          setSaved(row);
          setImage(undefined);
        } else if (step === 'publish' && row) {
          message = published
            ? (image !== undefined ? 'แก้ไขรูปแล้ว แต่' : '') + 'บันทึกการแก้ไขไม่สำเร็จ ลองใหม่อีกครั้ง'
            : 'บันทึกร่างแล้ว แต่เผยแพร่ไม่สำเร็จ ลองใหม่อีกครั้ง';
          await api.updatePlatformAnnouncement(token, row.id, data);
        }
      }
      publishActionFeedback('success', publish ? (published ? 'บันทึกการแก้ไขแล้ว' : 'เผยแพร่ประกาศแล้ว') : 'บันทึกร่างแล้ว');
      onExit();
    } catch (error) {
      const fields = error instanceof ApiError ? (error.body as { errors?: AnnouncementErrors } | undefined)?.errors : undefined;
      setErrors(fields ?? {});
      setFailure(message);
      focusError.current = true;
    } finally {
      setSaving(false);
    }
  }

  async function remove() {
    if (!saved || saving || !await confirmDialog('ลบประกาศนี้ถาวรใช่ไหม ลบแล้วเอากลับมาไม่ได้', { action: 'ลบประกาศ', danger: true })) return;
    setSaving(true);
    try {
      await api.deletePlatformAnnouncement(token, saved.id);
      publishActionFeedback('success', 'ลบประกาศแล้ว');
      onExit();
    } catch {
      setFailure('ลบประกาศไม่สำเร็จ ลองใหม่อีกครั้ง');
      focusError.current = true;
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="text-[15px] leading-[1.6] max-[1021px]:mx-auto max-[1021px]:max-w-[720px]">
      <div className="mb-4 flex items-center gap-3 min-[601px]:mb-5">
        <Button type="button" variant="outline" size="icon" className="p-0" aria-label="กลับไปหน้าประกาศ" disabled={saving}
          onClick={async () => { if (!dirty || await confirmDiscard()) onExit(); }}>
          <ArrowLeft size={20} aria-hidden />
        </Button>
        <h1 className="font-display text-[25px] font-semibold leading-[1.45] sm:text-[30px]">{saved ? 'แก้ไขประกาศ' : 'เขียนประกาศ'}</h1>
      </div>
      <div className="grid grid-cols-1 items-start gap-4 min-[601px]:gap-6 min-[1021px]:grid-cols-[minmax(0,1fr)_minmax(440px,.88fr)]">
        <form ref={form} noValidate aria-busy={saving} onSubmit={(e) => { e.preventDefault(); void save(published); }}
          className="min-w-0 rounded-xl border bg-card shadow-card">
          <fieldset disabled={saving} className="min-w-0 divide-y">
            <section className={block}>
              <div className="grid min-w-0 gap-1.5">
                <label htmlFor="announcement-image" className="font-semibold">
                  รูปภาพ <small className="text-muted-foreground">(ไม่บังคับ)</small>
                </label>
                <div className="flex flex-wrap items-center gap-2 min-[601px]:gap-3">
                  {imageSrc && (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img key={imageSrc} src={imageSrc} alt="" className="aspect-video w-[100px] rounded-lg object-contain min-[601px]:w-32"
                      onError={(e) => { e.currentTarget.hidden = true; }} />
                  )}
                  <input ref={fileInput} type="file" id="announcement-image" hidden accept={imageTypes.join(',')}
                    onChange={(e) => { chooseImage(e.target.files?.[0]); e.target.value = ''; }} />
                  <Button type="button" variant="outline" onClick={() => fileInput.current?.click()}
                    aria-invalid={imageError} aria-describedby="announcement-image-hint">
                    <Upload size={17} aria-hidden />{imageSrc ? 'เปลี่ยนรูป' : 'เลือกรูป'}
                  </Button>
                  {(imageSrc || imageError) && (
                    <Button type="button" variant="ghost" size="icon" aria-label={imageError ? 'ยกเลิกการเลือกรูป' : 'ลบรูปภาพ'}
                      className="p-0 text-muted-foreground" onClick={() => {
                        if (!imageError) setImage(saved?.imageUrl ? null : undefined);
                        setImageError(false);
                        setFailure('');
                      }}>
                      <Trash2 size={17} aria-hidden />
                    </Button>
                  )}
                </div>
                <p id="announcement-image-hint" role={imageError ? 'alert' : undefined}
                  className={imageError ? 'text-sm font-medium text-destructive' : hint}>{imageHint}</p>
              </div>
              <div className="relative min-w-0">
                <span id="announcement-title-count" className={counter}>{values.title.length} / {ANNOUNCEMENT_TITLE_MAX}</span>
                <TextField label="ชื่อประกาศ" containerClassName={field} className={input} value={values.title}
                  maxLength={ANNOUNCEMENT_TITLE_MAX} onChange={(e) => update({ title: e.target.value })} error={errors.title}
                  aria-describedby="announcement-title-count" hint={`บอกว่าทำอะไรได้ ไม่เกิน ${ANNOUNCEMENT_TITLE_MAX} ตัวอักษร`} />
              </div>
              <div className="relative min-w-0">
                <span id="announcement-body-count" className={counter}>{values.body.length} / {ANNOUNCEMENT_BODY_MAX}</span>
                <TextareaField label="รายละเอียด" containerClassName={field} className={cn(input, 'min-h-[88px] resize-y')} rows={2}
                  value={values.body} maxLength={ANNOUNCEMENT_BODY_MAX} onChange={(e) => update({ body: e.target.value })} error={errors.body}
                  aria-describedby="announcement-body-count" hint={`บอกประโยชน์ 1–2 บรรทัด ไม่เกิน ${ANNOUNCEMENT_BODY_MAX} ตัวอักษร`} />
              </div>
            </section>

            <section className={block}>
              <div role="group" aria-labelledby="announcement-platforms">
                <h2 className="text-lg font-semibold" id="announcement-platforms">แสดงที่ไหน</h2>
                <div className="mt-2.5 flex gap-3">
                  {([['showWeb', Monitor, 'เว็บ'], ['showMobile', Smartphone, 'มือถือ']] as const).map(([key, Icon, label]) => (
                    <label key={key} className={cn(choice, 'flex-1 rounded-lg border border-input px-3 py-2 min-[601px]:w-[132px] min-[601px]:flex-none',
                      values[key] && 'border-primary bg-accent', errors[key] && 'border-destructive')}>
                      <Icon size={18} aria-hidden />{label}
                      <input type="checkbox" className="ml-auto" checked={values[key]} onChange={(e) => update({ [key]: e.target.checked })}
                        aria-invalid={!!errors[key]} aria-describedby={errors[key] ? 'announcement-platform-error' : undefined} />
                    </label>
                  ))}
                </div>
                {(errors.showWeb || errors.showMobile) && (
                  <p id="announcement-platform-error" role="alert" className="mt-1 text-sm text-destructive">{errors.showWeb || errors.showMobile}</p>
                )}
              </div>
              {values.showWeb && (
                <TextField label="หน้าที่เปิดบนเว็บ" hint="เปิดเมื่อกด “ลองใช้เลย” บนเว็บ" placeholder="/cases/import"
                  className={input} containerClassName={field} value={values.webPath ?? ''} maxLength={ANNOUNCEMENT_PATH_MAX}
                  onChange={(e) => update({ webPath: e.target.value })} error={errors.webPath} />
              )}
              {values.showMobile && (
                <>
                  <div className="grid items-start gap-3 min-[601px]:grid-cols-2 min-[601px]:gap-4">
                    <TextField label="หน้าที่เปิดบนมือถือ" hint="เปิดเมื่อกด “ลองใช้เลย” บนมือถือ" placeholder="/team-week"
                      className={input} containerClassName={field} value={values.mobilePath ?? ''} maxLength={ANNOUNCEMENT_PATH_MAX}
                      onChange={(e) => update({ mobilePath: e.target.value })} error={errors.mobilePath} />
                    <TextField label="แอปรุ่นขั้นต่ำ" hint="แอปที่เก่ากว่านี้จะไม่เห็นประกาศ" className={input} containerClassName={field}
                      value={values.minMobileVersion ?? ''} onChange={(e) => update({ minMobileVersion: e.target.value })} error={errors.minMobileVersion} />
                  </div>
                  <div className="flex items-start gap-2 rounded-lg bg-accent p-3 text-sm leading-[1.6]">
                    <Info className="mt-0.5 shrink-0" size={18} aria-hidden />
                    อย่าใส่ราคาหรือชวนต่ออายุในประกาศบนมือถือ เพราะผิดกฎ App Store
                  </div>
                </>
              )}
            </section>

            <section className={block}>
              <div role="group" aria-labelledby="announcement-audience" aria-describedby="announcement-audience-hint">
                <h2 id="announcement-audience" className="text-lg font-semibold">ใครเห็นบ้าง</h2>
                <div className={choices}>
                  <label className={choice}>
                    <input type="radio" name="audience" checked={!specific} onChange={() => { setSpecific(false); update({ roles: [] }); }} />
                    ทุกคนในสำนักงาน
                  </label>
                  <label className={choice}>
                    <input type="radio" name="audience" checked={specific} onChange={() => setSpecific(true)} />
                    เลือกตำแหน่ง
                  </label>
                </div>
                {specific && (
                  <div className={choices}>
                    {ANNOUNCEMENT_ROLES.map((role) => (
                      <label key={role} className={choice}>
                        <input type="checkbox" checked={values.roles.includes(role)} aria-invalid={!!errors.roles}
                          aria-describedby={errors.roles ? 'announcement-roles-error' : undefined}
                          onChange={(e) => update({ roles: e.target.checked ? [...values.roles, role] : values.roles.filter((r) => r !== role) })} />
                        {FIRM_ROLE_LABELS[role].th}
                      </label>
                    ))}
                  </div>
                )}
                {errors.roles && <p id="announcement-roles-error" role="alert" className="text-sm text-destructive">{errors.roles}</p>}
                <small id="announcement-audience-hint" className="mt-1 block text-[13px] text-muted-foreground">ผู้รับงานภายนอกจะไม่เห็นประกาศ</small>
              </div>
              <div className="mt-3 grid grid-cols-2 items-start gap-3 border-t pt-5 min-[601px]:gap-4">
                <DateField label="วันเริ่ม" hint="เริ่มแสดงประกาศ" className="gap-1 whitespace-nowrap px-2 text-sm min-[601px]:px-3" containerClassName={field}
                  value={values.startsOn} error={errors.startsOn} onChange={(e) => {
                    const startsOn = e.target.value;
                    const moveEnd = startsOn && (values.endsOn === defaultEnd(values.startsOn) || values.endsOn < startsOn);
                    update({ startsOn, endsOn: moveEnd ? defaultEnd(startsOn) : values.endsOn });
                  }} />
                <DateField label="วันสิ้นสุด" hint="วันสุดท้ายที่แสดง" className="gap-1 whitespace-nowrap px-2 text-sm min-[601px]:px-3" containerClassName={field}
                  min={values.startsOn} value={values.endsOn} onChange={(e) => update({ endsOn: e.target.value })} error={errors.endsOn} />
              </div>
            </section>

            <section className={block}>
              {(failure || errors.publish) && (
                <p role="alert" tabIndex={-1} data-failure className="text-sm font-medium text-destructive">{errors.publish || failure}</p>
              )}
              {published ? (
                <Button type="submit" disabled={saving} className="text-[15px]"><Save size={17} aria-hidden />บันทึกการแก้ไข</Button>
              ) : (
                <div className="grid grid-cols-2 items-start gap-3 text-center">
                  <div>
                    <Button type="submit" disabled={saving} className="w-full text-[15px]" variant="outline" aria-describedby="announcement-save">
                      <Save size={17} aria-hidden />บันทึกร่าง
                    </Button>
                    <small id="announcement-save" className={cn(hint, 'mt-1.5 text-balance')}>เก็บไว้ก่อน ผู้ใช้ยังไม่เห็น</small>
                  </div>
                  <div>
                    <Button type="button" disabled={saving} className="w-full text-[15px]" onClick={() => save(true)} aria-describedby="announcement-publish">
                      <Send size={17} aria-hidden />เผยแพร่
                    </Button>
                    <small id="announcement-publish" className={cn(hint, 'mt-1.5 text-balance')}>ขึ้นให้ผู้ใช้เห็นตามวันเริ่ม</small>
                  </div>
                </div>
              )}
              {saved && (
                <div className="flex flex-wrap items-start justify-between gap-3 border-t pt-4">
                  {published && (
                    <div>
                      <Button type="button" variant="outline" disabled={saving} onClick={() => save(false)} aria-describedby="announcement-stop">
                        <Pause size={17} aria-hidden />หยุดแสดง
                      </Button>
                      <small id="announcement-stop" className={cn(hint, 'mt-1.5')}>เอาลงทันที แล้วเก็บเป็นร่าง</small>
                    </div>
                  )}
                  <Button type="button" variant="outline" disabled={saving} onClick={remove}
                    className="ml-auto border-destructive text-destructive hover:bg-destructive/10 hover:text-destructive">
                    <Trash2 size={17} aria-hidden />ลบประกาศ
                  </Button>
                </div>
              )}
            </section>
          </fieldset>
        </form>
        <Preview disabled={saving} title={values.title} body={values.body} imageSrc={imageSrc} mobileOnly={!original.showWeb && original.showMobile} />
      </div>
    </div>
  );
}

function Preview({ title, body, imageSrc, mobileOnly, disabled }: {
  title: string; body: string; imageSrc: string | null; mobileOnly: boolean; disabled: boolean;
}) {
  const [mobile, setMobile] = useState(mobileOnly);
  return (
    <aside className="min-w-0 overflow-hidden rounded-xl border bg-card shadow-card min-[1021px]:sticky min-[1021px]:top-4">
      <div className="flex flex-wrap items-center justify-between gap-1.5 p-3 min-[601px]:px-5">
        <h2 className="text-base font-semibold min-[601px]:text-lg">ตัวอย่างประกาศ</h2>
        <div className="flex gap-[3px] rounded-[10px] bg-muted p-[3px]" role="group" aria-label="ตัวอย่างประกาศ">
          {([['เว็บ', Monitor, false], ['มือถือ', Smartphone, true]] as const).map(([label, Icon, phone]) => (
            <Button key={label} type="button" disabled={disabled} variant="ghost" aria-pressed={mobile === phone} onClick={() => setMobile(phone)}
              className="gap-1.5 px-2.5 py-1.5 aria-pressed:bg-card aria-pressed:shadow-[0_1px_4px_#142e4324] min-[601px]:px-3.5">
              <Icon size={16} aria-hidden />{label}
            </Button>
          ))}
        </div>
      </div>
      <div className={cn('flex justify-center min-[601px]:min-h-[480px]',
        mobile ? 'items-end bg-[#8d9fae] pt-8 min-[601px]:px-3 min-[601px]:pt-14'
          : 'items-center bg-[#a2acb3] px-3 py-5 min-[601px]:px-6 min-[601px]:py-9')}>
        <AnnouncementDialog preview={mobile ? 'mobile' : 'web'} title={title} body={body} imageSrc={imageSrc} />
      </div>
    </aside>
  );
}
