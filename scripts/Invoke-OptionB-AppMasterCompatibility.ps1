[CmdletBinding()]
param(
  [string]$DockerPath = 'C:\Users\Acer\AppData\Local\Programs\DockerDesktop\resources\bin\docker.exe',
  [string]$RuntimeRoot = 'C:\Users\Acer\Desktop\portalem\gateway-board-phase1a-feasibility\phase1b-optionb-local\optionb-official-runtime',
  [string]$MigrationPath,
  [string]$ResultPath,
  [switch]$PreflightOnly
)

$ErrorActionPreference = 'Stop'
$scriptDirectory = $PSScriptRoot
if ([string]::IsNullOrWhiteSpace($scriptDirectory)) {
  $invokedScriptPath = $MyInvocation.MyCommand.Path
  if (-not [string]::IsNullOrWhiteSpace($invokedScriptPath)) {
    $scriptDirectory = Split-Path -LiteralPath $invokedScriptPath -Parent
  }
}
if ([string]::IsNullOrWhiteSpace($scriptDirectory)) {
  throw 'SAFETY_STOP: Unable to resolve the helper script directory.'
}
if ([string]::IsNullOrWhiteSpace($MigrationPath)) {
  $MigrationPath = Join-Path -Path $scriptDirectory -ChildPath '..\supabase\migrations\20261121123000_app_master_state_compatibility_guard.sql'
}
if ([string]::IsNullOrWhiteSpace($ResultPath)) {
  $ResultPath = Join-Path -Path $scriptDirectory -ChildPath '..\local-evidence\optionb-app-master-state-compatibility-result.txt'
}
$MigrationPath = [IO.Path]::GetFullPath($MigrationPath)
$ResultPath = [IO.Path]::GetFullPath($ResultPath)
$expectedDbContainer = 'phase1b-optionb-db'
$expectedNetwork = 'phase1b-optionb-network'
$expectedGatewayPort = 18000
$credentialRunId = 'a9c744b261594e548fab783d6b193a28'
$credentialLabels = @('SUBMITTER', 'APPROVER', 'SUPER_ADMIN', 'B2B_AGENT')

function Fail([string]$message) { throw "SAFETY_STOP: $message" }
function Docker([string[]]$arguments) { & $DockerPath @arguments; if ($LASTEXITCODE -ne 0) { Fail "Docker command failed: $($arguments -join ' ')" } }
function Assert-AuthorizedLoopbackUrl([string]$name, [string]$value, [string]$requiredPath) {
  try { $uri = [uri]$value } catch { Fail "$name is not a valid URI." }
  $actualPath = $uri.AbsolutePath.TrimEnd('/')
  $expectedPath = $requiredPath.TrimEnd('/')
  if (-not $uri.IsAbsoluteUri -or $uri.Scheme -ne 'http' -or $uri.Host -notin @('127.0.0.1', 'localhost', '::1') -or $uri.Port -ne $expectedGatewayPort -or $uri.UserInfo -or $uri.Query -or $uri.Fragment -or $actualPath -ne $expectedPath) {
    Fail "$name is not the authorized local loopback endpoint."
  }
}
function Normalize-SqlOutput([object[]]$nativeOutput, [string]$label) {
  [string[]]$rows = @($nativeOutput | ForEach-Object { ([string]$_).Trim() } | Where-Object { $_ -and $_ -notmatch '^(NOTICE|WARNING):' })
  if ($rows.Count -ne 1) { Fail "$label returned $($rows.Count) data rows; exactly one was required." }
  return [string]$rows[0]
}
function ConvertTo-SqlRecord([object]$value, [int]$fieldCount, [string]$label) {
  if ($null -eq $value) { Fail "$label returned no data row." }
  [string]$row = [string]$value
  if ([string]::IsNullOrWhiteSpace($row)) { Fail "$label returned an empty data row." }
  [string[]]$fields = @($row -split '\|', -1)
  if ($fields.Count -ne $fieldCount) { Fail "$label returned $($fields.Count) fields; expected $fieldCount." }
  return [pscustomobject]@{ Raw = $row; Fields = $fields }
}
function Sql([string]$query, [string]$label) {
  [object[]]$nativeOutput = @($query | & $DockerPath exec -i $expectedDbContainer psql -X -q -v ON_ERROR_STOP=1 -U postgres -d postgres -At 2>&1)
  if ($LASTEXITCODE -ne 0) { Fail "Local SQL $label failed; no result was accepted." }
  return Normalize-SqlOutput $nativeOutput $label
}
function Assert-SqlParserSelfTests {
  $missing = ConvertTo-SqlRecord '|reader|admin' 3 'self-test missing-table'
  if ($missing.Fields[0] -ne '' -or $missing.Fields[1] -ne 'reader') { Fail 'SQL parser missing-table self-test failed.' }
  $empty = ConvertTo-SqlRecord 'true|8|0|1|1' 5 'self-test empty-table'
  $populated = ConvertTo-SqlRecord 'true|8|3|1|1' 5 'self-test populated-table'
  if ($empty.Fields[2] -ne '0' -or $populated.Fields[2] -ne '3') { Fail 'SQL parser count self-test failed.' }
  $caught = $false; try { [void](Normalize-SqlOutput @('one', 'two') 'self-test multi-row') } catch { $caught = $true }
  if (-not $caught) { Fail 'SQL parser multi-row self-test failed.' }
  $caught = $false; try { [void](ConvertTo-SqlRecord '' 1 'self-test empty-row') } catch { $caught = $true }
  if (-not $caught) { Fail 'SQL parser empty-row self-test failed.' }
}

