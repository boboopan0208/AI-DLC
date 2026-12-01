#Requires -Version 7.4
param(
    [Parameter(Mandatory)]
    [ValidateSet('Prepare', 'PrepareGateway', 'Build', 'Initialize', 'StartApi', 'Start', 'Launch', 'Check', 'Stop', 'Status')]
    [string]$Action,
    [switch]$Validation,
    [string]$GatewayPython
)

$ErrorActionPreference = 'Stop'
$repo = Split-Path $PSScriptRoot
$local = Join-Path $repo '.dlc-local'
$databaseRuntime = Join-Path $local 'run'
$runtime = if ($Validation) { Join-Path $databaseRuntime 'validation' } else { $databaseRuntime }
$backend = Join-Path $local 'upstream/backend'
$frontend = Join-Path $local 'upstream/frontend'
$renderer = Join-Path $repo 'platform/render'
$cache = Join-Path $local 'm2'
$pgBin = Join-Path $local 'tools/Postgres/pgsql/bin'
$pgData = Join-Path $local 'postgres-data'
$credentialFile = Join-Path $runtime 'login.json'
$databaseFile = Join-Path $databaseRuntime 'database.json'
$databaseName = if ($Validation) { 'ai_dlc_validation' } else { 'ai_dlc' }
$ports = if ($Validation) { @{ database = 54329; cache = 46380; api = 48081; web = 3211; gateway = 49154 } } else { @{ database = 54329; cache = 46379; api = 48080; web = 3210; gateway = 49151 } }
$ports.renderer = if ($Validation) { 49159 } else { 49158 }

function Assert-Exit([string]$Operation) {
    if ($LASTEXITCODE -ne 0) { throw "$Operation failed (exit $LASTEXITCODE)." }
}

function Find-Tool([string]$Name, [string]$Executable) {
    $folder = Join-Path $local "tools/$Name"
    $tool = Get-ChildItem -LiteralPath $folder -Recurse -Filter $Executable -File -ErrorAction SilentlyContinue |
        Select-Object -First 1
    if (-not $tool) { throw "Missing $Name. Run dev/local.ps1 Prepare first." }
    return $tool.FullName
}

function Get-OwnedProcess([string]$Name, [string]$InstanceRuntime = $runtime) {
    $record = Join-Path $(if ($Name -eq 'database') { $databaseRuntime } else { $InstanceRuntime }) "$Name.pid.json"
    if (-not (Test-Path -LiteralPath $record)) { return }
    $owner = Get-Content -LiteralPath $record -Raw | ConvertFrom-Json
    $process = Get-Process -Id $owner.id -ErrorAction SilentlyContinue
    if ($process -and $process.StartTime.ToUniversalTime().Ticks -eq [long]$owner.started) { return $process }
}

function Test-Port([int]$Port) {
    $client = [System.Net.Sockets.TcpClient]::new()
    try {
        return $client.ConnectAsync('127.0.0.1', $Port).Wait(200)
    } catch {
        return $false
    } finally {
        $client.Dispose()
    }
}

function Start-OwnedProcess([string]$Name, [string]$File, [string[]]$CommandArguments, [string]$Directory, [hashtable]$Environment = @{}) {
    if (Get-OwnedProcess $Name) { return }
    if (-not (Test-Path -LiteralPath $File -PathType Leaf)) { throw "Missing executable for $Name. Run Prepare and Build." }
    if (Test-Port $ports[$Name]) { throw "Port $($ports[$Name]) is already occupied. $Name was not started." }
    $processDirectory = if ($Name -eq 'database') { $databaseRuntime } else { $runtime }
    $launch = @{
        FilePath = $File
        ArgumentList = @($CommandArguments | ForEach-Object { '"' + $_ + '"' })
        WorkingDirectory = $Directory
        Environment = $Environment
        RedirectStandardOutput = Join-Path $processDirectory "$Name.stdout.log"
        RedirectStandardError = Join-Path $processDirectory "$Name.stderr.log"
        WindowStyle = 'Hidden'
        PassThru = $true
    }
    $process = Start-Process @launch
    $process.Refresh()
    if ($process.HasExited) { throw "$Name exited. See .dlc-local/run/$Name.stderr.log." }
    @{ id = $process.Id; started = $process.StartTime.ToUniversalTime().Ticks.ToString() } | ConvertTo-Json |
        Set-Content -LiteralPath (Join-Path $processDirectory "$Name.pid.json")
}

