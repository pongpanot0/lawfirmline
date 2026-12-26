# 7 ฟีเจอร์ใหม่ของสำนวน: แบบและสัญญาข้อมูล

วันที่: 26 ธันวาคม 2026
สถานะ: ร่าง รอเจ้าของผลิตภัณฑ์อนุมัติ ยังไม่มีโค้ด

## ทำไปทำไม

ลูกค้าที่จ่ายเงินบอกว่า ถ้าเลิกใช้สำนวน สิ่งเดียวที่เสียดายคือวันนัดศาล และเขาย้ายมาจาก Excel, Word, LINE กับ Google Calendar งานชุดนี้จึงทำสามอย่าง

1. ทำให้วันนัดเข้าระบบและออกไปถึงมือทนายโดยแทบไม่ต้องพิมพ์ (ข้อ 1, 2, 4, 8)
2. เพิ่มงานที่ปฏิทินฟรีทำแทนไม่ได้ (ข้อ 6, 7)
3. ให้คนรู้จักสำนวนผ่านทนายที่ใช้อยู่ (ข้อ 5)

หมายเลขตรงกับรายการที่ผู้ใช้เลือก ข้อ 3 (ลิงก์ฝากทนายอื่นไปศาลแทน) **ไม่ทำ**

## ภาพหน้าจอ

Mockup อยู่ที่ `docs/design/2026-12-26-seven-features/` (จอ 1440 และ 390) หลังอนุมัติแล้วหน้าจริงต้องตรงกับภาพ เมนูด้านซ้ายและแท็บตั้งค่าใช้ของแอปจริง

## กติการ่วม

- AI ทำงานเมื่อผู้ใช้กดเท่านั้น และทุกค่าที่ AI อ่านต้องแสดงข้อความต้นทางให้ตรวจก่อนบันทึก
- ทุก query ผ่าน `firmId` และ `CaseAccessService.getCaseFilterForUser` id ที่มากับ body ตรวจด้วย `assertFirmRefs`
- เงินใหม่ทุกช่องเป็น `Decimal(15,2)` การเขียนที่กระทบยอดล็อกแถวแม่ก่อนอ่านยอด
- ไม่เพิ่ม dependency ไม่ลบหรือแก้คอลัมน์เดิม migration เดียว เพิ่มอย่างเดียว ทดสอบบนฐานข้อมูลแยก ห้ามใช้ shadow database กับฐาน dev
- ข้อความ LINE ที่มีข้อมูลคดีส่งเฉพาะแชตส่วนตัว
- ไม่อ้างว่าระบบทำตามข้อบังคับบัญชีหรือกฎหมายใดแทนทนาย

## 1. ถ่ายหมายนัดส่ง LINE แล้วได้นัดในคดี

**เส้นทาง**

1. ผู้ใช้ที่ผูกบัญชีส่งรูปในแชตส่วนตัว ขณะไม่ได้ทำรายการอื่นค้าง บอทถาม "อ่านวันนัดจากรูปนี้ไหม (ใช้ 1 เครดิต AI)" มีปุ่ม `อ่านวันนัด` / `ไม่ต้อง`
2. กดแล้วจึงตรวจเครดิต ดาวน์โหลดรูป และเรียก AI หนึ่งครั้ง
3. จับคู่คดีจากเลขคดีดำหรือแดงภายในคดีที่ผู้ใช้เข้าถึงได้ พบหนึ่งคดีใช้เลย พบหลายคดีให้เลือก ไม่พบให้พิมพ์ค้น
4. แสดงศาล เลขคดี วัน เวลา ชนิดนัด และข้อความที่อ่านได้ มีปุ่ม `บันทึกนัด` / `แก้ไข` / `ไม่บันทึก`
5. บันทึกเป็น `COURT_DATE` ในคดี

**กติกา**