if (-not (Test-Path -LiteralPath $DockerPath -PathType Leaf)) { Fail 'Expected Docker Desktop executable is unavailable.' }
if (-not (Test-Path -LiteralPath $RuntimeRoot -PathType Container)) { Fail 'Expected Option B runtime directory is unavailable.' }
if (-not (Test-Path -LiteralPath $MigrationPath -PathType Leaf)) { Fail 'Additive app_master_state migration is unavailable.' }
Assert-SqlParserSelfTests

# Refuse non-loopback configuration before talking to Docker or Postgres.
$runtimeEnv = Join-Path $RuntimeRoot '.env'
if (-not (Test-Path -LiteralPath $runtimeEnv -PathType Leaf)) { Fail 'Option B runtime .env is unavailable.' }
$envMap = @{}
Get-Content -LiteralPath $runtimeEnv | ForEach-Object {
  if ($_ -match '^([A-Z0-9_]+)=(.*)$') { $envMap[$matches[1]] = $matches[2].Trim('"') }
}
Assert-AuthorizedLoopbackUrl 'SUPABASE_PUBLIC_URL' $envMap['SUPABASE_PUBLIC_URL'] ''
Assert-AuthorizedLoopbackUrl 'API_EXTERNAL_URL' $envMap['API_EXTERNAL_URL'] '/auth/v1'
if ($envMap['API_GW_HTTP_PORT'] -ne [string]$expectedGatewayPort -or $envMap['KONG_HTTP_PORT'] -ne [string]$expectedGatewayPort) { Fail 'Option B gateway port configuration is not the authorized loopback port.' }
$composePath = Join-Path -Path $RuntimeRoot -ChildPath 'docker-compose.yml'
$compose = Get-Content -LiteralPath $composePath -Raw
if ($compose -notmatch '127\.0\.0\.1:\$\{API_GW_HTTP_PORT' -or $compose -notmatch '127\.0\.0\.1:19001:9000') { Fail 'Option B Compose file does not retain the required loopback-only gateway bindings.' }

# Credential presence only: never read, print, export, copy, or change secrets.
$credentialSource = @'
using System;
using System.Runtime.InteropServices;
public static class OptionBCredentialPresence {
  [DllImport("Advapi32.dll", EntryPoint="CredReadW", CharSet=CharSet.Unicode, SetLastError=true)]
  static extern bool CredRead(string target, UInt32 type, UInt32 flags, out IntPtr credential);
  [DllImport("Advapi32.dll", EntryPoint="CredFree")] static extern void CredFree(IntPtr credential);
  public static bool Exists(string target) { IntPtr c; if (!CredRead(target, 1, 0, out c)) return false; CredFree(c); return true; }
}
'@
if (-not ('OptionBCredentialPresence' -as [type])) { Add-Type -TypeDefinition $credentialSource -Language CSharp }
foreach ($label in $credentialLabels) {
  if (-not [OptionBCredentialPresence]::Exists("Portalem-Phase1C-$credentialRunId-$label")) { Fail "Existing protected credential is unavailable for $label under this Windows account." }
}