function Wait-Port([string]$Name) {
    $deadline = [DateTime]::UtcNow.AddMinutes(3)
    while ([DateTime]::UtcNow -lt $deadline) {
        if (Test-Port $ports[$Name]) { return }
        if (-not (Get-OwnedProcess $Name)) { break }
        Start-Sleep -Milliseconds 500
    }
    throw "$Name did not start. See .dlc-local/run/$Name.stdout.log and $Name.stderr.log."
}

function Wait-Database {
    Wait-Port 'database'
    $deadline = [DateTime]::UtcNow.AddMinutes(3)
    while ([DateTime]::UtcNow -lt $deadline) {
        & (Join-Path $pgBin 'pg_isready.exe') -q -h 127.0.0.1 -p $ports.database -d postgres -U postgres -t 1
        if ($LASTEXITCODE -eq 0) { return }
        if (!(Get-OwnedProcess 'database')) { break }
        Start-Sleep -Milliseconds 500
    }
    throw 'PostgreSQL is not accepting connections. See .dlc-local/run/database.stderr.log.'
}

function Wait-Api {
    Wait-Port 'api'
    $uri = "http://127.0.0.1:$($ports.api)/admin-api/system/tenant/get-id-by-name?name=AI%20DLC"
    for ($attempt = 0; $attempt -lt 30; $attempt++) {
        try {
            $response = Invoke-RestMethod -Uri $uri -TimeoutSec 2
            if ($response.code -eq 0 -and $response.data) { return }
        } catch {
            if (-not (Get-OwnedProcess 'api')) { break }
        }
        Start-Sleep -Milliseconds 500
    }
    throw 'The tenant endpoint is not ready. See .dlc-local/run/api.stdout.log.'
}

function Wait-Web {
    Wait-Port 'web'
    $deadline = [DateTime]::UtcNow.AddMinutes(1)
    while ([DateTime]::UtcNow -lt $deadline) {
        try {
            if ((Invoke-WebRequest -Uri "http://127.0.0.1:$($ports.web)/" -TimeoutSec 3).StatusCode -eq 200) { return }
        } catch {
            if (!(Get-OwnedProcess 'web')) { break }
        }
        Start-Sleep -Milliseconds 500
    }
    throw 'Web workspace did not return HTTP 200. See .dlc-local/run/web.stderr.log.'
}

function New-LocalPassword([int]$Bytes) {
    return 'aK9' + [Convert]::ToHexString([System.Security.Cryptography.RandomNumberGenerator]::GetBytes($Bytes))
}