- `routeImage` เริ่มขั้นถามเฉพาะ `sourceType === 'user'` ที่ผูกบัญชีแล้วและไม่มีรายการค้าง ในกลุ่มยังเงียบเหมือนเดิม ขั้นส่งใบเสร็จยังชนะเสมอ
- session เก็บ `messageId` ไม่เก็บไฟล์รูป ดาวน์โหลดเมื่อกดอ่าน
- เครดิต: เรียก `PlanQuotaService.assertAiAvailable` ก่อนเรียก AI และ `recordAi` หลังสำเร็จโดยตรง เพราะ LINE ไม่ผ่าน `@AiAction`
- ส่งหลายรูป ใช้รูปล่าสุดและบอกว่าอ่านทีละรูป
- AI คืนวันที่ตามที่เขียนในรูป โค้ดแปลงปี พ.ศ. เองด้วย `parseFlexibleDate` วันที่แปลงไม่ได้หรือผ่านไปแล้วต้องให้ผู้ใช้พิมพ์ ไม่เดา ไม่พบเวลาให้ถาม ไม่ใส่เวลาแทน
- รูปมีหลายวันนัด ให้เลือกทีละวัน
- คดีเดียวกันมีนัดศาลเวลาเดียวกันแล้ว แจ้งว่ามีอยู่ ไม่สร้างซ้ำ
- ผู้รับผิดชอบนัดคือผู้ส่งรูปถ้าเป็นทนาย ไม่เช่นนั้นเป็นเจ้าของคดี
- คิดเครดิตเมื่อ AI ตอบสำเร็จเท่านั้น เครดิตไม่พอบอกตรง ๆ และไม่ใส่ราคาในข้อความ
- รูปไม่ถูกเก็บ ข้อความที่อ่านได้อยู่ในรายละเอียดนัด
- วัดผลด้วย audit `LINE_PHOTO_DATE_SAVED` เก็บ `{ eventId, edited }`

**สัญญา**

```ts
// intelligence/hearing-notice-extraction.service.ts
interface HearingNotice {
  courtName: string | null;
  blackCaseNumber: string | null;
  redCaseNumber: string | null;
  hearings: { dateText: string; timeText: string | null; title: string; excerpt: string }[];
}
extract(image: { buffer: Buffer; contentType: string }): Promise<HearingNotice | null>
```

`FlowType.DATE_PHOTO` และขั้น `DATE_PHOTO_ASK, _PICK_DATE, _TIME, _CASE_SEARCH, _CASE_PICK, _CONFIRM, _EDIT_PICK_FIELD, _EDIT_VALUE`

## 2. ลิงก์ปฏิทินสำหรับ Google และ Apple

หน้า `ตั้งค่า > การเชื่อมต่อ` มีการ์ด "ปฏิทินในมือถือ" ผู้ใช้เลือก `นัดของฉัน` หรือ `นัดทั้งทีม` แล้วกดสร้างลิงก์ จากนั้นกด `เพิ่มใน Google`, `เปิดใน Apple` หรือ `คัดลอกลิงก์`

- หนึ่งคน หนึ่งสำนักงาน มีหนึ่งลิงก์ ระบบเก็บเฉพาะ hash จึงแสดงลิงก์ครั้งเดียว ถ้าลืมให้สร้างใหม่ ลิงก์เดิมใช้ไม่ได้ทันที เปิดหน้านี้ครั้งถัดไปจะเห็นวันที่สร้าง เวลาที่ปฏิทินดึงล่าสุด และปุ่ม `สร้างลิงก์ใหม่` / `ยกเลิกลิงก์` โดยไม่มีช่องลิงก์
- token สุ่ม 32 ไบต์ ทุกครั้งที่ปฏิทินดึงข้อมูล ระบบตรวจซ้ำว่ายังเป็นสมาชิกและยังเข้าถึงคดีได้
- `นัดทั้งทีม` หมายถึงนัดในคดีที่ผู้ใช้เปิดได้ ใช้ได้ตั้งแต่ Team หากลดแพ็กเกจจะเหลือเฉพาะนัดของตัวเอง
- แสดงเฉพาะชนิดนัด ศาล เวลา เลขคดี และลิงก์เข้าระบบ ไม่มีชื่อลูกความ ชื่อคดี ชื่อนัดที่พิมพ์เอง หรือรายละเอียด
- ช่วงข้อมูล: ย้อนหลัง 30 วันถึงล่วงหน้า 365 วัน
- หน้าจอบอกว่า Google อาจอัปเดตช้าหลายชั่วโมง นัดด่วนให้ดูการแจ้งเตือนใน LINE
- error log ตัด token ออกจาก path

```prisma
model CalendarFeed {
  id String @id @default(uuid())
  userId String
  firmId String
  tokenHash String @unique
  scope CalendarFeedScope @default(MINE) // MINE | TEAM
  lastFetchedAt DateTime?
  createdAt DateTime @default(now())
  @@unique([userId, firmId])
}
```

