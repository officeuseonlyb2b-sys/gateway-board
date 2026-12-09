# Install the three-page PDF parser in the user's original CRM checkout.
# Keeps existing local changes and creates timestamped backups first.
$ErrorActionPreference = "Stop"
$branch = "origin/fix/real-3page-pdf-autofill-20261209"
$moduleRel = "src/lib/itinerary-costing-pdf-matrix-adaptive.ts"
$parserRel = "src/lib/itinerary-costing-pdf.ts"
$root = (& git rev-parse --show-toplevel 2>$null)
if ($LASTEXITCODE -ne 0 -or -not $root) { throw "Run inside the CRM Git checkout." }
Push-Location $root.Trim()
try {
  if (-not (Test-Path "src/routes/_authenticated/brochures/itineraries.tsx")) {
    throw "Itinerary Builder is missing. Wrong checkout."
  }
  $parser = Join-Path (Get-Location) ($parserRel -replace '/', '\')
  $module = Join-Path (Get-Location) ($moduleRel -replace '/', '\')
  if (-not (Test-Path $parser)) { throw "PDF parser source not found." }
  $stamp = Get-Date -Format "yyyyMMdd-HHmmss"
  $parserBackup = "$parser.before-3page-autofill-$stamp.bak"
  Copy-Item $parser $parserBackup
  $hadModule = Test-Path $module
  $moduleBackup = "$module.before-3page-autofill-$stamp.bak"
  if ($hadModule) { Copy-Item $module $moduleBackup }
  Write-Host "Backup: $parserBackup"
  $temp = Join-Path $env:TEMP ("crm-pdf-adaptive-" + [guid]::NewGuid().ToString("N") + ".ts")
  try {
    # Git's raw output bytes preserve UTF-8 arrows and other non-ASCII text.
    $psi = New-Object System.Diagnostics.ProcessStartInfo
    $psi.FileName = "git.exe"
    $psi.Arguments = 'show "' + $branch + ':' + $moduleRel + '"'
    $psi.UseShellExecute = $false
    $psi.RedirectStandardOutput = $true
    $psi.RedirectStandardError = $true
    $process = [System.Diagnostics.Process]::Start($psi)
    $stream = New-Object System.IO.MemoryStream
    $process.StandardOutput.BaseStream.CopyTo($stream)
    $errorText = $process.StandardError.ReadToEnd()
    $process.WaitForExit()
    if ($process.ExitCode -ne 0) { throw "Fetch the parser branch first: $errorText" }
    [System.IO.File]::WriteAllBytes($temp, $stream.ToArray())
    $newModule = [System.IO.File]::ReadAllText($temp)
    if (-not $newModule.Contains("parseThreePageCommercialMatrixPdf")) {
      throw "Downloaded parser module validation failed."
    }
    $old = [System.IO.File]::ReadAllText($parser)
    $next = $old
    $import = 'import { isThreePageCommercialMatrixPdf, parseThreePageCommercialMatrixPdf } from "@/lib/itinerary-costing-pdf-matrix-adaptive";'
    if (-not $next.Contains($import)) {
      $anchor = 'import { readLandServiceDays } from "@/lib/pdf-land-service-mapping";'
      if (-not $next.Contains($anchor)) { throw "PDF import anchor missing. No files changed." }
      $next = $next.Replace($anchor, $anchor + [Environment]::NewLine + $import)
    }
    if (-not $next.Contains("if (isThreePageCommercialMatrixPdf(fragments))")) {
      $fn = $next.IndexOf("export function parseBrochureCostingPdfFragments(")
      if ($fn -lt 0) { throw "Parser function not found. No files changed." }
      $signature = "): PdfCostingDraft {"
      $brace = $next.IndexOf($signature, $fn)
      if ($brace -lt 0) { throw "Parser signature changed. No files changed." }
      $insert = $brace + $signature.Length
      $nl = [Environment]::NewLine
      $dispatch = $nl + "  // Read 3-page Matrix by headings, not 7-page price coordinates." + $nl +
        "  if (isThreePageCommercialMatrixPdf(fragments))" + $nl +
        "    return parseThreePageCommercialMatrixPdf(fragments, fileName);" + $nl
      $next = $next.Insert($insert, $dispatch)
    }
    $utf8 = New-Object System.Text.UTF8Encoding($false)
    [System.IO.File]::WriteAllText($module, $newModule, $utf8)
    [System.IO.File]::WriteAllText($parser, $next, $utf8)
    Write-Host "PASS: Adaptive parser installed; original local day-anchor edits preserved."
    & git diff --check -- $parserRel
    if ($LASTEXITCODE -ne 0) { throw "Parser diff check failed." }
    & npm.cmd run build:dev
    if ($LASTEXITCODE -ne 0) { throw "CRM build failed. Parser files will be rolled back." }
    Write-Host "PASS: Original CRM build verified."
  }
  catch {
    Copy-Item $parserBackup $parser -Force
    if ($hadModule) { Copy-Item $moduleBackup $module -Force }
    elseif (Test-Path $module) { Remove-Item $module -Force }
    Write-Warning "Original parser restored. Problem: $_"
    throw
  }
  finally {
    if (Test-Path $temp) { Remove-Item $temp -Force }
  }
}
finally { Pop-Location }
