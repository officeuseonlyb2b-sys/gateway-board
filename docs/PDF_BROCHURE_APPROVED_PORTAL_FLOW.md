# PDF Brochure → Independent Approval → Enchanting Portal

This feature intentionally replaces *duplicate data entry*, NOT independent
pricing verification. It connects the CRM's reviewed PDF price matrix to a
private server-authoritative snapshot and the existing protected publication
workflow.

## Flow

1. Upload the original CRM Final Quotation Review PDF to the **Itinerary Builder**. The 3-page Commercial Package Matrix parser extracts 276 final package rates for `Mahakaal Darshan`. Rates remain unapproved PDF references.
2. Review/sync the Programme. A unique Programme Code and Cloud-verified routing must exist. The itinerary package code is prefilled from its Programme code only when blank; check for uniqueness before saving.
3. In **Step 3**, review the grouped pax × transport × hotel × occupancy prices and source travel validity. Missing/nonpositive combinations are NOT invented. Select the original PDF if it was not retained in this browser session. Confirm the human review checkbox.
4. **Save PDF Brochure Pricing for Independent Approval**: the browser reparses the selected source and checks its package-price matrix matches the original imported matrix; the server SHA-256 hashes and privately stores the ORIGINAL PDF bytes. The immutable `brochure_versions` snapshot is persisted via existing service-role SQL RPC, with source identity `pdf:sha256:<hash>`. No fake generated quotation is created.
5. Use the existing **Submit Brochure Pricing for Approval** to submit the saved authoritative version. A **different** authorised Portal Pricing Approver opens the snapshot's signed PRIVATE original PDF, compares prices with the snapshot, and submits a verification method + attestation reference including the original document's first 12 SHA-256 characters.
6. Only after server approval and completing the itinerary code, Overview, Banner, Highlights, notes and missing day descriptions (as applicable) may Super Admin select **Push to Portal**. The server revalidates snapshot identity and hashes and writes public content to `portal_packages`, private prices to `portal_package_prices`.
7. The public Enchanting Portal frontend (in its separate repo) reads `portal-public-packages` when `VITE_USE_CRM_PACKAGES=true` and shows approved packages under Our Programmes. Missing hotel categories show **Price Not Available**. No actual private rates are included in the public DTO.

## Security & provenance rules

- Imported PDF = pricing evidence, not independently approved pricing.
- Real source bytes are retained in a PRIVATE Supabase Storage bucket; no public access and no Vite secret.
- Distinct staff members: snapshot approver may not approve their own submission.
- Original source PDF SHA-256, Brochure version, Programme routing fingerprint, validity, and prices are bound into an immutable server-hashed snapshot.
- Server cannot automatically verify every numeric price on the original PDF; a reviewer must inspect the private document and attest to exact values. A fabricated or unrelated PDF is not acceptable.
- Do not bypass an incomplete required itinerary field, a changed routing identity, or a rejected snapshot.
- Public packaging exposes only category availability, not raw `portal_package_prices` rows, supplier costs, commissions, or audit records.

## Local validation (no deployment)

From `C:\Users\Acer\Desktop\EnchantingCRM\gateway-board`:

```powershell
git fetch origin fix/pdf-matrix-276-price-fragments-20261208
git fetch origin feature/pdf-brochure-authoritative-publish-review-20261208
git show origin/feature/pdf-brochure-authoritative-publish-review-20261208:scripts/apply-reviewed-pdf-portal-flow.cjs |
  Set-Content -Path "$env:TEMP\apply-reviewed-pdf-portal-flow.cjs" -Encoding UTF8
node --check "$env:TEMP\apply-reviewed-pdf-portal-flow.cjs"
if ($LASTEXITCODE -ne 0) { throw "Script syntax failed" }
node "$env:TEMP\apply-reviewed-pdf-portal-flow.cjs"
if ($LASTEXITCODE -ne 0) { throw "Safe merge requires manual conflict review" }
npx tsx scripts/test-pdf-authoritative-brochure-review.ts
if ($LASTEXITCODE -ne 0) { throw "PDF scenario test failed" }
npx tsx scripts/test-portal-partial-pricing.ts
if ($LASTEXITCODE -ne 0) { throw "Price availability test failed" }
npm run build
if ($LASTEXITCODE -ne 0) { throw "Build failed" }
```

To test against the **actual** source document:
```powershell
npx tsx scripts/test-pdf-authoritative-review-from-real-file.ts "C:\path\to\New Brochure Costing1.pdf"
```

## Staging rollout order

1. Review + apply `20261208150000_reviewed_pdf_brochure_sources.sql` migration on an approved staging Supabase project. Ensure storage bucket is PRIVATE.
2. Deploy `persist-reviewed-pdf-brochure` and updated `get-portal-brochure-snapshot`, `approve-portal-brochure-snapshot`, `portal-public-packages`, and relevant publication helpers/config. Validate authenticated employee and approver permissions; test self-approval rejection, tampered source hash, altered route, and missing price scenarios.
3. Verify the existing `submit-portal-brochure-snapshot` and `publish-portal-package` Edge Functions are deployed with matching schema and routing registry.
4. Test CRM draft upload → review → separate approval → published table readback using a disposable staging package and correct destination banner.
5. Test the separate Portal repo's staging build with the same approved Supabase project and public publishable key. Inspect package list and detail. No deployment of these draft PRs to production until all tests pass.

**The GitHub changes alone do not apply SQL migrations, deploy Edge Functions, activate the public feature flag, or publish a package.**