```
GET    /calendar/feed            -> { active, scope, createdAt, lastFetchedAt, teamAllowed }
POST   /calendar/feed { scope }  -> { url, scope }   // สร้างหรือหมุนลิงก์
DELETE /calendar/feed            -> 204
GET    /calendar-feed/:token.ics -> text/calendar    // สาธารณะ จำกัด 30 ครั้งต่อนาที ไม่ถูกต้องตอบ 404
```

## 4. LINE ถามผลนัดหลังศาล

จันทร์ถึงศุกร์ 16:00 น. ระบบถามผู้รับผิดชอบนัดศาลที่เริ่มก่อน 15:00 น. ของวันนั้นและยังไม่มีผล นัดที่เริ่มหลังจากนั้นถามวันทำการถัดไป รวมหลายนัดเป็นหนึ่งข้อความ สูงสุด 5 การ์ด

- ปุ่ม: `มีนัดต่อ` / `ไม่มีนัดต่อ` / `ไว้ทีหลัง`
- `มีนัดต่อ`: พิมพ์ผลสั้น ๆ, วันนัด, เวลา, ชนิดนัด แล้วยืนยัน
- `ไม่มีนัดต่อ`: พิมพ์ผลสั้น ๆ แล้วยืนยัน
- บันทึกผ่าน `CourtDayService.save` และ `complete` เดิม จึงได้กิจกรรมในคดี นัดใหม่ กำหนดเวลาตามกฎ และร่างรายงานลูกความเหมือนกดในเว็บ ไม่มีอะไรส่งถึงลูกความ
- `save` เขียนทับ state ทั้งก้อน LINE จึงต้องเรียก `get` ก่อน รวมเฉพาะ `outcome`, `nextHearing`, `nextTitle`, `nextAt`, `nextKind` เข้ากับ state เดิม แล้ว `save` ด้วย version ปัจจุบัน อ่านใหม่ และ `complete` ด้วย version กับ `updatedAt` ล่าสุด ถ้ามีคนแก้พร้อมกันให้แจ้งและเริ่มยืนยันใหม่ ไม่เขียนทับ
- ถามครั้งเดียวต่อนัด ไม่ตามซ้ำ เปิดใช้วันแรกถามย้อนไม่เกิน 4 วัน เคารพการปิดแจ้งเตือนหมวดปฏิทิน ไม่ใช้ AI

`CalendarEvent.outcomeAskedAt DateTime?` ตั้งก่อนส่งด้วย `updateMany where null` เพื่อกันถามซ้ำ ส่งไม่สำเร็จให้คืนเป็น null
Postback: `court:next:<eventId>`, `court:done:<eventId>`, `court:later:<eventId>` และ `FlowType.COURT_RESULT` ตัว router รับ `court:*` เองก่อนถึง `LineQuickActionsService` เพราะต้องเปิดขั้นถามต่อ ทุกครั้งที่กดตรวจสิทธิ์เข้าถึงคดีเหมือนเว็บ นัดที่บันทึกผลแล้วตอบว่าบันทึกแล้ว มีรายการอื่นค้างอยู่ให้ทำหรือยกเลิกก่อน

## 5. แนะนำสำนักงานเพื่อน

