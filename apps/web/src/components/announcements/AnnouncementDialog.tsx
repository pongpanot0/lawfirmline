'use client';

import { useId, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { ArrowRight, X } from 'lucide-react';
import { useDashboardT } from '@/components/landing/LocaleProvider';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { dashboardCopy } from '@/lib/i18n/dashboard';
import { cn } from '@/lib/utils';

type Props = {
  title: string;
  body: string;
  imageSrc: string | null;
} & (
  | { preview?: never; onClose: () => void; onTry: () => void }
  | { preview: 'web' | 'mobile'; onClose?: never; onTry?: never }
);

function Picture({ src, mobile }: { src: string; mobile: boolean }) {
  const [failed, setFailed] = useState(false);
  if (failed) return null;
  // eslint-disable-next-line @next/next/no-img-element
  return <img src={src} alt="" onError={() => setFailed(true)} className={cn('aspect-video w-full object-contain', mobile && 'rounded-xl')} />;
}

export function AnnouncementDialog({ title, body, imageSrc, onClose, onTry, preview }: Props) {
  const d = useDashboardT();
  const labels = preview ? dashboardCopy.th.announcement : d.announcement;
  const mobile = preview === 'mobile';
  const dialog = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const bodyId = useId();

  useLayoutEffect(() => {
    const el = dialog.current;
    if (!el) return;
    const previous = document.activeElement;
    const overflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    el.showModal();
    el.focus({ preventScroll: true });
    return () => {
      el.close();
      document.body.style.overflow = overflow;
      if (previous instanceof HTMLElement) previous.focus({ preventScroll: true });
    };
  }, [preview]);

  const action = cn('min-w-20 text-[15px] motion-reduce:transition-none',
    preview && 'max-[600px]:px-3 max-[600px]:text-sm', mobile && 'min-h-12 flex-1 rounded-[10px]');
  const content = (
    <div inert={!!preview} className={cn('relative w-full bg-card text-foreground',
      preview && 'max-w-[480px] overflow-hidden rounded-2xl shadow-[0_8px_24px_#0f2a4424,0_2px_6px_#0f2a4414]',
      mobile && 'max-w-[390px] rounded-b-none bg-white px-4 pb-8 text-[#0f2a44]')}>
      {mobile ? <div className="mx-auto my-4 h-1 w-10 rounded-full bg-[#e3e6ea]" /> : (
        <Button type="button" variant="ghost" size="icon" aria-label={labels.dismiss} onClick={onClose}
          className="absolute right-2.5 top-2.5 rounded-full bg-card shadow-card motion-reduce:transition-none max-[540px]:right-[3px] max-[540px]:top-px max-[540px]:bg-transparent max-[540px]:shadow-none">
          <X size={20} aria-hidden />
        </Button>
      )}
      {imageSrc && <Picture key={imageSrc} src={imageSrc} mobile={mobile} />}
      <div className={cn(mobile ? 'pt-4' : preview ? 'p-6 max-[600px]:p-4' : 'p-6 max-[540px]:p-5', preview && !imageSrc && '!pt-7')}>
        <Badge variant="new" className={cn('whitespace-nowrap border-0 px-[9px] py-[3px] text-[13px] font-semibold leading-[1.6]',
          mobile && 'rounded-md bg-[#fff1d1] text-[#8a5a00]')}>{labels.badge}</Badge>
        <h2 id={titleId} className={cn('mb-1 mt-2 whitespace-pre-wrap font-display text-[26px] font-semibold leading-[1.45] [overflow-wrap:anywhere] empty:hidden',
          mobile ? 'font-sans font-bold leading-9 max-[600px]:text-[23px]' : preview ? 'max-[600px]:text-[21px]' : 'max-[540px]:text-[22px]')}>
          {title}
        </h2>
        <p id={bodyId} className={cn('whitespace-pre-wrap text-balance text-base leading-[1.65] text-muted-foreground [overflow-wrap:anywhere] max-[540px]:text-[15px]',
          mobile && 'text-[15px] leading-6 text-[#5b6573]')}>{body}</p>
        <div className={cn('mt-6 flex flex-wrap justify-end gap-3 max-[540px]:mt-5', preview && 'max-[600px]:gap-2')}>
          <Button type="button" variant="ghost" className={cn(action, mobile && 'bg-[#f0f2f5]')} onClick={onClose}>{labels.close}</Button>
          <Button type="button" className={cn(action, mobile && 'bg-[#0f2a44] text-white')} onClick={onTry}>
            {labels.tryIt} <ArrowRight size={18} aria-hidden />
          </Button>
        </div>
      </div>
    </div>
  );

  if (preview) return content;
  return createPortal(
    <dialog ref={dialog} role="dialog" aria-modal="true" aria-labelledby={titleId} aria-describedby={bodyId}
      className="m-auto max-h-[94dvh] w-[480px] max-w-[calc(100%-2rem)] overflow-y-auto overscroll-contain rounded-2xl border-0 bg-card p-0 shadow-[0_8px_24px_#0f2a4424,0_2px_6px_#0f2a4414] outline-none backdrop:bg-brand-900/[.49]"
      onCancel={(event) => { event.preventDefault(); onClose(); }}
      onClick={(event) => { if (event.target === event.currentTarget) onClose(); }}
      onKeyDown={(event) => {
        if (event.key !== 'Tab') return;
        const buttons = Array.from(event.currentTarget.querySelectorAll('button'));
        const index = buttons.findIndex((button) => button === document.activeElement);
        event.preventDefault();
        if (event.shiftKey) buttons[index <= 0 ? buttons.length - 1 : index - 1].focus();
        else buttons[(index + 1) % buttons.length].focus();
      }}
    >
      {content}
    </dialog>,
    document.body,
  );
}