# Confirm the exact existing container and network; never create, start, stop, or recreate anything.
$container = (Docker @('inspect', $expectedDbContainer, '--format', '{{json .}}')) | ConvertFrom-Json
if ($container.State.Running -ne $true) { Fail 'The expected Option B database container is not running.' }
if ($container.Config.Image -notmatch '^supabase/postgres:') { Fail 'The selected container is not the expected Supabase Postgres image.' }
if (-not $container.NetworkSettings.Networks.PSObject.Properties.Name.Contains($expectedNetwork)) { Fail 'The selected container is not attached to the expected Option B network.' }
if ($container.HostConfig.NetworkMode -ne $expectedNetwork) { Fail 'The selected container has an unexpected network mode.' }

$migration = Get-Content -LiteralPath $MigrationPath -Raw
foreach ($required in @('CREATE TABLE IF NOT EXISTS public.app_master_state', 'ENABLE ROW LEVEL SECURITY', 'AS RESTRICTIVE', 'is_linked_costing_master_reader', 'is_linked_super_admin', 'public.crm_employees')) {
  if ($migration -notmatch [regex]::Escape($required)) { Fail "Migration is missing required safety contract: $required" }
}
if ($migration -match '(?im)^\s*(DROP\s+TABLE|TRUNCATE|DELETE\s+FROM|ALTER\s+TABLE\s+public\.app_master_state\s+DISABLE\s+ROW\s+LEVEL\s+SECURITY)') {
  Fail 'Migration contains a disallowed destructive or RLS-weakening statement.'
}

$schemaQuery = @"
select coalesce(to_regclass('public.crm_employees')::text, '') || '|' ||
  coalesce((select t.typname from pg_attribute a join pg_class c on c.oid=a.attrelid join pg_namespace n on n.oid=c.relnamespace join pg_type t on t.oid=a.atttypid where n.nspname='public' and c.relname='crm_employees' and a.attname='id' and not a.attisdropped), '') || '|' ||
  coalesce((select t.typname from pg_attribute a join pg_class c on c.oid=a.attrelid join pg_namespace n on n.oid=c.relnamespace join pg_type t on t.oid=a.atttypid where n.nspname='public' and c.relname='crm_employees' and a.attname='data' and not a.attisdropped), '') || '|' ||
  coalesce(to_regclass('public.app_master_state')::text, '') || '|' ||
  coalesce(to_regprocedure('public.is_linked_costing_master_reader()')::text, '') || '|' ||
  coalesce(to_regprocedure('public.is_linked_super_admin()')::text, '');
"@
$schemaRow = Sql $schemaQuery 'schema dependency check'
$schemaFields = (ConvertTo-SqlRecord $schemaRow 6 'schema dependency check').Fields
if ($schemaFields[0] -ne 'crm_employees' -or $schemaFields[1] -ne 'text' -or $schemaFields[2] -ne 'jsonb') {
  Fail 'CRM employee master prerequisite is absent or has an incompatible schema; no migration was applied.'
}
if (-not $schemaFields[3]) {
  if ($PreflightOnly) {
    $resultDirectory = Split-Path -Parent $ResultPath
    New-Item -ItemType Directory -Path $resultDirectory -Force | Out-Null
    @('RESULT=BLOCKED', 'MODE=READ_ONLY_PREFLIGHT', 'RUNTIME=OPTION_B_LOCAL_ONLY', 'REASON=APP_MASTER_STATE_SCHEMA_MISSING', "AUTHORIZATION_HELPERS_PRESENT=$([bool]($schemaFields[4] -and $schemaFields[5]))", 'ACTION=RUN_GUARDED_BOOTSTRAP_MIGRATION', 'SECRETS=NOT_READ_NOT_EXPORTED_NOT_ROTATED') | Set-Content -LiteralPath $ResultPath -Encoding utf8
    Get-Content -LiteralPath $ResultPath
    return
  }
  # The guarded migration below securely bootstraps the missing table and
  # helpers; do not query its rows, policies, or class metadata before then.
  $preFields = $null
} else {
  $preQuery = @"
select inet_server_addr()::text || '|' || current_database() || '|' ||
  to_regclass('public.app_master_state')::text || '|' ||
  (select relrowsecurity::text from pg_class where oid='public.app_master_state'::regclass) || '|' ||
  (select count(*)::text from public.app_master_state);
"@
  $preRow = Sql $preQuery 'existing app_master_state check'
  $preFields = (ConvertTo-SqlRecord $preRow 5 'existing app_master_state check').Fields
  if ($preFields[0] -notin @('127.0.0.1', '::1') -or $preFields[1] -ne 'postgres' -or $preFields[2] -ne 'app_master_state' -or $preFields[3] -ne 'true') {
    Fail 'Database identity or existing app_master_state RLS does not match the authorized Option B contract.'
  }
}

