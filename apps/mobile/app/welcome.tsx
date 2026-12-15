import React, { useCallback, useRef, useState } from 'react';
import { BackHandler, Platform, Pressable, ScrollView, StyleSheet, useWindowDimensions, View } from 'react-native';
import { useFocusEffect, useRouter } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import {
  Bell, CalendarDays, Camera, Check, FilePenLine, FolderOpen, Landmark, ListChecks,
  type LucideIcon, Scale, Sun, Users,
} from 'lucide-react-native';
import { Text, useDisplayPreferences } from '@/components/AppText';
import { Button } from '@/components/ui';
import { markWalkthroughSeen } from '@/lib/walkthrough';
import { colors, fonts, radius, shadow, spacing, TOUCH } from '@/theme';

// Labels inside the decorative cards keep their proportions when app text is enlarged.
function Label({ children, size = 16, muted, plain, medium }: {
  children: React.ReactNode; size?: number; muted?: boolean; plain?: boolean; medium?: boolean;
}) {
  const { scale } = useDisplayPreferences();
  return (
    <Text numberOfLines={1} allowFontScaling={false} style={{
      fontSize: size / scale, lineHeight: size * 1.5 / scale,
      color: muted ? colors.muted : colors.ink,
      fontFamily: plain || medium ? undefined : fonts.bold,
      fontWeight: medium ? '500' : undefined,
      fontVariant: ['tabular-nums'],
    }}>{children}</Text>
  );
}

function Tile({ icon: Icon, gold }: { icon: LucideIcon; gold?: boolean }) {
  return (
    <View style={[styles.tile, gold && styles.gold]}>
      <Icon size={22} strokeWidth={1.9} color={gold ? colors.accentIcon : colors.ink} />
    </View>
  );
}

function Badge({ children, done }: { children: string; done?: boolean }) {
  return (
    <View style={[styles.badge, done && styles.done]}>
      {done && <Check size={15} strokeWidth={1.9} color={colors.ink} />}
      <Label size={13} medium>{children}</Label>
    </View>
  );
}

function Today() {
  return (
    <>
      <View style={[styles.card, styles.row, styles.today]}>
        <Tile icon={Landmark} gold />
        <View style={styles.grow}>
          <Label>นัดศาลแพ่ง</Label>
          <Label size={13} plain muted>คดี <Label size={13} muted>1234/2569</Label></Label>
        </View>
        <Label>09:00</Label>
      </View>
      <View style={[styles.card, styles.row, styles.today]}>
        <Tile icon={ListChecks} />
        <View style={styles.grow}>
          <Label>ยื่นคำให้การ</Label>
          <Label size={13} plain muted>ครบกำหนดวันนี้</Label>
        </View>
        <Label>13:30</Label>
      </View>
      <View style={[styles.card, styles.row, styles.today]}>
        <Tile icon={FilePenLine} />
        <View style={styles.grow}>
          <Label>ตรวจร่างคำฟ้อง</Label>
          <Label size={13} plain muted>รออนุมัติ</Label>
        </View>
        <Label>16:00</Label>
      </View>
    </>
  );
}

function Cases() {
  return (
    <>
      <View style={[styles.card, styles.caseCard]}>
        <View style={styles.row}>
          <Tile icon={FolderOpen} gold />
          <View>
            <Label size={18}>คดี 1234/2569</Label>
            <Label size={13} plain muted>ศาลแพ่ง</Label>
          </View>
        </View>
        <View style={styles.details}>
          <Label size={14} plain>ลูกความ คุณมานี</Label>
          <Badge>อยู่ระหว่างสืบพยาน</Badge>
        </View>
      </View>
      <View style={[styles.card, styles.row]}>
        <Tile icon={Camera} />
        <View>
          <Label>แนบรูปถ่าย</Label>
          <Label size={13} plain muted>บันทึกในเอกสารคดี</Label>
        </View>
      </View>
    </>
  );
}

function Calendar() {
  return (
    <>
      <View style={[styles.card, styles.week]}>
        <View style={styles.month}><Label>ธันวาคม 2569</Label></View>
        <View style={styles.days}>
          {['จ', 'อ', 'พ', 'พฤ', 'ศ', 'ส', 'อา'].map((day, index) => (
            <View key={day} style={styles.day}>
              <Label size={13} plain muted>{day}</Label>
              <View style={[styles.date, index === 2 && styles.selected]}>
                <Label size={15}>{14 + index}</Label>
              </View>
            </View>
          ))}
        </View>
      </View>
      <View style={[styles.card, styles.row, styles.padded]}>
        <Tile icon={Bell} gold />
        <View style={styles.grow}>
          <Label>นัดศาลแพ่ง</Label>
          <Label size={13} plain muted>พรุ่งนี้ <Label size={13} muted>09:00</Label> น.</Label>
        </View>
        <Badge>เตือนล่วงหน้า</Badge>
      </View>
    </>
  );
}