function Set-PostgresPaths {
    if ($local -notmatch '[^\x00-\x7f]') { return }

    # Windows PostgreSQL bootstrap must resolve its binaries and data through an ASCII path.
    $markerPath = Join-Path $databaseRuntime 'postgres-volume-id'
    if (-not (Test-Path -LiteralPath $markerPath)) {
        Set-Content -LiteralPath $markerPath -Value ([guid]::NewGuid().ToString())
    }
    $marker = (Get-Content -LiteralPath $markerPath -Raw).Trim()
    $record = Join-Path $databaseRuntime 'postgres-drive'
    if (Test-Path -LiteralPath $record) {
        $savedDrive = (Get-Content -LiteralPath $record -Raw).Trim()
        if ($savedDrive -match '^[R-Z]:$') {
            $aliasedMarker = "$savedDrive\run\postgres-volume-id"
            if ((Test-Path -LiteralPath $aliasedMarker) -and (Get-Content -LiteralPath $aliasedMarker -Raw).Trim() -eq $marker) {
                $script:pgBin = "$savedDrive\tools\Postgres\pgsql\bin"
                $script:pgData = "$savedDrive\postgres-data"
                return
            }
        }
    }
    foreach ($letter in @('Z', 'Y', 'X', 'W', 'V', 'U', 'T', 'S', 'R')) {
        $drive = "${letter}:"
        if (Test-Path -LiteralPath "$drive\") { continue }
        & subst.exe $drive $local
        if ($LASTEXITCODE -ne 0) { continue }
        $aliasedMarker = "$drive\run\postgres-volume-id"
        if (-not (Test-Path -LiteralPath $aliasedMarker) -or (Get-Content -LiteralPath $aliasedMarker -Raw).Trim() -ne $marker) {
            throw 'The local PostgreSQL drive alias could not be verified.'
        }
        Set-Content -LiteralPath $record -Value $drive
        $script:pgBin = "$drive\tools\Postgres\pgsql\bin"
        $script:pgData = "$drive\postgres-data"
        return
    }
    throw 'No drive letter is available for the local PostgreSQL path.'
}

function Invoke-Db([string]$User, [string]$Password, [string]$Database, [string[]]$PgArguments) {
    $oldPassword = $env:PGPASSWORD
    $oldEncoding = $env:PGCLIENTENCODING
    $oldOptions = $env:PGOPTIONS
    try {
        $env:PGPASSWORD = $Password
        $env:PGCLIENTENCODING = 'UTF8'
        $env:PGOPTIONS = '-c client_min_messages=warning'
        & (Join-Path $pgBin 'psql.exe') -X -w -h 127.0.0.1 -p $ports.database -U $User -d $Database -q -v ON_ERROR_STOP=1 @PgArguments
        Assert-Exit "PostgreSQL $Database command"
    } finally {
        $env:PGPASSWORD = $oldPassword
        $env:PGCLIENTENCODING = $oldEncoding
        $env:PGOPTIONS = $oldOptions
    }
}

function Initialize-Database {
    New-Item -ItemType Directory -Path $databaseRuntime -Force | Out-Null
    Set-PostgresPaths
    if (-not (Test-Path -LiteralPath $databaseFile)) {
        if (Test-Path -LiteralPath (Join-Path $pgData 'PG_VERSION')) {
            throw 'Existing PostgreSQL data has no local database credentials. Restore database.json before starting.'
        }
        @{ cluster = (New-LocalPassword 20); application = (New-LocalPassword 20) } | ConvertTo-Json |
            Set-Content -LiteralPath $databaseFile
    }
    $secrets = Get-Content -LiteralPath $databaseFile -Raw | ConvertFrom-Json
    if (-not (Test-Path -LiteralPath (Join-Path $pgData 'PG_VERSION'))) {
        $passwordFile = Join-Path (Split-Path $pgData) 'run/initdb-password'
        try {
            Set-Content -LiteralPath $passwordFile -Value $secrets.cluster
            & (Join-Path $pgBin 'initdb.exe') -D $pgData -U postgres -A scram-sha-256 --pwfile $passwordFile --encoding UTF8 --locale C |
                Out-File -LiteralPath (Join-Path $runtime 'initdb.log')
            Assert-Exit 'PostgreSQL initdb'
        } finally {
            Remove-Item -LiteralPath $passwordFile -ErrorAction SilentlyContinue
        }
    }
    Start-OwnedProcess 'database' (Join-Path $pgBin 'postgres.exe') @('-D', $pgData, '-h', '127.0.0.1', '-p', $ports.database.ToString()) $runtime
    Wait-Database

    $roleExists = Invoke-Db 'postgres' $secrets.cluster 'postgres' @('-Atc', "SELECT 1 FROM pg_roles WHERE rolname = 'dlc_dev'")
    if ($roleExists -ne '1') {
        Invoke-Db 'postgres' $secrets.cluster 'postgres' @('-c', "CREATE ROLE dlc_dev LOGIN PASSWORD '$($secrets.application)'") | Out-Null
    }
    $databaseExists = Invoke-Db 'postgres' $secrets.cluster 'postgres' @('-Atc', "SELECT 1 FROM pg_database WHERE datname = '$databaseName'")
    if ($databaseExists -ne '1') {
        Invoke-Db 'postgres' $secrets.cluster 'postgres' @('-c', "CREATE DATABASE $databaseName OWNER dlc_dev") | Out-Null
    }
    $systemExists = Invoke-Db 'dlc_dev' $secrets.application $databaseName @('-Atc', "SELECT to_regclass('public.system_users') IS NOT NULL")
    if ($systemExists -ne 't') {
        $seedSource = Get-Content -LiteralPath (Join-Path $backend 'sql/postgresql/ruoyi-vue-pro.sql') -Raw -Encoding utf8
        $seedPath = Join-Path $runtime 'yudao-postgres-seed.sql'
        # Collapse the upstream table-by-table transactions into one atomic import.
        $seedSource -replace '(?im)^[ \t]*(?:BEGIN|COMMIT);[ \t]*\r?$', '' |
            Set-Content -LiteralPath $seedPath -Encoding utf8
        Invoke-Db 'dlc_dev' $secrets.application $databaseName @('--single-transaction', '-f', $seedPath) | Out-Null
    }
    $quartzExists = Invoke-Db 'dlc_dev' $secrets.application $databaseName @('-Atc', "SELECT to_regclass('public.qrtz_locks') IS NOT NULL")
    if ($quartzExists -ne 't') {
        $quartzPath = Join-Path $backend 'sql/postgresql/quartz.sql'
        Invoke-Db 'dlc_dev' $secrets.application $databaseName @('-f', $quartzPath) | Out-Null
    }

    if (-not (Test-Path -LiteralPath $credentialFile)) {
        @{ username = 'admin'; password = (New-LocalPassword 6); tenant = 'AI DLC' } | ConvertTo-Json |
            Set-Content -LiteralPath $credentialFile
    }
    $loginSetup = Join-Path $runtime 'login-initialized'
    if (-not (Test-Path -LiteralPath $loginSetup)) {
        $login = Get-Content -LiteralPath $credentialFile -Raw | ConvertFrom-Json
        $accountSql = @"
BEGIN;
CREATE EXTENSION IF NOT EXISTS pgcrypto;
UPDATE system_tenant SET name = 'AI DLC'
    WHERE id IN (SELECT tenant_id FROM system_users WHERE username = 'admin' AND deleted = 0);
UPDATE system_users SET password = crypt('$($login.password)', gen_salt('bf', 10))
    WHERE username = 'admin' AND deleted = 0;
UPDATE system_users SET status = 1 WHERE username <> 'admin' AND deleted = 0;
COMMIT;
"@
        Invoke-Db 'dlc_dev' $secrets.application $databaseName @('-c', $accountSql) | Out-Null
        New-Item -ItemType File -Path $loginSetup | Out-Null
    }
    Get-ChildItem -LiteralPath (Join-Path $repo 'platform/db') -Filter '*.sql' -File | Sort-Object Name | ForEach-Object {
        Invoke-Db 'dlc_dev' $secrets.application $databaseName @('-f', $_.FullName) | Out-Null
    }
    return $secrets.application
}

. (Join-Path $PSScriptRoot 'gateway/windows.ps1')

function Stop-Local {
    foreach ($name in @('web', 'api', 'renderer', 'gateway', 'cache')) {
        $process = Get-OwnedProcess $name
        if ($process) {
            Stop-Process -InputObject $process
            $process.WaitForExit(15000) | Out-Null
        }
    }
    if (!$Validation -and !(Get-OwnedProcess 'api' (Join-Path $databaseRuntime 'validation')) -and (Get-OwnedProcess 'database')) {
        Set-PostgresPaths
        & (Join-Path $pgBin 'pg_ctl.exe') -D $pgData -m fast -w stop
        Assert-Exit 'PostgreSQL stop'
    }
}

function Start-Api {
    New-Item -ItemType Directory -Path $runtime -Force | Out-Null
    $jar = Join-Path $backend 'yudao-server/target/yudao-server.jar'
    if (-not (Test-Path -LiteralPath $jar)) { throw 'Run Prepare and Build before starting the API.' }
    if (-not (Test-Path -LiteralPath (Join-Path $renderer 'node_modules/pptx-automizer'))) {
        throw 'Run dev/local.ps1 Build to install the delivery renderer dependencies.'
    }
    Start-OwnedProcess 'renderer' (Get-Command node).Source @((Join-Path $renderer 'server.mjs')) $renderer @{
        DLC_RENDER_PORT = $ports.renderer.ToString(); DLC_RENDER_BIND = '127.0.0.1'
    }
    Wait-Port 'renderer'
    $dbPassword = Initialize-Database
    $garnet = Find-Tool 'Garnet' 'GarnetServer.exe'
    $garnetArgs = @('--bind', '127.0.0.1', '--port', $ports.cache.ToString(), '--lua', '--memory', '128m', '--index', '16m')
    Start-OwnedProcess 'cache' $garnet $garnetArgs $runtime @{ DOTNET_ROOT = (Join-Path $local 'tools/Dotnet') }
    Wait-Port 'cache'
    $config = [Uri]::new((Join-Path $PSScriptRoot 'application-dlc-local.yaml'))
    $runningJar = Join-Path $runtime 'yudao-server.jar'
    if (!(Get-OwnedProcess 'api')) { Copy-Item -LiteralPath $jar -Destination $runningJar -Force }
    $credentialKey = $env:DLC_AI_CREDENTIAL_KEY
    if ([string]::IsNullOrWhiteSpace($credentialKey)) {
        $keyPath = Join-Path $runtime 'model-credential-key'
        if (!(Test-Path -LiteralPath $keyPath)) {
            [Convert]::ToBase64String([System.Security.Cryptography.RandomNumberGenerator]::GetBytes(32)) |
                Set-Content -LiteralPath $keyPath -NoNewline
        }
        $credentialKey = (Get-Content -LiteralPath $keyPath -Raw).Trim()
    }
    $javaArgs = @('-Xms256m', '-Xmx1536m', '-Dfile.encoding=UTF-8', '-jar', $runningJar,
        '--spring.profiles.active=dlc-local', "--spring.config.additional-location=$($config.AbsoluteUri)")
    $apiEnvironment = @{
        DLC_DB_PASSWORD = $dbPassword; DLC_DATABASE_NAME = $databaseName; DLC_API_PORT = $ports.api.ToString(); DLC_CACHE_PORT = $ports.cache.ToString()
        DLC_AI_CREDENTIAL_KEY = $credentialKey
        DLC_RENDER_URL = "http://127.0.0.1:$($ports.renderer)"
    }
    if (!$Validation -and !$env:DLC_AI_GATEWAY_URL -and !$env:DLC_AI_GATEWAY_ADMIN_KEY) {
        $settings = Get-GatewaySettings
        if ($settings -and $settings.enabled) {
            try { Start-NativeGateway $settings }
            catch { Write-Warning 'Local LiteLLM did not start. See .dlc-local/run/gateway.stderr.log.' }
            $apiEnvironment.DLC_AI_GATEWAY_ADMIN_KEY = $settings.masterKey
        }
    }
    Start-OwnedProcess 'api' (Find-Tool 'Jdk' 'java.exe') $javaArgs $runtime $apiEnvironment
    Wait-Api
}

function Start-Workspace {
    $vite = Join-Path $frontend 'node_modules/vite/bin/vite.js'
    if (-not (Test-Path -LiteralPath $vite)) { throw 'Run Prepare before starting the web app.' }
    Start-Api
    Start-OwnedProcess 'web' (Get-Command node).Source @($vite, '--mode', 'dlc-local', '--host', '127.0.0.1', '--port', $ports.web.ToString(), '--strictPort') $frontend @{ VITE_BASE_URL = "http://127.0.0.1:$($ports.api)" }
    Wait-Web
    Write-Output "Project dashboard: http://127.0.0.1:$($ports.web)/"
}

function Test-WorkspaceModels {
    Set-PostgresPaths
    Wait-Database
    Wait-Api
    Wait-Web
    Write-Host '[OK] PostgreSQL, API and web workspace'
    if (Test-Port $ports.cache) { Write-Host '[OK] Cache' }
    if (!(Test-Port $ports.renderer)) { throw 'The delivery renderer is not running.' }
    Write-Host '[OK] Delivery renderer'
    else { throw 'The cache port is not responding.' }
    $credentials = Get-Content -LiteralPath $databaseFile -Raw | ConvertFrom-Json
    $selection = @'
SELECT COALESCE(jsonb_agg(jsonb_build_object('tenant', c.tenant_id, 'name', m->>'name', 'kind', m->>'kind',
    'connection', m->>'connection', 'pending', m->'pending', 'kimi', (m->>'baseUrl' ~* '^https://api\.moonshot\.(cn|ai)/v1/?$'
      AND m->>'providerModel' ~ '/kimi-k3\.1-pro(-highspeed)?$'),
    'deepSeek', btrim(m->>'baseUrl') ~* '^https://api\.deepseek\.com(/v1)?/?$') ORDER BY c.tenant_id, m->>'name'), '[]')
FROM dlc_ai_configuration c CROSS JOIN LATERAL jsonb_array_elements(c.document->'models') m
WHERE m->'enabled' = 'true'::jsonb;
'@
    $models = Invoke-Db 'dlc_dev' $credentials.application $databaseName @('-Atc', $selection)
    $settings = Get-GatewaySettings
    $oldGateway = $env:DLC_AI_GATEWAY_URL
    $oldAdmin = $env:DLC_AI_GATEWAY_ADMIN_KEY
    try {
        $env:DLC_AI_GATEWAY_URL = $oldGateway ?? "http://127.0.0.1:$($ports.gateway)"
        if (!$oldAdmin -and !$Validation -and !$oldGateway -and $settings -and $settings.enabled) { $env:DLC_AI_GATEWAY_ADMIN_KEY = $settings.masterKey }
        $models | & node (Join-Path $PSScriptRoot 'check-models.mjs') | Out-Host
        return $LASTEXITCODE
    } finally {
        $env:DLC_AI_GATEWAY_URL = $oldGateway
        $env:DLC_AI_GATEWAY_ADMIN_KEY = $oldAdmin
    }
}

$mutex = $null
$locked = $false
if ($Action -in @('Initialize', 'PrepareGateway', 'StartApi', 'Start', 'Launch', 'Stop')) {
    $digest = [Convert]::ToHexString([Security.Cryptography.SHA256]::HashData([Text.Encoding]::UTF8.GetBytes($repo.ToLowerInvariant())))
    $mutex = [Threading.Mutex]::new($false, "Local\AI-DLC-$digest")
    try { $locked = $mutex.WaitOne([TimeSpan]::FromMinutes(5)) } catch [Threading.AbandonedMutexException] { $locked = $true }
    if (!$locked) { $mutex.Dispose(); throw 'Another AI DLC start or stop is still running.' }
}

try {
switch ($Action) {
    'Prepare' {
        & (Join-Path $PSScriptRoot 'windows-tools.ps1')
        & node (Join-Path $PSScriptRoot 'prepare-source.mjs')
        Assert-Exit 'Upstream source preparation'
        $env:npm_config_cache = Join-Path $local 'npm-cache'
        & npx --yes pnpm@10.33.0 --dir $frontend install --frozen-lockfile --registry=https://registry.npmjs.org
        Assert-Exit 'Frontend dependencies'
    }
    'PrepareGateway' {
        Prepare-NativeGateway $GatewayPython
        Write-Output "LiteLLM Gateway: http://127.0.0.1:$($ports.gateway)"
    }
    'Build' {
        & node (Join-Path $PSScriptRoot 'prepare-source.mjs')
        Assert-Exit 'Upstream source preparation'
        & npm --prefix $renderer ci --ignore-scripts --no-audit --no-fund
        Assert-Exit 'Delivery renderer dependencies'
        $env:JAVA_HOME = Split-Path (Split-Path (Find-Tool 'Jdk' 'java.exe'))
        $maven = Find-Tool 'Maven' 'mvn.cmd'
        & $maven -B -ntp "-Dmaven.repo.local=$cache" -f (Join-Path $backend 'pom.xml') -pl yudao-server -am '-Dmaven.test.skip=true' package
        Assert-Exit 'Backend build'
    }
    'Initialize' {
        New-Item -ItemType Directory -Path $runtime -Force | Out-Null
        Initialize-Database | Out-Null
        Write-Output 'PostgreSQL is initialized.'
    }
    'StartApi' {
        Start-Api
        Write-Output "API: http://127.0.0.1:$($ports.api)"
    }
    'Start' {
        Start-Workspace
        Write-Output "Local login: $credentialFile"
    }
    'Launch' { Start-Workspace; exit (Test-WorkspaceModels) }
    'Check' { exit (Test-WorkspaceModels) }
    'Stop' { Stop-Local }
    'Status' {
        foreach ($name in @('database', 'cache', 'api', 'web', 'gateway', 'renderer')) {
            [PSCustomObject]@{ Service = $name; Port = $ports[$name]; Running = [bool](Get-OwnedProcess $name) }
        }
    }
}
} finally {
    if ($locked) { $mutex.ReleaseMutex() }
    if ($mutex) { $mutex.Dispose() }
}
