// วัตถุประสงค์ที่ระบบเลือกให้ตามปลายทาง/ต้นทาง (ต้องตรงกับ id ในรายการเหตุผลของแต่ละหน้า)
export const ISSUE_REASON_BY_TARGET = {
  customer: 'ขายสินค้า / ส่งมอบให้ลูกค้า',
  project: 'ตัดวัสดุไปใช้',
  office: 'ตัดวัสดุไปใช้',
  site: 'ตัดวัสดุไปใช้',
}

export const RETURN_REASON_BY_TARGET = {
  project: 'ของเหลือใช้จากโครงการ (ปิดงาน)',
  office: 'ส่งคืนเครื่องมือ / อุปกรณ์ใช้งาน',
  site: 'เบิกเกิน / หน้างานยกเลิกงาน',
}

/** เปลี่ยนปลายทาง: เปลี่ยนวัตถุประสงค์ให้ เว้นแต่ผู้ใช้เลือกเองไว้แล้ว (ไม่ใช่ค่าที่ระบบเลือกให้ปลายทางเดิม) */
export const reasonForTarget = (map, from, to, current) => (current === map[from] ? map[to] : current)