function Team() {
  return (
    <>
      <View style={[styles.card, styles.padded]}>
        <View style={[styles.row, styles.assignee]}>
          <View style={[styles.tile, styles.initial, styles.gold]}><Label size={18}>ก</Label></View>
          <Label size={15}>กานต์</Label>
          <Badge>กำลังทำ</Badge>
        </View>
        <View style={styles.task}><Label>เตรียมเอกสารยื่นศาล</Label></View>
      </View>
      <View style={[styles.card, styles.padded]}>
        <View style={[styles.row, styles.assignee]}>
          <View style={[styles.tile, styles.initial]}><Label size={18}>ว</Label></View>
          <Label size={15}>วริน</Label>
          <Badge done>เสร็จแล้ว</Badge>
        </View>
        <View style={styles.task}><Label>ตรวจร่างสัญญา</Label></View>
      </View>
    </>
  );
}

export default function Welcome() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { width, height } = useWindowDimensions();
  const pager = useRef<ScrollView>(null);
  const closing = useRef(false);
  const [page, setPage] = useState(0);
  const last = page === slides.length - 1;
  const gutter = Math.max(spacing.xl, insets.left, insets.right);
  const top = Math.max(spacing.xl, insets.top);
  const bottom = Math.max(spacing.xl, insets.bottom);
  // AppStack already pads the bottom of Android screens.
  const paddingBottom = Platform.OS === 'android' ? bottom - insets.bottom : bottom;
  const heroHeight = Math.max(240, Math.min(380, height - top - bottom - 320));
  const artScale = Math.min(1, (width - 2 * gutter - spacing.xl) / 286, (heroHeight - spacing.xl) / 316);

  const finish = useCallback(async () => {
    if (closing.current) return;
    closing.current = true;
    try {
      await markWalkthroughSeen();
    } catch {
      // Storage failures must not block access to the app.
    }
    if (router.canGoBack()) router.back();
    else router.replace('/(tabs)');
  }, [router]);

  useFocusEffect(useCallback(() => {
    const back = BackHandler.addEventListener('hardwareBackPress', () => {
      void finish();
      return true;
    });
    return () => back.remove();
  }, [finish]));

  return (
    <View style={[styles.screen, { paddingTop: top, paddingBottom }]}>
      <StatusBar style="dark" />
      <View style={[styles.header, { paddingHorizontal: gutter, height: Math.max(TOUCH, 84 - top) }]}>
        {!last && (
          <Pressable accessibilityRole="button" onPress={finish} style={styles.skip}>
            <Text numberOfLines={1} style={styles.skipText}>ข้าม</Text>
          </Pressable>
        )}
      </View>
      <ScrollView ref={pager} horizontal pagingEnabled showsHorizontalScrollIndicator={false}
        style={styles.grow}
        onContentSizeChange={() => pager.current?.scrollTo({ x: page * width, animated: false })}
        onMomentumScrollEnd={({ nativeEvent }) => {
          const index = Math.round(nativeEvent.contentOffset.x / width);
          setPage(Math.max(0, Math.min(index, slides.length - 1)));
        }}>
        {slides.map(({ icon: Icon, cards: Cards, title, description }, index) => (
          <ScrollView key={title} style={{ width }} contentContainerStyle={{ paddingHorizontal: gutter }}
            showsVerticalScrollIndicator={false} alwaysBounceVertical={false}
            accessibilityElementsHidden={page !== index}
            importantForAccessibility={page === index ? 'auto' : 'no-hide-descendants'}>
            <View style={[styles.hero, { height: heroHeight }]}
              accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
              <View style={[styles.art, { transform: [{ scale: artScale }] }]}>
                <View style={styles.tab}>
                  <View style={styles.ring} />
                  <View style={[styles.ring, styles.outerRing]} />
                  <View style={styles.icon}>
                    <Icon size={38} strokeWidth={1.8} color={colors.ink} />
                  </View>
                </View>
                <View style={styles.stack}><Cards /></View>
              </View>
            </View>
            <Text accessibilityRole="header" adjustsFontSizeToFit numberOfLines={1}
              style={[styles.title, { marginTop: heroHeight < 380 ? spacing.xl : 44 }]}>{title}</Text>
            <Text style={styles.description}>{description}</Text>
          </ScrollView>
        ))}
      </ScrollView>
      <View style={{ paddingHorizontal: gutter }}>
        <View accessible accessibilityLabel={`หน้า ${page + 1} จาก ${slides.length}`} style={styles.dots}>
          {slides.map(({ title }, index) => (
            <View key={title} style={[styles.dot, index === page && styles.activeDot]} />
          ))}
        </View>
        <View style={styles.primary}>
          <Button variant="primary" singleLine title={last ? 'เริ่มใช้งาน' : 'ถัดไป'}
            // iOS fires no momentum-end for a programmatic scroll, so the page index moves here too.
            onPress={last ? finish : () => { pager.current?.scrollTo({ x: (page + 1) * width, animated: true }); setPage(page + 1); }} />
        </View>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.bg },
  grow: { flex: 1 },
  header: { alignItems: 'flex-end' },
  skip: { minWidth: TOUCH, minHeight: TOUCH, alignItems: 'flex-end', justifyContent: 'center' },
  skipText: { color: colors.muted, fontSize: 16, lineHeight: 24, fontWeight: '500' },
  hero: {
    alignItems: 'center', justifyContent: 'center', overflow: 'hidden',
    backgroundColor: colors.ink, borderRadius: radius.xl + radius.lg,
  },
  art: { alignItems: 'center', gap: 26 },
  tab: { alignItems: 'center', justifyContent: 'center' },
  ring: {
    position: 'absolute', width: 198, height: 198, borderRadius: radius.full,
    borderWidth: 1, borderColor: colors.inkRaised,
  },
  outerRing: { width: 302, height: 302, opacity: 0.55 },
  icon: {
    width: 110, height: 68, borderRadius: radius.full, backgroundColor: colors.accent,
    alignItems: 'center', justifyContent: 'center',
  },
  stack: { width: 286, height: 222, justifyContent: 'center', gap: spacing.md },
  card: {
    backgroundColor: colors.surface, borderRadius: radius.xl, ...shadow.md,
    paddingVertical: spacing.md, paddingHorizontal: spacing.lg,
  },
  row: { flexDirection: 'row', alignItems: 'center', gap: spacing.md },
  today: { height: 66, paddingVertical: 10, paddingHorizontal: 14, gap: 10 },
  tile: {
    width: 40, height: 40, borderRadius: radius.full, backgroundColor: colors.bg,
    alignItems: 'center', justifyContent: 'center',
  },
  gold: { backgroundColor: colors.accentSoft },
  caseCard: { paddingVertical: 17, paddingHorizontal: 18 },
  details: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between',
    marginTop: 13, paddingTop: spacing.md, borderTopColor: colors.line, borderTopWidth: 1,
  },
  badge: {
    flexDirection: 'row', alignItems: 'center', gap: 5, marginLeft: 'auto',
    backgroundColor: colors.accentSoft, borderRadius: radius.full,
    paddingHorizontal: 10, paddingVertical: spacing.xs,
  },
  done: { backgroundColor: colors.bg },
  week: { paddingTop: 14, paddingHorizontal: 13 },
  month: { marginLeft: 6, marginBottom: 6 },
  days: { flexDirection: 'row' },
  day: { flex: 1, alignItems: 'center', gap: 3 },
  date: { width: 32, height: 32, borderRadius: radius.full, alignItems: 'center', justifyContent: 'center' },
  selected: { backgroundColor: colors.accent },
  padded: { paddingVertical: 15 },
  assignee: { gap: 10 },
  initial: { width: 36, height: 36 },
  task: { marginTop: 9, marginLeft: 2 },
  title: { fontFamily: fonts.bold, fontSize: 26, lineHeight: 39, textAlign: 'center' },
  description: { fontSize: 17, lineHeight: 26.35, textAlign: 'center', color: colors.muted, marginTop: spacing.md },
  number: { fontFamily: fonts.bold, fontSize: 17, lineHeight: 26.35, color: colors.muted },
  dots: {
    flexDirection: 'row', justifyContent: 'center', gap: spacing.sm,
    marginTop: spacing.lg, marginBottom: spacing.xxl,
  },
  dot: { width: 8, height: 8, borderRadius: radius.full, backgroundColor: colors.line },
  activeDot: { width: 24, backgroundColor: colors.accent },
  primary: {
    minHeight: 52, justifyContent: 'center', overflow: 'hidden',
    borderRadius: radius.full, backgroundColor: colors.ink,
  },
});

const slides = [
  {
    icon: Sun, cards: Today, title: 'เปิดแอปเจองานวันนี้ทันที',
    description: 'นัดศาล งานที่ถึงกำหนด\nและเรื่องที่รอคุณตัดสินใจ รวมอยู่ในหน้าวันนี้',
  },
  {
    icon: Scale, cards: Cases, title: 'ทุกคดีอยู่ในมือถือ',
    description: 'ดูสถานะคดี ลูกความ และเอกสาร\nถ่ายรูปแนบเข้าคดีได้ทันทีที่ศาล',
  },
  {
    icon: CalendarDays, cards: Calendar, title: 'ไม่พลาดนัดศาล',
    description: 'ปฏิทินนัดของคุณและทีม\nพร้อมแจ้งเตือนก่อนถึงวันนัด',
  },
  {
    icon: Users, cards: Team, title: 'แบ่งงานแล้วรู้ว่าใครทำอะไร',
    description: <>มอบหมายงาน ติดตามความคืบหน้า{'\n'}และดูภาระงานทีมล่วงหน้า <Text style={styles.number}>7</Text> วัน</>,
  },
];
