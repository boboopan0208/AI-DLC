# Dot-sourced by dev/local.ps1. This gateway is optional and local to the Windows development workspace.

$gatewayFile = Join-Path $databaseRuntime 'gateway-local.json'
$gatewayDb = 'dlc_gateway_local'

function Get-GatewaySettings {
    if (Test-Path -LiteralPath $gatewayFile) {
        return Get-Content -LiteralPath $gatewayFile -Raw | ConvertFrom-Json
    }
}

function New-GatewayEnvironment($Settings) {
    $absolute = Split-Path $pgData
    $pythonRoot = Join-Path $absolute 'gateway-python'
    return @{
        PYTHONUTF8 = '1'; PYTHONIOENCODING = 'utf-8'
        PYTHONPATH = @($pythonRoot, (Join-Path $absolute 'prisma-launch'), (Join-Path $pythonRoot 'win32'), (Join-Path $pythonRoot 'win32/lib')) -join ';'
        Path = (Join-Path $pythonRoot 'pywin32_system32') + ';' + $env:Path
        PRISMA_QUERY_ENGINE_BINARY = Join-Path $absolute 'gateway-engines/query-engine.exe'
        PRISMA_SCHEMA_ENGINE_BINARY = Join-Path $absolute 'prisma-cli/node_modules/@prisma/engines/schema-engine-windows.exe'
        DATABASE_URL = "postgresql://${gatewayDb}:$([Uri]::EscapeDataString($Settings.password))@127.0.0.1:$($ports.database)/$gatewayDb"
        DLC_AI_GATEWAY_ADMIN_KEY = $Settings.masterKey
        LITELLM_SALT_KEY = $Settings.saltKey
        CONFIG_FILE_PATH = Join-Path $PSScriptRoot 'config.yaml'
        LITELLM_OFFLINE_MODE = 'true'; DO_NOT_TRACK = 'true'
    }
}

function Install-GatewayDependencies([string]$Python) {
    $proxy = Join-Path $local 'gateway-python'
    $client = Join-Path $local 'prisma-launch'
    $env:npm_config_cache = Join-Path $local 'npm-cache'
    $pipArgs = @('-m', 'pip', 'install', '--disable-pip-version-check', '--index-url', 'https://pypi.org/simple', '--cache-dir', (Join-Path $local 'pip-cache'))
    if (!(Test-Path -LiteralPath (Join-Path $proxy 'litellm-1.108.18.dist-info'))) {
        & $Python @pipArgs --target $proxy 'litellm[proxy]==1.108.18'
        Assert-Exit 'LiteLLM dependencies'
    }
    if (!(Test-Path -LiteralPath (Join-Path $client 'bin/prisma-client-py.exe'))) {
        & $Python @pipArgs --target $client 'prisma==0.15.0'
        Assert-Exit 'Prisma Client Python'
    }
    $prisma = Join-Path $local 'prisma-cli'
    if (!(Test-Path -LiteralPath (Join-Path $prisma 'node_modules/@prisma/engines/schema-engine-windows.exe'))) {
        & npm --prefix $prisma install --registry=https://registry.npmjs.org --no-audit --no-fund prisma@5.17.0
        Assert-Exit 'Prisma CLI'
    }
    $engines = Join-Path $local 'gateway-engines'
    $executable = Join-Path $engines 'query-engine.exe'
    if (Test-Path -LiteralPath $executable) { return }
    New-Item -ItemType Directory -Path $engines -Force | Out-Null
    $base = 'https://binaries.prisma.sh/all_commits/393aa359c9ad4a4bb28630fb5613f9c281cde053/windows/query-engine.exe.gz'
    $payload = $executable + '.gz'
    $digest = $payload + '.sha256'
    Invoke-WebRequest -Uri ($base + '.sha256') -OutFile $digest -TimeoutSec 45
    Invoke-WebRequest -Uri $base -OutFile $payload -TimeoutSec 90
    $expected = ((Get-Content -LiteralPath $digest -Raw).Trim() -split '\s+')[0]
    if ($expected -notmatch '^[a-fA-F0-9]{64}$' -or (Get-FileHash -Algorithm SHA256 -LiteralPath $payload).Hash -ne $expected) {
        throw 'The official Prisma query engine failed SHA-256 verification.'
    }
    $source = [IO.File]::OpenRead($payload)
    try {
        $target = [IO.File]::Create($executable + '.download')
        try {
            $stream = [IO.Compression.GZipStream]::new($source, [IO.Compression.CompressionMode]::Decompress)
            try { $stream.CopyTo($target) } finally { $stream.Dispose() }
        } finally { $target.Dispose() }
    } finally { $source.Dispose() }
    Move-Item -LiteralPath ($executable + '.download') -Destination $executable
}

function Invoke-GatewayEnvironment($Settings, [scriptblock]$Action) {
    $environment = New-GatewayEnvironment $Settings
    $before = @{}
    try {
        foreach ($variable in $environment.Keys) {
            $before[$variable] = [Environment]::GetEnvironmentVariable($variable)
            [Environment]::SetEnvironmentVariable($variable, $environment[$variable])
        }
        & $Action
    } finally {
        foreach ($variable in $before.Keys) { [Environment]::SetEnvironmentVariable($variable, $before[$variable]) }
    }
}

