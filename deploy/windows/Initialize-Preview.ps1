#Requires -Version 5.1
#Requires -RunAsAdministrator
[CmdletBinding()]
param(
    [Parameter(Mandatory)]
    [string]$Domain,
    [string]$PostgresService = 'postgresql-x64-17',
    [string]$NodeExe = 'C:\Program Files\nodejs\node.exe',
    [string]$DeploymentRoot = 'C:\UniProxy',
    [ValidatePattern('^[A-Za-z][A-Za-z0-9]{0,31}$')]
    [string]$ServiceName = 'UniProxyApp',
    [ValidateRange(1024, 65535)]
    [int]$Port = 3001,
    [ValidatePattern('^[a-z][a-z0-9_]{0,62}$')]
    [string]$DatabaseName = 'uniproxy',
    [ValidatePattern('^[a-z][a-z0-9_]{0,62}$')]
    [string]$DatabaseRole = 'uniproxy',
    [switch]$Sandbox
)

$ErrorActionPreference = 'Stop'
if ([Uri]::CheckHostName($Domain) -ne [UriHostNameType]::Dns -or
    $Domain -notmatch '^[a-zA-Z0-9-]+(\.[a-zA-Z0-9-]+)+$' -or
    $Domain -in 'preview.example.com','paste.ad') {
    throw 'Provide a separate public DNS hostname for the UniProxy preview.'
}

$deploymentPath = (Resolve-Path -LiteralPath $DeploymentRoot).Path
if ($Sandbox -and ($deploymentPath.TrimEnd('\') -eq 'C:\UniProxy' -or $ServiceName -eq 'UniProxyApp' -or
    $Port -in 3000,3001,5432 -or $DatabaseName -eq 'uniproxy' -or $DatabaseRole -eq 'uniproxy')) {
    throw 'Sandbox acceptance requires a separate deployment root, service, port, database, role and hostname.'
}

$app = Join-Path $deploymentPath 'app'
$services = Join-Path $deploymentPath 'services'
$caddyDirectory = Join-Path $deploymentPath 'caddy'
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
$appServicePath = Join-Path $services "$ServiceName.xml"
$otherEnv = Get-ChildItem -LiteralPath $app -Filter '.env*' -Force | Where-Object Name -ne '.env.example'
if ($otherEnv -or (Test-Path -LiteralPath $caddyPath) -or (Test-Path -LiteralPath $appServicePath)) {
    throw 'Preview configuration already exists. Review it before making changes.'
}

$caddy = Get-Content -Raw -LiteralPath "$PSScriptRoot\Caddyfile"
[xml]$appService = Get-Content -Raw -LiteralPath "$PSScriptRoot\UniProxyApp.xml"
$appService.service.id = $ServiceName
if ($Sandbox) { $appService.service.name = 'UniProxy Sandbox Acceptance' }
$appService.service.executable = (Get-Item -LiteralPath $NodeExe).FullName
$appService.service.depend = $PostgresService
$appService.service.arguments = $appService.service.arguments.Replace('--port 3001', "--port $Port")

function Read-Secret([string]$Prompt) {
    $secure = Read-Host $Prompt -AsSecureString
    try {
        if ($secure.Length -eq 0) { throw 'A value is required.' }
        return [System.Net.NetworkCredential]::new('', $secure).Password
    } finally {
        $secure.Dispose()
    }
}

function New-HexKey {
    $bytes = New-Object byte[] 32
    $random = [System.Security.Cryptography.RandomNumberGenerator]::Create()
    try { $random.GetBytes($bytes) } finally { $random.Dispose() }
    return [BitConverter]::ToString($bytes).Replace('-', '').ToLowerInvariant()
}

$password = [Uri]::EscapeDataString((Read-Secret "Password set for the PostgreSQL $DatabaseRole role"))
$proxyKey = New-HexKey
$mode = 'live'
$paymentsEnabled = 'false'
$supplierKey = $sandboxApiKey = $sandboxIpn = $callbackUrl = $credentialKeyId = $credentialKeys = ''
if ($Sandbox) {
    $mode = 'testing'
    $paymentsEnabled = 'true'
    $supplierKey = Read-Secret 'CatProxies catalog API key'
    $sandboxApiKey = Read-Secret 'NOWPayments sandbox API key'
    $sandboxIpn = Read-Secret 'NOWPayments sandbox IPN signing secret'
    if (@($supplierKey, $sandboxApiKey, $sandboxIpn) -match '[#\x22\x27$\s]|[^\x21-\x7E]') {
        throw 'API keys and IPN secret must be entered without quotes, whitespace, or dotenv metacharacters.'
    }
    $callbackUrl = "https://$Domain/api/payments/nowpayments/sandbox/ipn"
    $credentialKeyId = 'acceptance'
    $credentialKeys = @{ acceptance = (New-HexKey) } | ConvertTo-Json -Compress
}

@"
DATABASE_URL=postgresql://${DatabaseRole}:$password@127.0.0.1:5432/${DatabaseName}?schema=public
AUTH_CLIENT_IP_HEADER=x-real-ip
AUTH_TRUSTED_PROXY_KEY=$proxyKey
PROXY_MARKUP_PERCENT=12
UNIPROXY_CUSTOMER_MODE=$mode
UNIPROXY_CATALOG_SOURCE=catproxies
CATPROXIES_API_KEY=$supplierKey
CATPROXIES_SELLING_PRICE_POLICY=listed-price-provisional
UNIPROXY_SANDBOX_CHECKOUT_ENABLED=$paymentsEnabled
UNIPROXY_PRODUCTION_CHECKOUT_ENABLED=false
NOWPAYMENTS_ENABLED=$paymentsEnabled
NOWPAYMENTS_ENVIRONMENT=sandbox
NOWPAYMENTS_SANDBOX_API_KEY=$sandboxApiKey
NOWPAYMENTS_SANDBOX_IPN_SECRET=$sandboxIpn
NOWPAYMENTS_SANDBOX_IPN_CALLBACK_URL=$callbackUrl
NOWPAYMENTS_PRODUCTION_API_KEY=
NOWPAYMENTS_PRODUCTION_IPN_SECRET=
NOWPAYMENTS_PRODUCTION_IPN_CALLBACK_URL=
UNIPROXY_PROXY_CREDENTIAL_KEY_ID=$credentialKeyId
UNIPROXY_PROXY_CREDENTIAL_KEYS=$credentialKeys
"@ | Set-Content -LiteralPath $envPath -Encoding Ascii
$caddy.Replace('preview.example.com', $Domain).Replace('127.0.0.1:3001', "127.0.0.1:$Port").Replace('REPLACE_WITH_AUTH_TRUSTED_PROXY_KEY', $proxyKey) |
    Set-Content -LiteralPath $caddyPath -Encoding Ascii
$appService.Save($appServicePath)
Write-Output 'Preview configuration written. The Caddy site is ready to import.'