- เจ้าของสำนักงานเห็นลิงก์ `/register?ref=CODE` ที่ `บัญชี > แพ็กเกจ` หน้าสมัครแสดงชื่อสำนักงานที่แนะนำ
- เมื่อเพื่อนจ่ายเงินครั้งแรก เพื่อนได้ใช้ฟรีเพิ่ม 2 เดือนทันที ผู้แนะนำเห็นสถานะ "รอตรวจ" และได้ 2 เดือนเมื่อผู้ดูแลระบบกดอนุมัติ
- **เหตุที่ต้องกดอนุมัติ:** สมัครบัญชีปลอมจ่าย 299 บาทหนึ่งครั้ง จะให้สิทธิ์ผู้แนะนำบนแพ็กเกจ 1,490 บาทมูลค่า 2,980 บาท ช่วงที่ลูกค้ายังน้อย คนตรวจง่ายกว่ากฎอัตโนมัติ
- จ่ายแบบ PromptPay: เลื่อน `currentPeriodEnd` ออก 2 เดือน จ่ายด้วยบัตร: เพิ่มเครดิตใน Stripe เท่ากับ 2 เดือนของแพ็กเกจปัจจุบัน ไม่เลื่อนรอบบิล เพราะจะเปิดช่องให้เปลี่ยนไปแพ็กเกจแพงโดยไม่จ่าย
- แพ็กเกจรายปีจ่ายด้วยบัตร: เครดิตเท่ากับ 2 ใน 12 ของราคารายปี
- เหตุการณ์ที่นับว่าจ่ายครั้งแรก: PromptPay คือ `activatePrepaid` สำเร็จ บัตรคือ `invoice.paid` ใบแรกของ subscription ที่ยอดมากกว่า 0 การซื้อแพ็ก AI ไม่นับ
- ผู้แนะนำที่ใช้ Free, หมดอายุ หรือยังไม่เคยจ่าย: หลังอนุมัติ แถวค้างเป็น `APPROVED` ที่ `referrerRewardAt` ว่าง และให้สิทธิ์เมื่อผู้แนะนำจ่ายครั้งถัดไป ผู้แนะนำที่กำลังจ่ายอยู่ได้ทันทีที่อนุมัติ
- สำนักงานหนึ่งถูกแนะนำได้ครั้งเดียว และผูกโค้ดได้เฉพาะตอนสมัคร ผู้ดูแลเห็นชื่อสำนักงาน อีเมลเจ้าของ และวันที่จ่ายของทั้งสองฝั่งก่อนอนุมัติ เพื่อจับการแนะนำตัวเอง
- ไม่แสดงในแอป iOS

```prisma
// Firm.referralCode String? @unique
model Referral {
  id String @id @default(uuid())
  referrerFirmId String
  referredFirmId String @unique
  status ReferralStatus @default(SIGNED_UP) // SIGNED_UP | PAID | APPROVED | REJECTED
  paidAt DateTime?
  referredRewardAt DateTime?   // วันที่ให้สิทธิ์จริง ใช้กันให้ซ้ำ
  referrerRewardAt DateTime?
  referredCreditId String?     // Stripe balance transaction
  referrerCreditId String?
  reviewedById String?
  createdAt DateTime @default(now())
}
```

```
GET  /saas/billing/referral              -> { code, url, items: { firmName, status, createdAt, rewardedAt }[] }  // เจ้าของเท่านั้น
GET  /public/referrals/:code             -> { firmName }  // จำกัดความถี่ ไม่พบตอบ 404
GET  /platform/referrals?status=PAID     -> ReferralReviewRow[]
POST /platform/referrals/:id/approve | /reject | /recheck   // recheck ทำรายการที่ค้างกลางทางให้จบ โดยค้นเครดิตเดิมใน Stripe ก่อน
```

กันให้ซ้ำที่ฐานข้อมูลของเรา: จองด้วย `updateMany where <side>RewardAt null` ก่อน PromptPay เลื่อนวันใน transaction เดียวกัน บัตรเรียก Stripe หลังจอง พร้อม idempotency key `referral:<id>:<side>` แล้วเก็บเลขเครดิต ถ้า Stripe ปฏิเสธให้คืนการจองและโยน error เพื่อให้ webhook ลองใหม่ แถวที่จองแล้วแต่ไม่มีเลขเครดิตขึ้นในหน้าผู้ดูแลให้ตรวจ ไม่พึ่ง idempotency key อย่างเดียวเพราะมีอายุจำกัด

## 6. เงินรับฝากจากลูกความ

ชื่อบนหน้าจอคือ "เงินรับฝากจากลูกความ" เพราะระบบมี "เงินสำรองจ่าย" ของพนักงานอยู่แล้ว บัญชีแยกตามคดี

| รายการ | ผลต่อยอด | เงื่อนไข |
|---|---|---|
| รับเงินฝาก | เพิ่ม | วันที่ วิธีรับ หมายเหตุ เช็คให้บันทึกเมื่อเช็คผ่านแล้ว |
| จ่ายค่าใช้จ่ายคดี | ลด | เลือกค่าใช้จ่ายที่อนุมัติแล้วและยังไม่ออกบิล ใช้เต็มรายการ |
| หักเข้าใบแจ้งหนี้ | ลด | ใบที่ส่งแล้วและค้างชำระ ออกใบเสร็จผ่านระบบเดิม |
| คืนเงินลูกความ | ลด | วันที่ วิธีคืน หมายเหตุ |