function Initialize-GatewaySchema($Settings) {
    $cluster = Get-Content -LiteralPath $databaseFile -Raw | ConvertFrom-Json
    if ((Invoke-Db 'postgres' $cluster.cluster 'postgres' @('-Atc', "SELECT 1 FROM pg_roles WHERE rolname = '$gatewayDb'")) -ne '1') {
        Invoke-Db 'postgres' $cluster.cluster 'postgres' @('-c', "CREATE ROLE $gatewayDb LOGIN PASSWORD '$($Settings.password)'") | Out-Null
    }
    if ((Invoke-Db 'postgres' $cluster.cluster 'postgres' @('-Atc', "SELECT 1 FROM pg_database WHERE datname = '$gatewayDb'")) -ne '1') {
        Invoke-Db 'postgres' $cluster.cluster 'postgres' @('-c', "CREATE DATABASE $gatewayDb OWNER $gatewayDb") | Out-Null
    }
    $absolute = Split-Path $pgData
    $generator = (Join-Path $absolute 'prisma-launch/bin/prisma-client-py.exe').Replace('\', '/')
    $proxyExtras = Join-Path $absolute 'gateway-python/litellm_proxy_extras'
    $original = Get-Content -LiteralPath (Join-Path $proxyExtras 'schema.prisma') -Raw
    $schema = Join-Path $proxyExtras 'schema-windows.prisma'
    $configuration = $original.Replace('provider = "prisma-client-py"', 'provider = "' + $generator + '"') `
        -replace 'binaryTargets = \[[^\r\n]*\]', 'binaryTargets = ["native"]'
    Set-Content -LiteralPath $schema -Value $configuration -Encoding utf8
    Invoke-GatewayEnvironment $Settings {
        $prisma = Join-Path $absolute 'prisma-cli/node_modules/prisma/build/index.js'
        & node $prisma generate --schema $schema *> (Join-Path $databaseRuntime 'gateway-generate.log')
        Assert-Exit 'Prisma client generation (see gateway-generate.log)'
        & node $prisma db push --schema $schema --skip-generate *> (Join-Path $databaseRuntime 'gateway-migration.log')
        Assert-Exit 'LiteLLM gateway database setup (see gateway-migration.log)'
    }
}

function Start-NativeGateway($Settings) {
    if (Get-OwnedProcess 'gateway') { return }
    Set-PostgresPaths
    if (Test-Port $ports.gateway) { throw "Port $($ports.gateway) is already occupied." }
    $launcher = Join-Path $PSScriptRoot 'windows_proxy.py'
    Push-Location -LiteralPath $runtime
    try {
        $child = Invoke-GatewayEnvironment $Settings {
            & $Settings.python $launcher --port $ports.gateway --detach
            Assert-Exit 'LiteLLM background launch'
        }
    } finally { Pop-Location }
    $process = Get-Process -Id ([int]$child)
    @{ id = $process.Id; started = $process.StartTime.ToUniversalTime().Ticks.ToString() } | ConvertTo-Json |
        Set-Content -LiteralPath (Join-Path $runtime 'gateway.pid.json')
    Wait-Port 'gateway'
    $uri = "http://127.0.0.1:$($ports.gateway)/model/info"
    for ($attempt = 0; $attempt -lt 15; $attempt++) {
        try {
            Invoke-RestMethod -Uri $uri -Headers @{ Authorization = 'Bearer ' + $Settings.masterKey } -TimeoutSec 2 | Out-Null
            return
        } catch {
            if (!(Get-OwnedProcess 'gateway')) { break }
            Start-Sleep -Milliseconds 500
        }
    }
    throw 'The local LiteLLM model management endpoint did not become ready. See .dlc-local/run/gateway.stderr.log.'
}

function Prepare-NativeGateway([string]$Python) {
    if ($Validation) { throw 'PrepareGateway applies to the regular local instance.' }
    $settings = Get-GatewaySettings
    if (!$Python) { $Python = if ($settings) { $settings.python } else { (Get-Command python).Source } }
    $Python = (Resolve-Path -LiteralPath $Python).Path
    Install-GatewayDependencies $Python
    Initialize-Database | Out-Null
    if (!$settings) {
        $settings = [PSCustomObject]@{ masterKey = 'sk-' + (New-LocalPassword 32); saltKey = New-LocalPassword 32
            password = New-LocalPassword 24; python = $Python; enabled = $false }
        $settings | ConvertTo-Json | Set-Content -LiteralPath $gatewayFile
    }
    $settings.python = $Python
    if (!$settings.enabled -or !(Get-OwnedProcess 'gateway')) {
        Initialize-GatewaySchema $settings
        Start-NativeGateway $settings
    }
    $settings.enabled = $true
    $settings | ConvertTo-Json | Set-Content -LiteralPath $gatewayFile
    $api = Get-OwnedProcess 'api'
    if ($api) { Stop-Process -InputObject $api; $api.WaitForExit(15000) | Out-Null }
    Start-Api
}