if ($PreflightOnly) {
  $resultDirectory = Split-Path -Parent $ResultPath
  New-Item -ItemType Directory -Path $resultDirectory -Force | Out-Null
  @('RESULT=PASS', 'MODE=READ_ONLY_PREFLIGHT', 'RUNTIME=OPTION_B_LOCAL_ONLY', "CONTAINER=$expectedDbContainer", 'DATABASE=postgres', "APP_MASTER_STATE_ROWS=$($preFields[4])", 'SECRETS=NOT_READ_NOT_EXPORTED_NOT_ROTATED') | Set-Content -LiteralPath $ResultPath -Encoding utf8
  Get-Content -LiteralPath $ResultPath
  return
}

# Apply only after every read-only identity and safety check passes. psql runs the
# migration's own BEGIN/COMMIT transaction and cannot receive an arbitrary SQL path.
$migration | & $DockerPath exec -i $expectedDbContainer psql -v ON_ERROR_STOP=1 -U postgres -d postgres 2>&1 | Out-Null
if ($LASTEXITCODE -ne 0) { Fail 'The additive compatibility migration failed; PostgreSQL rolled back its transaction.' }

$postQuery = @"
select concat_ws('|',
  (select relrowsecurity::text from pg_class where oid='public.app_master_state'::regclass),
  (select count(*)::text from pg_policies where schemaname='public' and tablename='app_master_state' and policyname like 'app_master_state_compatible_%'),
  (select count(*)::text from public.app_master_state),
  (select count(*)::text from public.crm_employees where data->>'role'='Super Admin' and coalesce((data->>'active')::boolean,false) and data->>'account_status'='Active'),
  (select count(*)::text from public.crm_employees where coalesce((data->>'portal_pricing_approver')::boolean,false) and coalesce((data->>'active')::boolean,false)),
  coalesce(to_regprocedure('public.is_linked_costing_master_reader()')::text,''),
  coalesce(to_regprocedure('public.is_linked_super_admin()')::text,''));
"@
$postRow = Sql $postQuery 'post-migration compatibility check'
$postFields = (ConvertTo-SqlRecord $postRow 7 'post-migration compatibility check').Fields
if ($postFields[0] -ne 'true' -or [int]$postFields[1] -lt 8 -or [int]$postFields[2] -lt 1 -or [int]$postFields[3] -lt 1 -or [int]$postFields[4] -lt 1 -or -not $postFields[5] -or -not $postFields[6]) {
  Fail 'Post-migration RLS, master-state, Super Admin, or Pricing Approver compatibility check failed.'
}

$resultDirectory = Split-Path -Parent $ResultPath
New-Item -ItemType Directory -Path $resultDirectory -Force | Out-Null
$result = @(
  'RESULT=PASS',
  'RUNTIME=OPTION_B_LOCAL_ONLY',
  "CONTAINER=$expectedDbContainer",
  'DATABASE=postgres',
  'MIGRATION=20261121123000_app_master_state_compatibility_guard.sql',
  "APP_MASTER_STATE_ROWS=$($postFields[2])",
  "RLS_GUARD_POLICIES=$($postFields[1])",
  "ACTIVE_SUPER_ADMINS=$($postFields[3])",
  "ACTIVE_PRICING_APPROVERS=$($postFields[4])",
  'CREDENTIALS=EXISTING_WINDOWS_CREDENTIAL_MANAGER_ENTRIES_PRESENT',
  'SECRETS=NOT_READ_NOT_EXPORTED_NOT_ROTATED'
)
Set-Content -LiteralPath $ResultPath -Value $result -Encoding utf8
$result -join [Environment]::NewLine