- ยอดติดลบไม่ได้ ล็อกแถว `Case` ก่อนคำนวณทุกครั้ง
- ค่าใช้จ่ายที่จ่ายจากเงินฝากแล้ว ไม่ขึ้นเป็นรายการรอเรียกเก็บอีก เพิ่ม `Expense.clientMoneyEntryId String? @unique` และเงื่อนไขใน `unbilledExpenseWhere` จุดเดียว จองด้วย `updateMany` แบบมีเงื่อนไขเหมือน `invoiceId` เพื่อให้ออกบิลกับจ่ายจากเงินฝากพร้อมกันสำเร็จได้ฝั่งเดียว ยกเลิกรายการแล้วคืนค่าเป็น null
- ไม่มีการลบ ผิดให้ยกเลิกพร้อมเหตุผล ยกเลิกแล้วยอดต้องไม่ติดลบ รายการหักเข้าใบแจ้งหนี้ยกเลิกไม่ได้ในรุ่นนี้ เพราะใบแจ้งหนี้เดิมยังไม่มีการถอนรับชำระ
- แยกเนื้อในของ `CollectionsService.recordPayment` เป็นฟังก์ชันที่รับ `tx` ตัวเดิมเรียกผ่าน `$transaction` ของตัวเอง ส่วนเงินรับฝากเรียกใน transaction ของตัวเอง หักยอดกับรับชำระจึงสำเร็จหรือล้มพร้อมกัน ลำดับล็อก: `Case` ก่อน `Invoice` เสมอ เพิ่ม `PaymentMethod.CLIENT_MONEY` และห้ามเลือกค่านี้จากฟอร์มรับเงินปกติ
- บันทึกได้: ผู้มีสิทธิ์ `manageInvoices` ดูได้: ผู้เข้าถึงคดี เปิดตั้งแต่แพ็กเกจที่ออกใบแจ้งหนี้ได้
- พิมพ์ใบสรุปรายคดีได้ หน้าใบแจ้งหนี้แสดงยอดเงินลูกความรวมทุกคดี เพื่อเทียบกับบัญชีธนาคาร

```prisma
model ClientMoneyEntry {
  id String @id @default(uuid())
  firmId String
  caseId String
  kind ClientMoneyKind // DEPOSIT | EXPENSE | INVOICE | REFUND
  amount Decimal @db.Decimal(15, 2) // มากกว่า 0 เสมอ
  occurredAt DateTime @db.Date
  method PaymentMethod?
  note String?
  invoicePaymentId String? @unique
  createRequestId String
  createdById String
  voidedAt DateTime?
  voidedById String?
  voidReason String?
  createdAt DateTime @default(now())
  @@unique([firmId, createRequestId])
  @@index([caseId, occurredAt])
}
```

```
GET  /cases/:caseId/client-money -> { balance, deposited, used, entries[] }
POST /cases/:caseId/client-money { kind, amount?, occurredAt, method?, note?, expenseId?, invoiceId?, createRequestId }
POST /cases/:caseId/client-money/:id/void { reason }
GET  /billing/client-money/summary -> { total, cases: { caseId, ownRef, title, balance }[] }
```

## 7. ติดตามสืบทรัพย์และบังคับคดี

การ์ด "บังคับคดีและสืบทรัพย์" ในภาพรวมคดี แสดงเมื่อคดีอยู่ขั้นบังคับคดี หรือบันทึกคำพิพากษาที่มียอดเงินแล้ว และเราไม่ได้อยู่ฝ่ายจำเลย

- แถบบน: ยอดตามคำพิพากษา, ได้คืนแล้ว, คงเหลือ ระบุว่า "ไม่รวมดอกเบี้ยและค่าใช้จ่าย"
- ขั้นตอน 3 วันที่: ออกคำบังคับ, ออกหมายบังคับคดี, ตั้งเรื่องที่สำนักงานบังคับคดี พร้อมชื่อสำนักงานและเลขที่เรื่อง
- รายการทรัพย์: ชนิด รายละเอียด มูลค่าประเมิน สถานะ และวันที่ต้องติดตาม
- แก้วันที่ทั้งสามขั้น ชื่อสำนักงาน และเลขที่เรื่องในหน้าต่างเดียว กดแถวทรัพย์เพื่อแก้หรือลบ
- สืบทรัพย์รอบถัดไป: เลือก 3, 6 หรือ 12 เดือน หรือกำหนดวันเอง ขึ้นในปฏิทินและเตือนผ่านระบบเดิมด้วย `syncManagedDeadlineEvent` ซึ่งต้องเรียกใน transaction เดียวกับที่ล็อก `Case` อยู่ และนัดจะเป็นของเจ้าของคดีคนปัจจุบัน
- บันทึกเงินที่ได้คืนหลายครั้ง ยกเลิกได้พร้อมเหตุผล ไม่ผูกกับเงินรับฝากอัตโนมัติ
- กำหนด 10 ปีใช้กฎเดิม ("ใกล้ครบระยะบังคับคดี 10 ปี") ไม่คำนวณใหม่ในการ์ดนี้
- คดีมีคำพิพากษาหลายชั้น ใช้ยอดจากชั้นสูงสุดที่บันทึกยอดไว้
- ไม่ค้นทรัพย์จากฐานข้อมูลราชการให้ และไม่คำนวณดอกเบี้ย

