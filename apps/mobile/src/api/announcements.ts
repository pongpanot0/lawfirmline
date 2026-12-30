import Constants from 'expo-constants';
import { Platform } from 'react-native';
import type { NextAnnouncementResponse } from '@lawfirm/shared';
import { api, API_URL } from './client';

export function getNextAnnouncement() {
  const version = encodeURIComponent(Constants.expoConfig?.version ?? '');
  return api<NextAnnouncementResponse>(`/announcements/next?platform=${Platform.OS}&appVersion=${version}`);
}

export function markAnnouncementSeen(id: string) {
  return api<void>(`/announcements/${encodeURIComponent(id)}/seen`, { method: 'POST' });
}

export function announcementImageUrl(relative: string): string {
  return `${API_URL}${relative}`;
}
