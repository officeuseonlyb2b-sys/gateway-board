# Read-only browser-equivalent preflight diagnostic.
# Do NOT add Supabase service keys, bearer tokens or secrets.
$ErrorActionPreference = "Stop"
$baseUrl = "https://crm-api.enchantingmp.com/functions/v1/"
$origin = "http://localhost:5173"
$endpoints = @(
    "crm-routing-registry",
    "persist-reviewed-pdf-brochure",
    "get-portal-brochure-snapshot",
    "submit-portal-brochure-snapshot"
)

if (-not (Get-Command curl.exe -ErrorAction SilentlyContinue)) {
    throw "curl.exe is not available on this Windows machine."
}

foreach ($endpoint in $endpoints) {
    Write-Host ""
    Write-Host "=== $endpoint ===" -ForegroundColor Cyan
    $url = $baseUrl + $endpoint
    # OPTIONS is safe: it does not upload the PDF or create a Brochure snapshot.
    $lines = @(& curl.exe --silent --show-error --connect-timeout 8 --max-time 18 --request OPTIONS --dump-header - --output NUL --header "Origin: $origin" --header "Access-Control-Request-Method: POST" --header "Access-Control-Request-Headers: authorization,apikey,content-type,x-client-info" $url 2>&1)
    $exitCode = $LASTEXITCODE
    $selected = @($lines | Where-Object {
        $_ -match "^HTTP/" -or
        $_ -match "^(access-control-allow-origin|access-control-allow-headers|access-control-allow-methods|server|via|content-type|location):"
    })
    $selected | ForEach-Object { Write-Host ([string]$_) }
    if ($exitCode -ne 0) {
        Write-Host "NETWORK FAILURE: curl exit $exitCode" -ForegroundColor Red
        continue
    }
    $allowOrigin = @($selected | Where-Object { $_ -match "^access-control-allow-origin:\s*(\*|http://localhost:5173)\s*$" })
    $allowHeaders = @($selected | Where-Object { $_ -match "^access-control-allow-headers:" })
    $allowMethods = @($selected | Where-Object { $_ -match "^access-control-allow-methods:" })
    if ($allowOrigin.Count -gt 0 -and $allowHeaders.Count -gt 0 -and $allowMethods.Count -gt 0) {
        Write-Host "PASS: Browser CORS preflight headers present." -ForegroundColor Green
    } else {
        Write-Host "FAIL: Browser CORS preflight response incomplete. Check HTTP status, function deployment and reverse proxy." -ForegroundColor Yellow
    }
}
Write-Host ""
Write-Host "READ-ONLY: No changes made to CRM, Supabase, Traefik or live data." -ForegroundColor Cyan