```prisma
model Enforcement {
  caseId String @id
  decreeAt DateTime? @db.Date
  writAt DateTime? @db.Date
  officeFiledAt DateTime? @db.Date
  officeName String?
  officeFileNo String?
  nextSearchAt DateTime? @db.Date
  searchEventId String? @unique
  updatedById String
  updatedAt DateTime @updatedAt
}
model EnforcementAsset {
  id String @id @default(uuid())
  caseId String
  kind AssetKind // LAND | CONDO | VEHICLE | BANK_ACCOUNT | SALARY | SHARES | OTHER
  description String
  estimatedValue Decimal? @db.Decimal(15, 2)
  status AssetStatus // FOUND | REQUESTED | SEIZED | SOLD | RELEASED
  nextAt DateTime? @db.Date
  calendarEventId String? @unique
  note String?
  createdById String
  createdAt DateTime @default(now())
  updatedAt DateTime @updatedAt
}
model EnforcementRecovery {
  id String @id @default(uuid())
  caseId String
  assetId String?
  amount Decimal @db.Decimal(15, 2)
  receivedAt DateTime @db.Date
  note String?
  createdById String
  voidedAt DateTime?
  voidReason String?
  createdAt DateTime @default(now())
}
```

```
GET    /cases/:caseId/enforcement -> { visible, judgmentAmount, recovered, remaining, steps, nextSearchAt, assets[], recoveries[] }
PATCH  /cases/:caseId/enforcement
POST   /cases/:caseId/enforcement/assets
PATCH  /cases/:caseId/enforcement/assets/:id
DELETE /cases/:caseId/enforcement/assets/:id
POST   /cases/:caseId/enforcement/recoveries
POST   /cases/:caseId/enforcement/recoveries/:id/void
```

## 8. สร้างคดีจากเอกสาร e-Filing

หน้าเปิดคดีมีการแนบไฟล์และให้ AI เสนอค่าอยู่แล้ว แต่ซ่อนท้ายฟอร์ม และไม่อ่านเลขคดี วันฟ้อง หรือชื่อคู่ความ งานนี้จึงต่อของเดิม

- ย้ายส่วนนี้ขึ้นเป็นกล่องแรก "มีคำฟ้องหรือเอกสารจาก e-Filing ไหม" ข้ามไปกรอกเองได้
- ค่าที่เอกสารขัดกันไม่เลือกให้ล่วงหน้า และปุ่ม "ใช้ค่าที่ยังว่าง" ข้ามค่านั้น
- เพิ่มค่าที่อ่าน: `blackCaseNumber`, `redCaseNumber`, `filedAt`, `plaintiffNames`, `defendantNames`
- แก้ `SUGGESTIBLE_FIELDS` ใน `document-intelligence.service.ts`, ชนิด `SuggestibleField` ใน `lib/api.ts`, `FIELD_LABELS` ใน `SuggestedFieldsPanel` และ `accepts`, `current`, `applySuggestion` ในหน้าเปิดคดี endpoint วิเคราะห์ไฟล์เดิมไม่เปลี่ยน
- ผู้ใช้เลือก "เราว่าความให้": โจทก์หรือจำเลย ลงช่อง `partyRole` เดิม แล้วจึงเติมลูกความกับคู่กรณีถูกฝั่ง ยังไม่เลือกฝ่าย ปุ่มใช้ชื่อคู่ความกดไม่ได้และบอกให้เลือกก่อน ไม่ให้ AI เดาฝ่าย
- ชื่อลูกความจับคู่กับรายชื่อเดิม ไม่พบจึงเสนอเป็นลูกความใหม่
- พบเลขคดีดำให้เลือกขั้น "อยู่ในศาลแล้ว" เมื่อกดใช้ค่านั้น วันฟ้องบันทึกผ่าน `/proceedings/filing` หลังเปิดคดี ระบบเดิมจึงตั้งงานติดตามคำสั่งรับฟ้องและการส่งหมาย
- เลขคดีดำหรือแดงซ้ำกับคดีเดิมในสำนักงาน แสดงคดีนั้นก่อนเปิดใหม่
- ไฟล์เก็บเข้าแฟ้มคดีด้วยขั้นตอนเดิม
- ไม่ดึงข้อมูลจากเว็บศาล ไม่พบ API สาธารณะ
- **ยังพิสูจน์ความแม่นไม่ได้** จนกว่าจะมีไฟล์ e-Filing จริงที่ปิดชื่อแล้วอย่างน้อย 5 ไฟล์ ก่อนหน้านั้นทดสอบด้วยไฟล์จำลอง

