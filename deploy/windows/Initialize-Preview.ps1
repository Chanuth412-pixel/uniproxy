#Requires -Version 5.1
#Requires -RunAsAdministrator
[CmdletBinding()]
param(
    [Parameter(Mandatory)]
    [string]$Domain,
    [string]$PostgresService = 'postgresql-x64-17',
    [string]$NodeExe = 'C:\Program Files\nodejs\node.exe'
)

$ErrorActionPreference = 'Stop'
if ([Uri]::CheckHostName($Domain) -ne [UriHostNameType]::Dns -or
    $Domain -notmatch '^[a-zA-Z0-9-]+(\.[a-zA-Z0-9-]+)+$' -or
    $Domain -in 'preview.example.com','paste.ad') {
    throw 'Provide a separate public DNS hostname for the UniProxy preview.'
}

$app = 'C:\UniProxy\app'
$services = 'C:\UniProxy\services'
$caddyDirectory = 'C:\UniProxy\caddy'
if (-not (Test-Path -LiteralPath "$app\package.json" -PathType Leaf) -or
    -not (Test-Path -LiteralPath $services -PathType Container) -or
    -not (Test-Path -LiteralPath $caddyDirectory -PathType Container)) {
    throw 'Create the restricted deployment directories and stage the release first.'
}
if (-not (Get-Service -Name $PostgresService | Where-Object Name -eq $PostgresService)) {
    throw 'Provide the exact PostgreSQL service name.'
}
if (-not (Test-Path -LiteralPath $NodeExe -PathType Leaf)) {
    throw 'Supply the path to the selected node.exe with -NodeExe.'
}

$envPath = Join-Path $app '.env'
$caddyPath = Join-Path $caddyDirectory 'UniProxy.caddyfile'
$appServicePath = Join-Path $services 'UniProxyApp.xml'
$otherEnv = Get-ChildItem -LiteralPath $app -Filter '.env*' -Force | Where-Object Name -ne '.env.example'
if ($otherEnv -or (Test-Path -LiteralPath $caddyPath) -or (Test-Path -LiteralPath $appServicePath)) {
    throw 'Preview configuration already exists. Review it before making changes.'
}

$caddy = Get-Content -Raw -LiteralPath "$PSScriptRoot\Caddyfile"
[xml]$appService = Get-Content -Raw -LiteralPath "$PSScriptRoot\UniProxyApp.xml"
$appService.service.executable = (Get-Item -LiteralPath $NodeExe).FullName
$appService.service.depend = $PostgresService
$securePassword = Read-Host 'Password set for the PostgreSQL uniproxy role' -AsSecureString
try {
    if ($securePassword.Length -eq 0) {
        throw 'Enter the existing password for the PostgreSQL uniproxy role.'
    }
    $password = [Uri]::EscapeDataString([System.Net.NetworkCredential]::new('', $securePassword).Password)

    $bytes = New-Object byte[] 32
    $random = [System.Security.Cryptography.RandomNumberGenerator]::Create()
    try { $random.GetBytes($bytes) } finally { $random.Dispose() }
    $proxyKey = [BitConverter]::ToString($bytes).Replace('-', '').ToLowerInvariant()

    @"
DATABASE_URL=postgresql://uniproxy:$password@127.0.0.1:5432/uniproxy?schema=public
AUTH_CLIENT_IP_HEADER=x-real-ip
AUTH_TRUSTED_PROXY_KEY=$proxyKey
PROXY_MARKUP_PERCENT=12
UNIPROXY_CUSTOMER_MODE=live
UNIPROXY_CATALOG_SOURCE=catproxies
CATPROXIES_API_KEY=
CATPROXIES_SELLING_PRICE_POLICY=listed-price-provisional
UNIPROXY_SANDBOX_CHECKOUT_ENABLED=false
NOWPAYMENTS_ENABLED=false
NOWPAYMENTS_ENVIRONMENT=sandbox
NOWPAYMENTS_SANDBOX_API_KEY=
NOWPAYMENTS_SANDBOX_IPN_SECRET=
NOWPAYMENTS_SANDBOX_IPN_CALLBACK_URL=
NOWPAYMENTS_PRODUCTION_API_KEY=
NOWPAYMENTS_PRODUCTION_IPN_SECRET=
NOWPAYMENTS_PRODUCTION_IPN_CALLBACK_URL=
UNIPROXY_PROXY_CREDENTIAL_KEY_ID=
UNIPROXY_PROXY_CREDENTIAL_KEYS=
"@ | Set-Content -LiteralPath $envPath -Encoding Ascii
    $caddy.Replace('preview.example.com', $Domain).Replace('REPLACE_WITH_AUTH_TRUSTED_PROXY_KEY', $proxyKey) |
        Set-Content -LiteralPath $caddyPath -Encoding Ascii
    $appService.Save($appServicePath)
} finally {
    $securePassword.Dispose()
}
Write-Output 'Preview configuration written. The Caddy site is ready to import.'
