# Backup-protected patch for the user's existing running CRM.
# Preserves existing PDF upload and local parser work.
$ErrorActionPreference = "Stop"
$ref = "origin/fix/real-3page-pdf-autofill-20261209"
$root = (& git rev-parse --show-toplevel 2>$null)
if ($LASTEXITCODE -ne 0 -or -not $root) { throw "Run this inside the existing CRM checkout." }
Push-Location $root.Trim()
$backups = @{}
$added = @()
try {
  $paths = @(
    "src/routes/_authenticated/brochures/itineraries.tsx",
    "src/lib/pdf-routing-review.ts",
    "src/lib/pdf-existing-programme-match.ts",
    "src/lib/pdf-programme-connection.ts"
  )
  $stamp = Get-Date -Format "yyyyMMdd-HHmmss"
  foreach ($relative in $paths) {
    $full = Join-Path (Get-Location) ($relative -replace '/', '\')
    if (Test-Path $full) {
      $bak = "$full.before-pdf-auto-link-$stamp.bak"
      Copy-Item $full $bak
      $backups[$full] = $bak
    } else { $added += $full }
  }
  $encoding = [System.Text.UTF8Encoding]::new($false)
  $nl = [Environment]::NewLine
  function Get-BranchSource([string]$relative) {
    $psi = New-Object System.Diagnostics.ProcessStartInfo
    $psi.FileName = "git.exe"
    $psi.Arguments = 'show "' + $ref + ':' + $relative + '"'
    $psi.RedirectStandardOutput = $true
    $psi.RedirectStandardError = $true
    $psi.UseShellExecute = $false
    $p = [System.Diagnostics.Process]::Start($psi)
    $stream = New-Object System.IO.MemoryStream
    $p.StandardOutput.BaseStream.CopyTo($stream)
    $err = $p.StandardError.ReadToEnd()
    $p.WaitForExit()
    if ($p.ExitCode -ne 0) { throw "Git source unavailable: $relative ($err)" }
    return [System.Text.Encoding]::UTF8.GetString($stream.ToArray())
  }
  foreach ($relative in $paths[1..3]) {
    $source = Get-BranchSource $relative
    if ($source.Length -lt 1000 -or -not $source.Contains("export ")) { throw "Invalid helper: $relative" }
    $full = Join-Path (Get-Location) ($relative -replace '/', '\')
    [System.IO.File]::WriteAllText($full, $source, $encoding)
  }
  $ui = Join-Path (Get-Location) "src\routes\_authenticated\brochures\itineraries.tsx"
  $src = [System.IO.File]::ReadAllText($ui)
  if (-not $src.Contains("linkVerifiedPdfProgramme")) {
    $anchor = 'import { enrichPdfItineraryFromTourMaster } from "@/lib/pdf-tour-master-enrichment";'
    if (-not $src.Contains($anchor)) { throw "Import anchor not found; existing UI not overwritten." }
    $imports = @(
      $anchor,
      'import { listCloudRoutings } from "@/lib/crm-routing-registry";',
      'import { createReviewedPdfProgramme, linkVerifiedPdfProgramme } from "@/lib/pdf-programme-connection";'
    ) -join $nl
    $src = $src.Replace($anchor, $imports)

    $begin = $src.IndexOf("  const handlePdfCosting = async (file?: File) => {")
    if ($begin -lt 0) { throw "Existing upload handler not found." }
    $end = $src.IndexOf("  const uploadCompletedCosting = async (file?: File) => {", $begin)
    if ($end -lt 0) { throw "Upload handler end not found." }
    $handler = $src.Substring($begin, $end - $begin)
    if (-not $handler.Contains("const populated: ItineraryRecord = {")) {
      throw "Local import handler changed. Refusing unsafe replacement."
    }
    if (-not $handler.Contains("      setRecord(populated);")) { throw "PDF setRecord anchor missing." }
    $handler = $handler.Replace("const populated: ItineraryRecord = {", "let populated: ItineraryRecord = {")
    $autoBlock = @'
      // Auto-link only an exact and independently saved CRM Cloud Programme.
      let cloudLinked = false;
      try {
        const cloud = await listCloudRoutings();
        const match = linkVerifiedPdfProgramme(populated, cloud, quotes, brochures, db.cities);
        if (match) {
          populated = match.record;
          cloudLinked = true;
          setProgrammes((items) => items.some((item) => item.id === match.programme.id)
            ? items : [...items, match.programme].sort((a, b) => a.code.localeCompare(b.code)));
          toast.success(match.message, { duration: 9000 });
        }
      } catch (error) {
        parsed.warnings.push("CRM Cloud Programme lookup failed: " +
          (error instanceof Error ? error.message : "Unknown error") +
          ". No unverified Programme link was assigned.");
      }
'@
    $handler = $handler.Replace("      setRecord(populated);", $autoBlock + $nl + "      setRecord(populated);")
    $src = $src.Substring(0, $begin) + $handler + $src.Substring($end)
    $action = @'
  const savePdfProgrammeFromReview = async () => {
    if (!record.importIdentity?.startsWith("crm-pdf-review:") || record.programmeId) return;
    setPdfLoading(true);
    try {
      const cloud = await listCloudRoutings(true, true);
      const confirmed = await createReviewedPdfProgramme(record, cloud);
      const saved: ItineraryRecord = { ...confirmed.record, updatedBy: actor };
      await saveItinerary(saved, { replaceRoutingSnapshot: true });
      setRecord(saved);
      setHasSelection(true);
      setRecords((items) => [saved, ...items.filter((item) => item.id !== saved.id)]);
      setProgrammes((items) => items.some((item) => item.id === confirmed.programme.id)
        ? items : [...items, confirmed.programme].sort((a, b) => a.code.localeCompare(b.code)));
      setProgrammeSearch(confirmed.programme.code + " ┬╖ " + confirmed.programme.name);
      toast.success(confirmed.message, { duration: 9000 });
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not confirm PDF Programme in CRM Cloud.");
    } finally { setPdfLoading(false); }
  };

'@
    $src = $src.Replace("  const uploadCompletedCosting = async (file?: File) => {", $action + "  const uploadCompletedCosting = async (file?: File) => {")
    $needle = "{pdfImportSummary.warnings.length > 0 && <details"
    $pos = $src.IndexOf($needle)
    if ($pos -lt 0) { throw "PDF review panel not found. Refusing unsafe replacement." }
    $lineEnd = $src.IndexOf([char]10, $pos)
    if ($lineEnd -lt 0) { throw "PDF review panel format unknown." }
    $uiAddon = @'
                      {!record.programmeId && record.importIdentity?.startsWith("crm-pdf-review:") && (
                        <div className="mt-3 rounded border border-sky-200 bg-sky-50 p-2">
                          <p className="text-xs text-sky-900">No exact saved Programme matched. Save this reviewed PDF route as a CRM Cloud Programme. Draft pricing remains unapproved.</p>
                          <Button type="button" className="mt-2" disabled={pdfLoading} onClick={() => void savePdfProgrammeFromReview()}>
                            <CloudUpload className="mr-2 h-4 w-4" />{pdfLoading ? "Saving Programme..." : "Save & Link PDF Programme"}
                          </Button>
                        </div>
                      )}
                      {record.programmeId && <p className="mt-2 text-xs font-semibold text-emerald-800">CRM Cloud Programme linked: {record.programmeCode}. {record.brochureVersionId ? "Finalized Brochure Costing linked." : "Finalize the matching Brochure Costing separately before Portal approval."}</p>}
'@
    $src = $src.Insert($lineEnd + 1, $uiAddon + $nl)
    if (-not $src.Contains("savePdfProgrammeFromReview") -or -not $src.Contains("const cloud = await listCloudRoutings()")) {
      throw "Merged source verification failed."
    }
    [System.IO.File]::WriteAllText($ui, $src, $encoding)
  }
  & npm.cmd run build:dev
  if ($LASTEXITCODE -ne 0) { throw "Build failed; original files are being restored." }
  Write-Host "PASS: PDF-to-Programme auto-link installed. Existing PDF upload code preserved."
  Write-Host "PASS: CRM development build."
} catch {
  foreach ($file in $backups.Keys) { Copy-Item $backups[$file] $file -Force }
  foreach ($file in $added) { if (Test-Path $file) { Remove-Item $file -Force } }
  Write-Warning "Restored original CRM source. Error: $_"
  throw
} finally { Pop-Location }