## วิธีที่พิจารณา

| เรื่อง | เลือก | ไม่เลือก เพราะ |
|---|---|---|
| ปฏิทิน (2) | ลิงก์ iCal อ่านอย่างเดียว | เชื่อม Google Calendar API ต้องขอสิทธิ์และผ่านการตรวจแอป แลกกับการอัปเดตเร็วขึ้น |
| ผลนัด (4) | ใช้บริการบันทึกผลเดิม | เขียนทางลัดใหม่จะข้ามกฎกำหนดเวลาและกันบันทึกซ้ำ |
| รางวัล (5) | ผู้ดูแลอนุมัติฝั่งผู้แนะนำ | ให้อัตโนมัติทั้งสองฝั่ง โกงได้กำไร |
| เงินลูกความ (6) | สมุดรายการต่อคดี ยอดคำนวณจากรายการ | เก็บยอดคงเหลือแยก เสี่ยงยอดไม่ตรงรายการ |
| e-Filing (8) | ต่อหน้าเปิดคดีเดิม | ทำหน้านำเข้าใหม่ ซ้ำกับของที่มี |

## ลำดับทำและเจ้าของไฟล์

1. [Claude] schema, migration, ชนิดข้อมูลใน `packages/shared`
2. [Sol] LINE: ข้อ 1 และ 4
3. [Sol] ข้อ 2 และ 5
4. [Sol] ข้อ 6
5. [Sol] ข้อ 7 และฝั่ง API ของข้อ 8
6. [Astra] หน้าจอตาม mockup ที่อนุมัติ ทีละหน้า: 8, 6, 7, 2, 5
7. [Claude] รวมงาน รีวิว ทดสอบ แล้วเปิด PR เดียว

แอปมือถือไม่มีหน้าจอใหม่ในรอบนี้ นัดที่เกิดจากข้อ 1, 4 และ 7 ขึ้นในปฏิทินแอปอยู่แล้ว

## ถือว่าเสร็จเมื่อ

- ข้อ 1: รูปที่มีปี พ.ศ. ได้วันถูก รูปที่ไม่มีเวลาไม่บันทึกจนกว่าจะตอบ และไม่กดปุ่มไม่มีการเรียก AI
- ข้อ 2: ไฟล์ `.ics` ไม่มีชื่อลูกความหรือชื่อคดี ลิงก์ที่ยกเลิกแล้วและคนที่ออกจากสำนักงานได้ 404
- ข้อ 4: ถามครั้งเดียวแม้งานตามเวลารันซ้อนกัน และนัดถัดไปสร้างกำหนดเวลาเหมือนบันทึกจากเว็บ
- ข้อ 5: webhook ซ้ำสามครั้งให้สิทธิ์ครั้งเดียว ทั้งบัตรและ PromptPay
- ข้อ 6: จ่ายพร้อมกันสองรายการแล้วยอดไม่ติดลบ ค่าใช้จ่ายเดียวถูกออกบิลและจ่ายจากเงินฝากพร้อมกันไม่ได้ และหักใบแจ้งหนี้ล้มเหลวแล้วไม่มีรายการค้างฝั่งใด
- ข้อ 7: เปลี่ยนวันสืบทรัพย์แล้วนัดในปฏิทินย้ายตาม ไม่เพิ่มซ้ำ
- ข้อ 8: ค่าทุกช่องมีข้อความต้นทาง และเลขคดีซ้ำแสดงคดีเดิม
- ผู้ใช้ต่างสำนักงานเข้าถึง endpoint ใหม่ไม่ได้ทุกตัว
