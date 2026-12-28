'use client';

import { useState, useEffect } from 'react';
import { usePathname } from 'next/navigation';
import { SamnuanSidebar } from './SamnuanSidebar';
import { TopNavbar } from './TopNavbar';
import { AIAssistantPanel } from '@/components/ai/AIAssistantPanel';
import { JevDocumentReviewQueue } from '@/components/documents/JevDocumentReviewQueue';
import { PageGuide } from '@/components/guide/PageGuide';
import { PageTour } from '@/components/onboarding/PageTour';
import { PageFeedbackBar } from '@/components/feedback-app/PageFeedbackBar';
import { AnnouncementPopup } from '@/components/announcements/AnnouncementPopup';
import { AuthUser, FirmRole } from '@lawfirm/shared';

interface AppShellProps {
  user: AuthUser;
  onLogout: () => void;
  children: React.ReactNode;
}

export function AppShell({ user, onLogout, children }: AppShellProps) {
  const [feedbackVisible, setFeedbackVisible] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const pathname = usePathname();
  const daily = pathname === '/my-day' || pathname === '/dashboard' || pathname.startsWith('/court-day/');
  const [assistantTarget, setAssistantTarget] = useState<HTMLDivElement | null>(null);

  useEffect(() => {
    setMobileNavOpen(false);
  }, [pathname]);

  // /cases/:id (and its sub-routes like /cases/:id/documents) carry a case
  // context that the AI panel's "summarize" action can skip re-selecting.
  const caseIdMatch = pathname.match(/^\/cases\/([^/]+)/);
  const activeCaseId = caseIdMatch && caseIdMatch[1] !== 'new' ? caseIdMatch[1] : undefined;
  const intakeIdMatch = pathname.match(/^\/intake\/([^/]+)/);
  const activeIntakeId = intakeIdMatch && intakeIdMatch[1] !== 'new' ? intakeIdMatch[1] : undefined;

  useEffect(() => {
    document.body.style.overflow = mobileNavOpen ? 'hidden' : '';
    return () => {
      document.body.style.overflow = '';
    };
  }, [mobileNavOpen]);

  return (
    <div className="samnuan-workspace flex h-dvh w-full overflow-hidden bg-background">
      <a href="#workspace-content" className="sr-only z-50 rounded-lg bg-card p-3 text-foreground focus:not-sr-only focus:fixed focus:left-4 focus:top-4">ข้ามไปเนื้อหา</a>
      {mobileNavOpen && (
        <button
          type="button"
          aria-label="Close menu"
          className="fixed inset-0 z-40 bg-black/40 md:hidden"
          onClick={() => setMobileNavOpen(false)}
        />
      )}

      <SamnuanSidebar
        user={user}
        mobileOpen={mobileNavOpen}
        onMobileClose={() => setMobileNavOpen(false)}
      />

      <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
        <TopNavbar
          user={user}
          onLogout={onLogout}
          searchQuery={searchQuery}
          onSearchChange={setSearchQuery}
          assistantRef={daily ? setAssistantTarget : undefined}
          onMenuClick={() => setMobileNavOpen(true)}
        />
        <main id="workspace-content" className="relative min-h-0 min-w-0 flex-1 overflow-y-auto p-4 pb-0 md:p-6 md:pb-0 lg:p-8 lg:pb-0 scrollbar-thin">
          <div className="samnuan-page">{!daily && <PageGuide pathname={pathname} />}{children}{daily && <PageGuide key={pathname} pathname={pathname} compact />}</div>
          {/* Room under the last row for the floating AI button. A spacer, not padding: padding would hold
              every sticky bottom bar 6rem above the screen edge with content showing beneath it. */}
          <div aria-hidden="true" className={feedbackVisible ? 'h-32 shrink-0' : 'h-24 shrink-0'} />
          <PageFeedbackBar pathname={pathname} userId={user.id} onVisible={setFeedbackVisible} />
        </main>
      </div>
      {pathname !== '/research' && pathname !== '/intake' && pathname !== '/intake/new' && (
        <AIAssistantPanel triggerTarget={daily ? assistantTarget : null} caseId={activeCaseId} intakeId={activeIntakeId} />
      )}
      <JevDocumentReviewQueue />
      <PageTour pathname={pathname} />
      {/* The feedback bar decides once, on entering a page, before this popup's delay. If it is up the popup
          stays away; if not, it cannot appear later in the same visit. */}
      {user.firmRole !== FirmRole.EXTERNAL && (
        <AnnouncementPopup pathname={pathname} feedbackVisible={feedbackVisible} />
      )}
    </div>
  );
}
