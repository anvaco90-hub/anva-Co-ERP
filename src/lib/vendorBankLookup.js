import { supabase } from './supabase'

/**
 * ดึงข้อมูลบัญชีธนาคารของคู่ค้าจาก Contacts / Vendors (moved from PaymentActionModal).
 * Returns the matched vendors/contacts row, or null when none has bank details.
 */
export async function findVendorBankDetails({ vendorId, contactId, contactName }) {
  let found = null

  // 1. ลองค้นจาก vendors ก่อน
  if (vendorId) {
    const { data } = await supabase
      .from('vendors')
      .select('bank_name, bank_account_no, bank_account_name, promptpay_no, vendor_name')
      .eq('id', vendorId)
      .maybeSingle()
    if (data && (data.bank_account_no || data.promptpay_no || data.bank_name)) {
      found = data
    }
  }

  // 2. ถ้าไม่พบ หรือไม่มี vendorId ลองค้นจาก contacts
  if (!found && contactId) {
    const { data } = await supabase
      .from('contacts')
      .select('bank_name, bank_account_no, bank_account_name, promptpay_no, company_name, contact_name')
      .eq('id', contactId)
      .maybeSingle()
    if (data && (data.bank_account_no || data.promptpay_no || data.bank_name)) {
      found = data
    }
  }

  // 3. ถ้ายังไม่พบ ลองค้นจากชื่อ
  if (!found && contactName) {
    const { data: vList } = await supabase
      .from('vendors')
      .select('bank_name, bank_account_no, bank_account_name, promptpay_no, vendor_name')
      .ilike('vendor_name', `%${contactName.slice(0, 10)}%`)
      .limit(1)

    if (vList && vList.length > 0 && (vList[0].bank_account_no || vList[0].promptpay_no)) {
      found = vList[0]
    } else {
      const { data: cList } = await supabase
        .from('contacts')
        .select('bank_name, bank_account_no, bank_account_name, promptpay_no, company_name')
        .ilike('company_name', `%${contactName.slice(0, 10)}%`)
        .limit(1)
      if (cList && cList.length > 0) {
        found = cList[0]
      }
    }
  }

  return found
}
