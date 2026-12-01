#Requires -Version 5.1
param(
    [ValidateSet('Launch', 'Check', 'Status', 'Stop')]
    [string]$Action = 'Launch'
)

$ErrorActionPreference = 'Stop'
$version = '7.6.9'
$checksum = 'CE7484804C0F0AD4DDA10C958E71ACDAF7EEBFB22505C1B480F89E0E9F1DA94D'
$tools = Join-Path (Split-Path $PSScriptRoot) '.dlc-local/tools'
$package = "PowerShell-$version"
$cachedHome = Join-Path $tools $package
$cachedExe = Join-Path $cachedHome 'pwsh.exe'

function Test-PowerShell([string]$Executable) {
    if (-not (Test-Path -LiteralPath $Executable -PathType Leaf)) { return $false }
    try {
        $reported = & $Executable -NoLogo -NoProfile -NonInteractive -Command '$PSVersionTable.PSVersion.ToString()' 2>$null
        $detected = [version]'0.0'
        return ($LASTEXITCODE -eq 0 -and [version]::TryParse([string]$reported, [ref]$detected) -and $detected -ge '7.4')
    } catch {
        return $false
    }
}

function Find-PowerShell {
    $candidates = @((Get-Command pwsh.exe -CommandType Application -All -ErrorAction SilentlyContinue).Source)
    foreach ($directory in @($env:ProgramW6432, $env:ProgramFiles, "$env:LOCALAPPDATA\Programs")) {
        if ($directory) { $candidates += Join-Path $directory 'PowerShell/7/pwsh.exe' }
    }
    $candidates += $cachedExe
    foreach ($candidate in ($candidates | Select-Object -Unique)) {
        if ($candidate -and (Test-PowerShell $candidate)) { return $candidate }
    }
}

function Install-PowerShell {
    New-Item -ItemType Directory -Path $tools -Force | Out-Null
    $toolsPath = (Resolve-Path -LiteralPath $tools).ProviderPath
    $pathHasher = [Security.Cryptography.SHA256]::Create()
    try { $digest = [BitConverter]::ToString($pathHasher.ComputeHash([Text.Encoding]::UTF8.GetBytes($toolsPath.ToUpperInvariant()))) }
    finally { $pathHasher.Dispose() }

    $mutex = New-Object Threading.Mutex($false, "Local\AI-DLC-PowerShell-$digest")
    $locked = $false
    $stage = $null
    try {
        try { $locked = $mutex.WaitOne([TimeSpan]::FromMinutes(6)) } catch [Threading.AbandonedMutexException] { $locked = $true }
        if (-not $locked) { throw 'Another launcher is still preparing PowerShell. Try again after it finishes.' }
        if (Test-PowerShell $cachedExe) { return $cachedExe }

        $stage = Join-Path $toolsPath ('.powershell-' + [guid]::NewGuid().ToString('N'))
        New-Item -ItemType Directory -Path $stage | Out-Null
        $archive = Join-Path $stage "$package-win-x64.zip"
        $extracted = Join-Path $stage $package
        $releaseUrl = "https://github.com/PowerShell/PowerShell/releases/download/v$version/$package-win-x64.zip"

        Write-Host "Preparing PowerShell $version for AI DLC. This download is only needed on first use."
        $curl = Join-Path $env:SystemRoot 'System32/curl.exe'
        & $curl --fail --location --silent --show-error --retry 2 --connect-timeout 15 --max-time 180 --output $archive $releaseUrl
        if ($LASTEXITCODE -ne 0) { throw 'Could not download PowerShell from GitHub. Check the network and retry.' }
        $hash = [Security.Cryptography.SHA256]::Create()
        $stream = [IO.File]::OpenRead($archive)
        try { $actual = [BitConverter]::ToString($hash.ComputeHash($stream)).Replace('-', '') }
        finally { $stream.Dispose(); $hash.Dispose() }
        if ($actual -ne $checksum) { throw 'PowerShell download failed its SHA-256 check.' }

        Add-Type -AssemblyName System.IO.Compression.FileSystem
        [IO.Compression.ZipFile]::ExtractToDirectory($archive, $extracted)
        if (-not (Test-PowerShell (Join-Path $extracted 'pwsh.exe'))) { throw 'The downloaded PowerShell runtime could not start.' }

        $stagePath = (Resolve-Path -LiteralPath $stage).ProviderPath
        $sourcePath = (Resolve-Path -LiteralPath $extracted).ProviderPath
        $targetPath = Join-Path $toolsPath $package
        if ((Split-Path $stagePath) -ne $toolsPath -or (Split-Path $sourcePath) -ne $stagePath) {
            throw 'Unexpected PowerShell staging path.'
        }
        if (Test-Path -LiteralPath $targetPath) {
            Rename-Item -LiteralPath $targetPath -NewName ($package + '.old-' + [guid]::NewGuid().ToString('N'))
        }
        [IO.Directory]::Move($sourcePath, $targetPath)
        return $cachedExe
    } finally {
        try {
            if ($stage -and (Test-Path -LiteralPath $stage -PathType Container)) {
                $stagePath = (Resolve-Path -LiteralPath $stage).ProviderPath
                if ((Split-Path $stagePath) -eq $toolsPath -and (Split-Path $stagePath -Leaf) -match '^\.powershell-[0-9a-f]{32}$') {
                    Remove-Item -LiteralPath $stagePath -Recurse -Force -ErrorAction SilentlyContinue
                }
            }
        } finally {
            if ($locked) { $mutex.ReleaseMutex() }
            $mutex.Dispose()
        }
    }
}

try {
    $powerShell = Find-PowerShell
    if (-not $powerShell) { $powerShell = Install-PowerShell }
    & $powerShell -NoLogo -File (Join-Path $PSScriptRoot 'local.ps1') -Action $Action
    exit $LASTEXITCODE
} catch {
    [Console]::Error.WriteLine("AI DLC launcher: $($_.Exception.Message)")
    exit 1
}
