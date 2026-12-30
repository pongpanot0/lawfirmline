'use client';

import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { isAppPath, type AnnouncementPopupData } from '@lawfirm/shared';
import { announcementImageUrl, api } from '@/lib/api';
import { getStoredToken, useAuth } from '@/lib/auth';
import { AnnouncementDialog } from './AnnouncementDialog';
import { canShowAnnouncement, isAnnouncementHome } from './announcement-logic';

export function AnnouncementPopup({ pathname, feedbackVisible }: { pathname: string; feedbackVisible: boolean }) {
  const { user, token } = useAuth();
  if (!user || !token || !isAnnouncementHome(pathname)) return null;

  // A change of page or identity discards the entire visit, including a pending response.
  return <HomeVisit key={`${pathname}:${user.firmId}:${user.id}`} pathname={pathname} token={token} feedbackVisible={feedbackVisible} />;
}

function HomeVisit({ pathname, token, feedbackVisible }: { pathname: string; token: string; feedbackVisible: boolean }) {
  const router = useRouter();
  const [announcement, setAnnouncement] = useState<AnnouncementPopupData | null>(null);
  const current = useRef({ feedbackVisible, token });
  useLayoutEffect(() => {
    current.current = { feedbackVisible, token };
  }, [feedbackVisible, token]);

  useLayoutEffect(() => {
    let active = true;
    function ready() {
      const focus = document.activeElement;
      return active && getStoredToken() === current.current.token && canShowAnnouncement({
        onHome: isAnnouncementHome(pathname) && window.location.pathname === pathname,
        feedbackVisible: current.current.feedbackVisible,
        dialogOpen: !!document.querySelector('[role="dialog"], dialog[open]'),
        editing: !!focus?.matches('input, textarea, select') || (focus instanceof HTMLElement && focus.isContentEditable),
      });
    }

    const timer = window.setTimeout(async () => {
      try {
        if (!ready()) return;
        const { announcement: next } = await api.getNextAnnouncement(current.current.token);
        if (next && ready()) setAnnouncement(next);
      } catch {
        // Optional prompt. Leave this visit quiet even if the request fails.
      }
    }, 1200);
    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [pathname]);

  // Record only a committed dialog. A token refresh must not restart the visit or resend seen.
  // If recording fails, keep it open: vanishing mid-read is worse than showing it again later.
  useEffect(() => {
    if (!announcement) return;
    void api.markAnnouncementSeen(current.current.token, announcement.id).catch(() => undefined);
  }, [announcement]);

  if (!announcement) return null;
  return (
    <AnnouncementDialog
      title={announcement.title}
      body={announcement.body}
      imageSrc={announcement.imageUrl ? announcementImageUrl(announcement.imageUrl) : null}
      onClose={() => setAnnouncement(null)}
      onTry={() => {
        setAnnouncement(null);
        if (typeof announcement.path === 'string' && isAppPath(announcement.path)) router.push(announcement.path);
      }}
    />
  );
}
