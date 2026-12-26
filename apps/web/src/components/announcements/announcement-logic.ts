export function isAnnouncementHome(pathname: string): boolean {
  return pathname === '/dashboard' || pathname === '/my-day';
}

export function canShowAnnouncement({ onHome, feedbackVisible, dialogOpen, editing }: {
  onHome: boolean;
  feedbackVisible: boolean;
  dialogOpen: boolean;
  editing: boolean;
}): boolean {
  return onHome && !feedbackVisible && !dialogOpen && !editing;
}

/** Never publish a new draft before its picture, or interrupt an already published run. */
export function announcementSaveSteps(published: boolean, publish: boolean, imageChanged: boolean) {
  const steps: ('draft' | 'image' | 'publish')[] = [];
  if (!published || !publish) steps.push('draft');
  if (imageChanged) steps.push('image');
  if (publish) steps.push('publish');
  return steps;
}
