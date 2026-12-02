# Task 5 report
Implemented: src/lib/salesDocumentsApi.js (createBillingForInstallment, resolveBillingParties, createTaxReceipt, previewCancel, cancelDocument, fetchSalesDocs, fetchDocChain, saveInstallmentPlan). salesBilling.js: ensureSalesInvoiceForQuotation delegates (returns {invoice, created}); fetchQuotationLinkedDocs now also returns taxReceipts.
TDD: RED = ERR_MODULE_NOT_FOUND for salesDocumentsApi.js; GREEN = 7/7 new tests; full suite 110 pass, 0 fail. npm run build OK.
Commit: 64257ce. Files: src/lib/salesDocumentsApi.js, src/lib/salesBilling.js, tests/salesDocumentsApi.test.js.
Concerns: fetchSalesDocs/fetchDocChain untested (need real DB shape); saveInstallmentPlan also validates plan against QT total (extra) and is not atomic (delete+insert+update); legacy BLs with null installment_seq not matched by reuse lookup (old callers may double-bill a legacy-billed QT); fetchSalesDocs search uses ilike on doc number only.

## Fix round 1
1. Legacy BL reuse: lookup no longer filters installment_seq in SQL; JS picks active row with matching seq, or (seq===1 and installment_seq null / is_legacy). Test added (note: fake client ignores .eq so this test passed pre-fix; logic verified by code path).
2. Retry loop never strips vat_point/installment_seq/installment_id/is_legacy; rethrows. Test RED (did not reject) -> GREEN.
3. saveInstallmentPlan throws billing lookup error. Test RED -> GREEN.
Commands: node --test tests/*.test.js -> 113 pass, 0 fail; npm run build OK.
