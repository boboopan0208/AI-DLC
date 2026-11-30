#Requires -Version 7.0
param(
    [ValidateSet('Jdk', 'Maven', 'Postgres', 'Garnet', 'Dotnet', 'Iconify')]
    [string[]]$Component = @('Jdk', 'Maven', 'Postgres', 'Garnet', 'Dotnet', 'Iconify')
)

$ErrorActionPreference = 'Stop'
$root = Join-Path (Split-Path $PSScriptRoot) '.dlc-local'
$packages = @{
    Jdk = @{
        url = 'https://github.com/adoptium/temurin25-binaries/releases/download/jdk-25.0.5.1%2B2/OpenJDK25U-jdk_x64_windows_hotspot_25.0.5.1_2.zip'
        hash = '849d380ab0a64d9098e7d3a2de28beb73841c3b255c8284f019ccd8748c5eb5b'
        algorithm = 'SHA256'
    }
    Maven = @{
        url = 'https://dlcdn.apache.org/maven/maven-3/3.9.16/binaries/apache-maven-3.9.16-bin.zip'
        hash = 'ed41650d42485cfc243fad22158caf9cbb5dc408ce7a09ddb94dd42a019de929ca43065bfa450612cf12bf78b5cafa3884b96c090de326ff590448c933454af3'
        algorithm = 'SHA512'
    }
    Postgres = @{
        url = 'https://get.enterprisedb.com/postgresql/postgresql-17.12-2-windows-x64-binaries.zip'
        hash = '520c8c6f19abb3b31fa83ec5e486e2f769eedd7593d94e60a7cda8a5bfb4df91'
        algorithm = 'SHA256'
    }
    Garnet = @{
        url = 'https://github.com/microsoft/garnet/releases/download/v2.2.14/win-x64-based-readytorun.zip'
        hash = '8d7a99ab34fce4ecdb6c63b54db03407fd442ac083514c752fe98328897e384a'
        algorithm = 'SHA256'
    }
    Dotnet = @{
        url = 'https://builds.dotnet.microsoft.com/dotnet/Runtime/10.0.15/dotnet-runtime-10.0.15-win-x64.zip'
        hash = '06f0bedd59ae4ac722ada805a6d6bbf605bcdc790c71f59b7003878072902b5cde5dec8c40c0baa81192660d4748e9d79afdbdcb0c0ea9d6b821d0a044c4c6dd'
        algorithm = 'SHA512'
    }
    Iconify = @{
        url = 'https://registry.npmjs.org/@iconify/json/-/json-2.2.470.tgz'
        hash = 'f158128ad94252f1cbd6fac5bf0bccdcbd6c1da9181c533cb711839a74d05d0deb62d929bddc98dcbff97b0fcb58f39adbf6b816f8773b8de3862e6a6a3c92af'
        algorithm = 'SHA512'
        archiveOnly = 'iconify-json-2.2.470.tgz'
    }
}

$downloads = Join-Path $root 'downloads'
New-Item -ItemType Directory -Path $downloads -Force | Out-Null
foreach ($name in $Component) {
    $package = $packages[$name]
    $destination = Join-Path $root "tools/$name"
    $marker = Join-Path $destination '.ready'
    if ((Test-Path -LiteralPath $marker) -and (Get-Content -LiteralPath $marker -Raw).Trim() -eq $package.hash) {
        continue
    }

    $archive = Join-Path $downloads ($package.archiveOnly ?? "$name.zip")
    if (-not (Test-Path -LiteralPath $archive) -or (Get-FileHash -LiteralPath $archive -Algorithm $package.algorithm).Hash -ne $package.hash) {
        & curl.exe --fail --location --silent --show-error --retry 2 --connect-timeout 15 --max-time 300 --output $archive $package.url
        if ($LASTEXITCODE -ne 0) { throw "Could not download $name." }
    }
    if ((Get-FileHash -LiteralPath $archive -Algorithm $package.algorithm).Hash -ne $package.hash) {
        throw "Checksum mismatch for $name."
    }
    if ($package.archiveOnly) { continue }

    New-Item -ItemType Directory -Path $destination -Force | Out-Null
    & tar.exe -xf $archive -C $destination
    if ($LASTEXITCODE -ne 0) { throw "Could not extract $name." }
    Set-Content -LiteralPath $marker -Value $package.hash
    Write-Output "Prepared $name."
}
