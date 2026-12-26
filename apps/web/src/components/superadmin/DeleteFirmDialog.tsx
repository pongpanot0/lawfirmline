'use client';

import { DeletionBlockers, DeletionDialog } from './DeleteUserDialog';
import { api, type PlatformFirm, type PlatformFirmDeletionResult } from '@/lib/api';

export function DeleteFirmDialog({ token, firm, onClose, onDeleted }: {
  token: string;
  firm: Pick<PlatformFirm, 'id' | 'name'>;
  onClose: () => void;
  onDeleted: (result: PlatformFirmDeletionResult) => void;
}) {
  return (
    <DeletionDialog
      token={token}
      targetId={firm.id}
      initialTitle={`ลบสำนักงาน ${firm.name}?`}
      loadPreview={api.getPlatformFirmDeletionPreview}
      deleteTarget={api.deletePlatformFirm}
      onClose={onClose}
      onDeleted={onDeleted}
      describe={({ firm, counts, blockers }) => {
        const title = `ลบสำนักงาน ${firm.name}?`;
        if (blockers.length) {
          return {
            title,
            details: <DeletionBlockers messages={blockers.map((blocker) => (
              blocker.code === 'STRIPE_SUBSCRIPTION'
                ? 'มี Stripe subscription ที่ยังใช้งานอยู่ — ยกเลิกใน Stripe ก่อน'
                : blocker.code === 'HAS_CLIENT_MONEY'
                  ? `มีรายการเงินรับฝากจากลูกความ ${blocker.count.toLocaleString('th-TH')} รายการ ระบบไม่ให้ลบ`
                  : `มีใบเสร็จรับเงิน ${blocker.count.toLocaleString('th-TH')} ใบ ซึ่งเป็นเอกสารภาษี ระบบไม่ให้ลบ`
            ))} />,
          };
        }

        const impact = [
          ['สมาชิก', `${counts.members.toLocaleString('th-TH')} คน`],
          ['คดี', counts.cases.toLocaleString('th-TH')],
          ['ลูกค้า', counts.clients.toLocaleString('th-TH')],
          ['เอกสาร', counts.documents.toLocaleString('th-TH')],
          ['ใบแจ้งหนี้', counts.invoices.toLocaleString('th-TH')],
        ];
        return {
          title,
          details: (
            <>
              <dl className="grid grid-cols-3 gap-2 max-[479px]:grid-cols-2">
                {impact.map(([label, value]) => (
                  <div key={label} className="rounded-lg bg-muted px-2.5 py-2">
                    <dt className="whitespace-nowrap text-xs text-muted-foreground">{label}</dt>
                    <dd className="whitespace-nowrap text-base font-semibold tabular-nums">{value}</dd>
                  </div>
                ))}
              </dl>
              <p className="text-sm text-muted-foreground">บัญชีของสมาชิกยังอยู่ ถ้าสำนักงานอื่นเชิญก็ใช้บัญชีเดิมเข้าได้</p>
            </>
          ),
          confirmation: {
            label: `พิมพ์ ${firm.slug} เพื่อยืนยัน`,
            expected: firm.slug,
            action: 'ลบสำนักงานถาวร',
          },
        };
      }}
    />
  );
}
