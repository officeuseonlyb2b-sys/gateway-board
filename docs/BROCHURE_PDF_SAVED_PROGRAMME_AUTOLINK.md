# Brochure Costing PDF → existing Programme routing

The Itinerary Builder must reuse Programme identities already saved in CRM Brochure Costing / Programme Master. Staff should **not type the Programme Code/name/routing again** merely because a three-page PDF matrix omits the code.

## On PDF upload

1. Parse the original PDF's Programme name, duration and complete chronological day-wise routes and overnight cities. The PDF remains an **unapproved draft source**.
2. Read **active CRM Cloud routing registry** and verify printed name, every day's transfer, overnights, duration, start/end cities and the stored routing fingerprint. If **exactly one** matches, populate Programme Code, Name, ID and canonical fingerprint, and label the link **Cloud verified**. Do **not** infer Brochure prices, approval or Portal publication.
3. If Cloud has no exact match, use the accessible **saved local Programme Master**, **saved Brochure Costing quotations** and **Brochure Costing drafts** to recover the original Programme Code/Name, but mark these **source hints only**. Never set a canonical `programmeId` or `routingFingerprint` based solely on a local draft.
4. If the saved local Programme Master contains a unique full-route match, an authorised user may click **Verify & Sync Existing Brochure Programme**. This explicitly syncs the **original Programme ID/code/routing**, after confirmation and the protected Super Admin-only Cloud write/readback. No duplicate is intentionally created.
5. If names/routes conflict, multiple different codes match, a Cloud identity is reserved, or the backend cannot be reached, keep the PDF draft; show a plain explanation and a **Recheck saved CRM Programme** control. Never auto-link by name alone.

## Publication remains unchanged

PDF prices are reference-only until original-PDF provenance and the immutable Brochure price matrix are server confirmed. A **different authorised approver** must approve the Brochure snapshot. The existing protected Portal publish/readback, required content fields and redirect-on-success are retained.

## Local verification

After the guarded installer has added its two new files and scoped Itinerary Builder changes:

```powershell
npx tsx scripts/test-pdf-existing-programme-link.ts
npx tsx scripts/test-pdf-authoritative-brochure-review.ts
npx tsx scripts/test-pdf-reviewed-routing.ts
npm run build
```

In the browser, open an existing saved Brochure Programme (e.g. a 1N/2D Indore–Ujjain circuit), upload its original PDF, and confirm Programme Code/Name are recovered from CRM sources. When active Cloud routing is available and exactly matches, verify it is linked immediately; otherwise verify local-source hint and its explicit sync action. Confirm unapproved pricing still cannot push to Portal. For the final end-to-end Portal flow, staging database migrations, functions, correct Portal public credentials and a separately approved snapshot are still required.

The installer `scripts/apply-brochure-pdf-saved-programme-autolink.cjs` **never** resets a Git repository, rewrites other custom UI code, commits or deploys. It preflights local anchors, creates a backup and stops without changes on ambiguous modifications.
