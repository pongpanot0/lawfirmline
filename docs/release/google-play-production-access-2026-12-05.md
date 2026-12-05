# Samnuan: ขอ production access บน Google Play (2026-12-05)

ที่มา: รายงาน closed test จาก Testers Community (feedback report + production questionnaire)
ผลทดสอบ: ไม่พบ crash หรือ bug มีข้อเสนอ 4 ข้อ

| ข้อเสนอ | ทำแล้ว |
|---|---|
| ASO: คำอธิบายมีคีย์เวิร์ดน้อย | เขียน listing ใหม่ (ด้านล่าง) ต้องวางใน Play Console เอง |
| Walkthrough ผู้ใช้ใหม่ | ยังไม่ทำ เลื่อนไปรอบหน้า |
| ปุ่มให้คะแนนแอปในตั้งค่า | `apps/mobile/app/settings.tsx` ส่วน "ช่วยบอกต่อ Samnuan" |
| ปุ่มแชร์แอปในตั้งค่า | ส่วนเดียวกัน ใช้หน้าแชร์ของระบบ |
| ช่องทางส่งความเห็นในแอป | มีอยู่แล้ว (`/app-feedback`) |

ปุ่มให้คะแนนเปิดหน้าแอปใน Play Store / App Store ยังไม่ใช่ป๊อปอัปรีวิวในแอป ถ้าจะใช้ป๊อปอัป ต้องเพิ่ม `expo-store-review` และออก native build ใหม่

## Store listing (ภาษาไทย)

**ชื่อแอป** (ไม่เกิน 30 ตัวอักษร)

```
Samnuan จัดการคดี นัดศาล ทนาย
```

**คำอธิบายแบบย่อ** (ไม่เกิน 80 ตัวอักษร)

```
แอปสำนักงานกฎหมาย: นัดศาล คดี งานทีม ค่าใช้จ่าย ครบในมือถือ สำหรับทนายและเลขา
```

**คำอธิบายแบบเต็ม**

```
Samnuan คือแอปจัดการสำนักงานกฎหมายสำหรับทนายความ เลขาทนาย และเจ้าของสำนักงาน ดูนัดศาล ติดตามคดี และแบ่งงานในทีมได้จากมือถือ แม้อยู่หน้าศาล

นัดศาลและปฏิทิน
• เห็นนัดศาลวันนี้และสัปดาห์นี้ พร้อมคนหลักและคนรองของแต่ละนัด
• แจ้งเตือนก่อนถึงนัดผ่านแอปหรือ LINE เลือกได้ทีละเรื่อง

จัดการคดีและลูกความ
• รับเคสใหม่ เลือกทนายผู้รับผิดชอบ และแนบไฟล์ได้ทันที
• สมุดลูกความ โทรหรือส่งอีเมลจากในแอป ดูคดีทั้งหมดของแต่ละราย
• ค้นหาไฟล์และอีเมลในทุกคดีที่คุณเข้าถึงได้
• ติดตามเอกสารที่รอจากศาล ลูกความ หรือหน่วยงานภายนอก

งานในทีม
• มอบหมายงาน ดูภาระงานของแต่ละคน และงานที่พักไว้รอคนอื่น
• ยืนยันเวลาทำงานจากนัดศาล งาน และอีเมลของวัน
• ขอลาและติดตามสถานะได้ในแอป

ค่าใช้จ่ายและรายงาน
• บันทึกค่าใช้จ่ายหน้างาน ถ่ายรูปใบเสร็จ และส่งเบิกเป็นชุด
• รายงานคดีที่ปิด ระยะเวลาเฉลี่ย และปริมาณงานของสำนักงาน
• คลังความรู้สำหรับสรุปคดี แนวคำพิพากษา และบทเรียนในทีม

ปลอดภัยและเป็นส่วนตัว
• แต่ละคนเห็นเฉพาะคดีที่ได้รับสิทธิ์
• ขอลบบัญชีและข้อมูลได้จากในแอป

ใช้คู่กับ Samnuan บนเว็บได้ ข้อมูลตรงกันทุกเครื่อง
สอบถามหรือแจ้งปัญหา: hello@samnuan.com
```

ก่อนวาง ให้ตรวจว่าทุกบรรทัดตรงกับฟีเจอร์ในเวอร์ชันที่ส่งตรวจ (โดยเฉพาะ LINE และการโทรหรือส่งอีเมลจากแอป)

## คำตอบแบบสอบถาม production access

คำตอบด้านล่างเขียนจากสิ่งที่ทำจริง ไม่ใช้คำตอบสำเร็จรูปของ Testers Community ในข้อที่อ้างถึง walkthrough
ข้อ 1 ถ้าได้ส่งแอปให้ทนายหรือเลขาทนายจริงทดสอบด้วย ให้เติมประโยคในวงเล็บ ถ้าไม่ได้ส่ง ให้ลบออก

**1. How did you recruit users for your closed test?**
We used a paid testing provider (Testers Community) to run the closed test across a range of Android devices and OS versions. [We also shared the build with a few lawyers and legal assistants we work with, to check the core court-date and case flows with real users.]

**2. How easy was it to recruit testers?**
เลือกตามที่เป็นจริง

**3. Describe the engagement you received from testers.**
Testers installed and used the app throughout the 14-day test on multiple devices and SDK versions. They went through the main flows (court calendar, cases, tasks, expenses, settings) and sent back a written report covering stability, usability and suggestions. No crashes or functional bugs were reported.

**4. Summary of the feedback and how you collected it.**
Feedback came as a structured written report from the testing provider, alongside the in-app feedback form that already exists in the app. Testers found the app stable on all tested devices. Their suggestions were: improve the store description for search (ASO), add a "Rate the app" option and a "Share the app" option in Settings, and add a guided walkthrough for new users.

**5. Who is the intended audience?**
Thai law firms: lawyers, legal assistants and firm owners who need to manage court dates, cases and team work from their phones, often while away from the office or at court.

**6. How does your app provide value to users?**
Samnuan puts a law firm's court calendar, case files, client contacts and team assignments in one mobile app. Lawyers see today's hearings and who is responsible, get reminders before court dates, record expenses with receipt photos on site, and find case files and emails quickly. Firm owners can see workload and reports without waiting to get back to the office.

**7. Expected installs in the first year.**
เลือกช่วงต่ำสุด แอปนี้เจาะกลุ่มสำนักงานกฎหมายในไทย ซึ่งเป็นกลุ่มเฉพาะ

**8. What changes did you make based on the closed test?**
We rewrote the store listing with clearer feature sections and the keywords our audience searches for (law firm, court dates, case management). We added a "Rate the app" entry and a "Share the app" entry in Settings, which opens the store page and the system share sheet. A guided first-run walkthrough is planned for an upcoming release.

**9. How did you decide the app is ready for production?**
The closed test ran for 14 days on a range of devices with no crashes or functional bugs reported, the core flows worked as intended, and we addressed the testers' suggestions that affect store visibility and user engagement. The app also has account deletion, an in-app feedback form and a published privacy policy.

**10. What did you do differently this time?**
ตอบเฉพาะกรณีที่เคยยื่นขอแล้วโดนปฏิเสธ ถ้าเป็นการยื่นครั้งแรก ให้ตอบว่า "This is our first production access application."
