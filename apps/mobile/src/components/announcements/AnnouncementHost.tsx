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
  fetched: boolean;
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
    if (!home) visit.current.fetched = false;
    if (!eligible || visit.current.fetched) return;

    let active = true;
    const promptsAtEntry = promptCount();
    const timer = setTimeout(async () => {
      try {
        if (!active || !isActive() || !(await hasSeenWalkthrough())) return;
        const now = Date.now();
        const { lastFetchAt } = visit.current;
        if (!active || !isActive() || (lastFetchAt !== null && now - lastFetchAt < FETCH_INTERVAL)) return;
        visit.current = { fetched: true, lastFetchAt: now };
        const { announcement: next } = await getNextAnnouncement();
        if (!active || !isActive() || !next || promptCount() !== promptsAtEntry) return;
        if (!claimPrompt('announcement')) return;
        pendingSeen.current = next.id;
        setAnnouncement(next);
      } catch {
        // An offline or unavailable announcement never interrupts home.
      }
    }, 800);

    return () => {
      active = false;
      clearTimeout(timer);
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
