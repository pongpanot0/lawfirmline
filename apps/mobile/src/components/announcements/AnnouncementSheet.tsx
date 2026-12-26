import React, { useState } from 'react';
import { Image, Modal, Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { ArrowRight } from 'lucide-react-native';
import type { AnnouncementPopupData } from '@lawfirm/shared';
import { announcementImageUrl } from '@/api/announcements';
import { Text } from '@/components/AppText';
import { Button } from '@/components/ui';
import { colors, radius, shadow, spacing, typeScale } from '@/theme';

export function AnnouncementSheet({ announcement, onShow, onClose, onTry }: {
  announcement: AnnouncementPopupData;
  onShow: () => void;
  onClose: () => void;
  onTry: () => void;
}) {
  const insets = useSafeAreaInsets();
  const [imageFailed, setImageFailed] = useState(false);

  return (
    <Modal transparent animationType="slide" onShow={onShow} onRequestClose={onClose}>
      <View style={styles.backdrop}>
        <Pressable accessible={false} style={StyleSheet.absoluteFill} onPress={onClose} />
        <View accessibilityViewIsModal onAccessibilityEscape={onClose}
          style={[styles.sheet, { paddingBottom: Math.max(insets.bottom, spacing.xxl) }]}>
          <ScrollView bounces={false}>
            <View style={styles.handle} />
            {announcement.imageUrl && !imageFailed ? (
              <Image accessible={false} resizeMode="contain" style={styles.image}
                source={{ uri: announcementImageUrl(announcement.imageUrl) }}
                onError={() => setImageFailed(true)} />
            ) : null}
            <View style={styles.tag}><Text style={styles.tagText}>ใหม่</Text></View>
            <Text accessibilityRole="header" style={styles.title}>{announcement.title}</Text>
            <Text style={styles.body}>{announcement.body}</Text>
            <View style={styles.actions}>
              <View style={styles.action}>
                <Button title="ปิด" variant="tonal" singleLine onPress={onClose} />
              </View>
              <View style={[styles.action, styles.trailingIcon]}>
                <Button title="ลองใช้เลย" icon={ArrowRight} singleLine onPress={onTry} />
              </View>
            </View>
          </ScrollView>
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: { flex: 1, justifyContent: 'flex-end', alignItems: 'center', backgroundColor: colors.scrim },
  sheet: {
    width: '100%', maxWidth: 520, maxHeight: '90%', backgroundColor: colors.surface,
    borderTopLeftRadius: radius.xl, borderTopRightRadius: radius.xl, paddingHorizontal: spacing.lg, ...shadow.lg,
  },
  handle: { width: 40, height: 4, borderRadius: radius.full, backgroundColor: colors.line, alignSelf: 'center', margin: spacing.lg },
  image: { width: '100%', aspectRatio: 16 / 9, borderRadius: radius.lg, marginBottom: spacing.lg },
  tag: {
    alignSelf: 'flex-start', borderRadius: radius.sm, backgroundColor: colors.accentSoft,
    paddingHorizontal: 9, paddingVertical: 3,
  },
  tagText: { ...typeScale.meta, lineHeight: 21, color: colors.accentInk, fontWeight: '600' },
  title: { ...typeScale.display, color: colors.ink, marginTop: spacing.sm, marginBottom: spacing.xs },
  body: { ...typeScale.body, color: colors.muted },
  actions: { flexDirection: 'row', gap: spacing.md, marginTop: spacing.lg + spacing.xs },
  action: { flex: 1 },
  // Keep the shared Button's icon on the right of this label only.
  trailingIcon: { direction: 'rtl' },
});
