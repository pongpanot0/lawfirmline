import type { TourStep } from './types';
import { dashboardTourSteps } from './dashboard-tour-steps';

/** One short tour per route. Steps whose target isn't on the page are dropped silently. */
export const PAGE_TOUR_STEPS: Record<string, TourStep[]> = {
  '/dashboard': dashboardTourSteps,

  '/getting-started': [
    { selector: 'main h1', title: 'เริ่มต้นใช้งานสำนักงาน', body: 'ตั้งค่า 3 อย่างตามลำดับ ปุ่มที่เด่นคือขั้นที่ต้องทำต่อ ด้านล่างคืองานประจำของผู้ดูแลสำนักงาน', placement: 'right' },
    { selector: 'text:มีรายชื่อลูกความหรือคดีเดิมใน Excel? นำเข้าจาก CSV', title: 'นำเข้าข้อมูลเดิม', body: 'กดเพื่อเปิด แล้วดาวน์โหลดแบบฟอร์ม CSV กรอกรายชื่อลูกความ/คดีเดิม แล้วอัปโหลดกลับเข้าระบบได้ทีละหลายรายการ', placement: 'right' },
  ],
  '/my-day': [
    { selector: 'main h1', title: 'งานวันนี้', body: 'ดูนัดตามวันและเลขคดี แล้วเปิดแฟ้มหรือบันทึกผลนัด', placement: 'right' },
    { selector: 'text:งานของฉัน', title: 'รายการงาน', body: 'เลือกดูงานของฉัน งานเกินกำหนด หรืองานที่รอตรวจ', placement: 'bottom' },
  ],
  '/todos': [
    { selector: 'text:เพิ่มงาน', title: 'เพิ่มงาน', body: 'สร้างงานทั่วไปและมอบหมายให้ตัวเองหรือทีมได้', placement: 'left' },
    { selector: 'placeholder:ค้นหางาน คดี เลขอ้างอิง หรือผู้รับผิดชอบ', title: 'ค้นหางาน', body: 'ค้นหางานจากชื่อ คดี เลขอ้างอิง หรือผู้รับผิดชอบได้', placement: 'bottom' },
  ],
  '/calendar': [
    { selector: 'text:เพิ่มนัด', title: 'ปฏิทินสำนักงาน', body: 'ดูนัดรวมทุกคดีทุกทนาย เพิ่มนัดใหม่ได้จากปุ่มนี้', placement: 'bottom' },
  ],
  '/court-schedule': [
    { selector: 'main h1', title: 'ตารางศาล', body: 'ใครไปไหนวันไหน เรียงตามวัน พร้อมเตือนเมื่อมีคนติดนัดซ้อนกัน', placement: 'right' },
    { selector: 'text:เพิ่มนัด', title: 'เพิ่มนัดใหม่', body: 'เพิ่มนัดศาลหรือนัดลูกความใหม่จากปุ่มนี้', placement: 'left' },
  ],

  '/cases': [
    { selector: 'placeholder:Own Ref', title: 'ค้นหาคดี', body: 'ค้นหาด้วยเลขอ้างอิงสำนักงาน เลขอ้างอิงผู้ว่าจ้าง หมายเลขคดีดำ หมายเลขคดีแดง หรือชื่อลูกความ', placement: 'bottom' },
    { selector: 'text:สร้างคดีใหม่', title: 'สร้างคดีใหม่', body: 'เปิดคดีใหม่ได้จากปุ่มนี้', placement: 'left' },
  ],
  '/cases/board': [
    { selector: 'main h1', title: 'บอร์ดสถานะคดี', body: 'แยกคดีตามสถานะปัจจุบัน ลากการ์ดคดีข้ามคอลัมน์เพื่อเปลี่ยนสถานะ หรือกดเพื่อเปิดคดี', placement: 'right' },
  ],
  '/cases/new': [
    { selector: '#case-type', title: 'สร้างคดีใหม่', body: 'เลือกประเภทคดี ตั้งชื่อ และเลือกทนายผู้รับผิดชอบ ข้อมูลอื่นกดเปิดเพิ่มได้ด้านล่าง', placement: 'right' },
  ],
  '/cases/:id': [
    { selector: 'main h1', title: 'รายละเอียดคดี', body: 'ชื่อคดี เลขอ้างอิง สถานะ และผู้รับผิดชอบของคดีนี้', placement: 'right' },
    { selector: 'text:งาน', title: 'แท็บงาน', body: 'ดูและมอบหมายงานย่อยของคดีนี้', placement: 'bottom' },
    { selector: 'text:เอกสาร', title: 'แท็บเอกสาร', body: 'อัปโหลดเอกสารของคดีนี้ และเก็บทุกฉบับที่แก้ไข', placement: 'bottom' },
    { selector: 'text:ค่าใช้จ่าย', title: 'แท็บการเงิน', body: 'บันทึกเวลาทำงาน ค่าใช้จ่าย และออกใบแจ้งหนี้ของคดีนี้', placement: 'bottom' },
  ],

  '/clients': [
    { selector: 'placeholder:ค้นหาชื่อ', title: 'ค้นหาลูกความ', body: 'ค้นหาลูกความจากชื่อได้ที่นี่', placement: 'bottom' },
    { selector: 'text:เพิ่มลูกความ', title: 'เพิ่มลูกความใหม่', body: 'สร้างลูกความใหม่พร้อมผู้ติดต่อได้จากปุ่มนี้', placement: 'left' },
  ],
  '/clients/new': [
    { selector: 'main h1', title: 'เพิ่มลูกความ', body: 'เริ่มจากชื่อลูกความหรือชื่อบริษัท ผู้ติดต่อและข้อมูลอื่นเติมภายหลังได้', placement: 'right' },
    { selector: 'placeholder:นายสมชาย', title: 'ชื่อลูกความ', body: 'กรอกชื่อลูกความ แล้วเลือกประเภทบุคคลธรรมดา/นิติบุคคลด้านบน', placement: 'right' },
  ],

  '/documents': [
    { selector: 'main h1', title: 'เอกสาร', body: 'จัดการเอกสารแยกตามคดี เลือกหมวดเพื่อดูเอกสารประเภทนั้นทุกคดี', placement: 'right' },
    { selector: 'placeholder:ค้นหาเอกสาร', title: 'ค้นหาเอกสาร', body: 'ค้นหาเอกสารข้ามคดีได้จากตรงนี้', placement: 'top' },
  ],
  '/expenses': [
    { selector: 'text:เพิ่มค่าใช้จ่าย', title: 'บันทึกค่าใช้จ่ายใหม่', body: 'บันทึกรายการค่าใช้จ่ายที่จ่ายไปก่อนได้จากปุ่มนี้', placement: 'left' },
    { selector: 'text:จัดทำใบเบิก', title: 'จัดทำใบเบิก', body: 'เลือกรายการที่พร้อมเบิกแล้วกดปุ่มนี้ เพื่อรวมเป็นใบเบิกส่งขออนุมัติ', placement: 'right' },
  ],
  '/expenses/new': [
    { selector: 'placeholder:จำนวนเงิน', title: 'เพิ่มค่าใช้จ่าย', body: 'กรอกจำนวนเงิน เลือกประเภท และรายละเอียด แนบรูปใบเสร็จได้ถ้ามี', placement: 'right' },
  ],
  '/expenses/claim': [
    { selector: 'text:กลับไปหน้าค่าใช้จ่าย', title: 'ใบเบิกค่าใช้จ่าย', body: 'รวมรายการที่เลือกไว้เป็นใบเบิกฉบับเดียว พิมพ์หรือส่งขออนุมัติได้จากหน้านี้', placement: 'right' },
  ],
  '/invoices': [
    { selector: 'main h1', title: 'ใบแจ้งหนี้', body: '20 ใบล่าสุดจากคดี เรื่องรับเข้า และใบที่ออกก่อนรับงาน ตามสิทธิ์ที่คุณดูได้', placement: 'right' },
    { selector: 'placeholder:ค้นหาเลขที่ใบแจ้งหนี้', title: 'ค้นหาใบแจ้งหนี้', body: 'ค้นหาจากเลขที่ใบแจ้งหนี้ ผู้ว่าจ้าง หรือเลขคดีได้', placement: 'bottom' },
  ],

  '/reports': [
    { selector: 'main h1', title: 'รายงาน', body: 'ข้อมูลวิเคราะห์ของสำนักงาน อัตราปิดคดี กำไรสุทธิ และกำไรแยกรายคดี', placement: 'right' },
  ],
  '/knowledge': [
    { selector: 'main h1', title: 'คลังความรู้คดี', body: 'สรุปและข้อมูลเชิงลึกจาก AI ของคดีที่ผ่านมา ใช้อ้างอิงกับคดีใหม่ได้', placement: 'right' },
    { selector: 'placeholder:ค้นหาสรุป', title: 'ค้นหาสรุปคดี', body: 'ค้นหาสรุปคดีที่ผ่านมาได้จากตรงนี้', placement: 'bottom' },
  ],
  '/team': [
    { selector: 'text:ส่งคำเชิญ', title: 'จัดการทีม', body: 'กรอกอีเมลและเลือกบทบาท แล้วเชิญสมาชิกใหม่เข้าสำนักงานได้', placement: 'right' },
  ],
  '/account/billing': [
    { selector: 'text:สมัคร', title: 'แพ็กเกจและการชำระเงิน', body: 'ดูแพ็กเกจปัจจุบันและเปลี่ยนแพ็กเกจได้ที่นี่', placement: 'right' },
  ],
  '/ai-usage': [
    { selector: 'main h1', title: 'การใช้งาน AI', body: 'ดูว่าใครในทีมใช้ AI มากน้อยแค่ไหน', placement: 'right' },
  ],
  '/sops': [
    { selector: 'placeholder:ค้นหาคู่มือ', title: 'คู่มือการทำงาน', body: 'คลังคู่มือการทำงานของสำนักงาน ค้นหาได้จากตรงนี้', placement: 'bottom' },
  ],
  '/playbooks': [
    { selector: 'main h1', title: 'ชุดงานอัตโนมัติ', body: 'กำหนดชุดงานอัตโนมัติของคดีแต่ละประเภท แล้วนำไปใช้ตอนเปิดคดีใหม่ได้', placement: 'right' },
  ],
  '/operations': [
    { selector: 'main h1', title: 'ภาระงานทีม', body: 'ดูภาระงานของทุกคนในทีม แล้วมอบหมายงานเพิ่มให้สมดุลได้จากหน้านี้', placement: 'right' },
  ],
  '/settings': [
    { selector: '[data-tour="settings-link"]', title: 'ตั้งค่าและ LINE', body: 'แก้ไขโปรไฟล์ ตั้งการแจ้งเตือน และเชื่อมต่อ LINE ส่วนตัวเพื่อรับแจ้งเตือนนัดหมายได้ที่นี่', placement: 'left' },
  ],

  '/intake': [
    { selector: 'text:สร้างใหม่', title: 'รับเรื่อง', body: 'คัดกรองเรื่องที่ลูกความติดต่อเข้ามาก่อนตัดสินใจเปิดเป็นคดี', placement: 'left' },
  ],
  '/intake/new': [
    { selector: 'placeholder:เลขเคลม', title: 'รับเรื่องใหม่', body: 'กรอกหัวข้อเรื่องและวางข้อความจากอีเมล/แชทของลูกความ ระบบช่วยสรุปข้อเท็จจริงให้', placement: 'right' },
  ],
  '/intake/portal-submissions': [
    { selector: 'main h1', title: 'เรื่องจากพอร์ทัลลูกความ', body: 'ตรวจคำขอที่ลูกความส่งผ่านพอร์ทัลก่อนรับเข้าเป็นคดี', placement: 'right' },
  ],
  '/email-intake': [
    { selector: 'main h1', title: 'รับเรื่องจากอีเมล', body: 'อีเมลที่ดึงมาจากกล่องที่เชื่อมต่อไว้ AI ช่วยเสนอข้อมูลคดีให้ตรวจสอบก่อนรับเข้า', placement: 'right' },
  ],

  '/admin/case-types': [
    { selector: 'text:เพิ่มประเภท', title: 'ประเภทคดี', body: 'จัดการประเภทคดีของสำนักงาน กำหนดช่องข้อมูลที่ต้องกรอกตอนสร้างคดีใหม่', placement: 'bottom' },
  ],
  '/admin/courts': [
    { selector: 'main h1', title: 'ทะเบียนศาล', body: 'จัดการรายชื่อศาลที่ใช้เลือกตอนสร้างคดีและตั้งนัด', placement: 'right' },
  ],
  '/admin/deadline-rules': [
    { selector: 'main h1', title: 'กฎวันครบกำหนด', body: 'ตั้งกฎให้ระบบคำนวณวันครบกำหนดอัตโนมัติตามประเภทคดี/เหตุการณ์', placement: 'right' },
  ],
  '/admin/holidays': [
    { selector: 'main h1', title: 'วันหยุดราชการ', body: 'รายการวันหยุดที่ระบบใช้นับวันทำการตอนคำนวณกำหนดส่งงาน', placement: 'right' },
  ],
  '/admin/reimbursements': [
    { selector: 'main h1', title: 'เบิกค่าใช้จ่าย', body: 'ตรวจสอบและอนุมัติค่าใช้จ่ายที่ทีมส่งเข้ามา รวมถึงจ่ายเงินทดรองล่วงหน้าได้', placement: 'right' },
    { selector: 'text:รออนุมัติ', title: 'กรองตามสถานะ', body: 'กรองรายการเบิกจ่ายตามสถานะได้', placement: 'bottom' },
  ],
  '/admin/audit-log': [
    { selector: 'main h1', title: 'บันทึกการใช้งาน', body: 'ประวัติการใช้งานสำคัญในระบบ ใครทำอะไรเมื่อไหร่', placement: 'right' },
  ],
};
