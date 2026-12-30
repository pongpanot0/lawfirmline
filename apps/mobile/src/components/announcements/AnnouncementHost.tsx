import React, { useLayoutEffect, useRef, useState } from 'react';
import { AppState } from 'react-native';
import { usePathname, useRouter, useSegments } from 'expo-router';
import { isAppPath, type AnnouncementPopupData } from '@lawfirm/shared';
import { getNextAnnouncement, markAnnouncementSeen } from '@/api/announcements';
import { useAuth } from '@/api/auth';
import { useAppLockEnabled } from '@/app-lock';
import { claimPrompt, promptCount, releasePrompt } from '@/lib/prompt-slot';
import { hasSeenWalkthrough } from '@/lib/walkthrough';
import { AnnouncementSheet } from './AnnouncementSheet';

const FETCH_INTERVAL = 10 * 60 * 1000;

export interface AnnouncementVisit {
  /** Last time the answer was used: a sheet shown, or nothing to show. A dropped answer does not count. */
  lastFetchAt: number | null;
}

/** Gates showing only. Once up, a sheet survives Control Center or a call; LockGate unmounts it on re-lock. */
const isActive = () => AppState.currentState === 'active';

export function AnnouncementHost({ visit }: { visit: React.RefObject<AnnouncementVisit> }) {
  const { user, ready } = useAuth();
  const router = useRouter();
  const path = usePathname();
  const segments = useSegments().join('/');
  // Expo Router drops the trailing index segment from the tab root.
  const home = path === '/' && (segments === '(tabs)' || segments === '(tabs)/index');
  const lockReady = useAppLockEnabled() !== null;
  const eligible = home && ready && !!user?.id && user.firmRole !== 'EXTERNAL' && lockReady;
  const [announcement, setAnnouncement] = useState<AnnouncementPopupData | null>(null);
  const pendingSeen = useRef<string | null>(null);

  useLayoutEffect(() => {
    setAnnouncement(null);
    if (!eligible) return;

    let active = true;
    let busy = false;
    let timer: ReturnType<typeof setTimeout>;
    const promptsAtEntry = promptCount();
    // One prompt per home visit, whichever came first. LockGate or leaving home ends the visit.
    const canShow = () => active && isActive() && promptCount() === promptsAtEntry;

    async function attempt() {
      const { lastFetchAt } = visit.current;
      if (busy || !canShow() || (lastFetchAt !== null && Date.now() - lastFetchAt < FETCH_INTERVAL)) return;
      busy = true;
      try {
        if (!(await hasSeenWalkthrough()) || !canShow()) return;
        const { announcement: next } = await getNextAnnouncement();
        if (next && (!canShow() || !claimPrompt('announcement'))) return;
        visit.current.lastFetchAt = Date.now();
        if (!next) return;
        pendingSeen.current = next.id;
        setAnnouncement(next);
      } catch {
        // An offline or unavailable announcement never interrupts home.
      } finally {
        busy = false;
      }
    }

    function schedule() {
      clearTimeout(timer);
      timer = setTimeout(() => void attempt(), 800);
    }
    schedule();
    // Coming back to the app retries what a call or an app switch interrupted, and lets someone
    // who never leaves home see a new announcement.
    const appState = AppState.addEventListener('change', (state) => { if (state === 'active') schedule(); });

    return () => {
      active = false;
      clearTimeout(timer);
      appState.remove();
      pendingSeen.current = null;
      releasePrompt('announcement');
    };
  }, [eligible, home, user?.id, user?.firmId, visit]);

  function close() {
    pendingSeen.current = null;
    setAnnouncement(null);
    releasePrompt('announcement');
  }

  if (!eligible || !announcement) return null;
  return (
    <AnnouncementSheet
      announcement={announcement}
      onShow={() => {
        if (pendingSeen.current !== announcement.id) return;
        pendingSeen.current = null;
        void markAnnouncementSeen(announcement.id).catch(() => undefined);
      }}
      onClose={close}
      onTry={() => {
        close();
        if (isAppPath(announcement.path)) router.push(announcement.path as never);
      }}
    />
  );
}
