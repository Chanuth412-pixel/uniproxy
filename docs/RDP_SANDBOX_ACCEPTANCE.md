# UniProxy sandbox acceptance on the RDP

The customer-facing preview at `https://109-122-18-171.sslip.io` uses `C:\UniProxy\app`, service `UniProxyApp` and loopback port 3001. Run acceptance alongside it using a fresh root, database, role, Windows service and public hostname. The example hostname `uniproxy-acceptance.109-122-18-171.sslip.io` resolves to the same server. Use a hostname you control if Caddy cannot obtain a certificate for the example. Keep using the existing Caddy listener on ports 80 and 443. UniProxy acceptance binds to `127.0.0.1:3002`.

## 1. Generate sandbox credentials

1. Open the [official NOWPayments sandbox dashboard](https://account-sandbox.nowpayments.io/) and create or sign in to a sandbox account. Verify that the dashboard remains on `account-sandbox.nowpayments.io`. If prompted for a payout wallet, set a dedicated test wallet address for the chosen network. The sandbox API simulates payments. [NOWPayments sandbox API documentation](https://documenter.getpostman.com/view/7907941/T1LSCRHC?version=latest)
2. In the sandbox dashboard, open **Store Settings → API Keys**, or **Settings → Payments → API keys** in the updated dashboard. Generate a key for UniProxy acceptance. In the same sandbox account, open **Store Settings → IPN secret key** and generate the signing secret. Save both in the client’s secret store. Enter the callback URL in the dashboard if it offers a default URL. UniProxy also sends that URL on each invoice. [NOWPayments IPN instructions](https://sandbox.nowpayments.io/help/what-is/what-is-ipn) · [NOWPayments dashboard](https://nowpayments.zendesk.com/hc/en-us/articles/18399924720157-NOWPayments-dashboard)
3. Have the authorized CatProxies catalog key available for the initializer's hidden prompt. Acceptance uses its catalog and stock reads. Fulfillment runs in the local simulator.

## 2. Stage the release and configure the isolated database

From the updated local checkout, run the following in PowerShell. Copy the ZIP to `C:\Staging\uniproxy-acceptance.zip` on the RDP alongside your WinSW 2 x64 binary at `C:\Staging\WinSW-x64.exe`. The file list includes the working copy and excludes ignored files such as `.env` and generated build output.

```powershell
$release = Join-Path $env:TEMP 'uniproxy-acceptance.zip'
git ls-files --cached --others --exclude-standard -- app deploy docs prisma public scripts tests .env.example AGENTS.md eslint.config.mjs next.config.ts package.json package-lock.json prisma.config.ts tsconfig.json |
    tar.exe -a -c -f $release -T -
if ($LASTEXITCODE -ne 0) { throw 'Could not package the acceptance release.' }
```

On the RDP, use one elevated Windows PowerShell 5.1 session. Set `$nodeDir` to the supported Node.js installation used for UniProxy and `$pgAdmin` to the PostgreSQL administrator login. Keep the existing public service running.

```powershell
$ErrorActionPreference = 'Stop'
$root = 'C:\UniProxyAcceptance'
$app = Join-Path $root 'app'
$service = 'UniProxyAcceptance'
$port = 3002
$domain = 'uniproxy-acceptance.109-122-18-171.sslip.io'
$nodeDir = 'C:\UniProxy\node24'
$nodeExe = Join-Path $nodeDir 'node.exe'
$npm = Join-Path $nodeDir 'npm.cmd'
$env:Path = "$nodeDir;$env:Path"
$pgService = 'postgresql-x64-17'
$psql = 'C:\Program Files\PostgreSQL\17\bin\psql.exe'
$pgAdmin = 'postgres'
$caddyExe = 'C:\Caddy\Caddy.exe'
$caddyfile = 'C:\Caddy\Caddyfile'
$fragment = Join-Path $root 'caddy\UniProxy.caddyfile'
$winSW = Join-Path $root "services\$service.exe"

function Invoke-Checked([string]$Executable, [string[]]$Arguments) {
    & $Executable @Arguments
    if ($LASTEXITCODE -ne 0) { throw "$Executable exited with code $LASTEXITCODE." }
}

if ((Get-Service $pgService).Status -ne 'Running' -or (Get-Service UniProxyApp).Status -ne 'Running') {
    throw 'Check the existing PostgreSQL and UniProxy services before staging acceptance.'
}
if ((Test-Path -LiteralPath $root) -or (Get-Service $service -ErrorAction SilentlyContinue) -or
    (Get-NetTCPConnection -LocalPort $port -State Listen -ErrorAction SilentlyContinue) -or
    $domain -eq '109-122-18-171.sslip.io') { throw 'Choose unused acceptance resources.' }

Invoke-Checked $psql @('-X', '-h', '127.0.0.1', '-p', '5432', '-U', $pgAdmin, '-d', 'postgres', '-W',
    '-v', 'ON_ERROR_STOP=1', '-c', 'CREATE ROLE uniproxy_acceptance LOGIN;',
    '-c', '\password uniproxy_acceptance', '-c', 'CREATE DATABASE uniproxy_acceptance OWNER uniproxy_acceptance;',
    '-c', 'REVOKE CONNECT, TEMPORARY ON DATABASE uniproxy_acceptance FROM PUBLIC;')
Invoke-Checked $psql @('-X', '-h', '127.0.0.1', '-p', '5432', '-U', 'uniproxy_acceptance', '-d', 'uniproxy_acceptance', '-W',
    '-c', 'SELECT current_database(), current_user;')

New-Item -ItemType Directory -Path $root | Out-Null
Invoke-Checked icacls.exe @($root, '/inheritance:r', '/grant:r', '*S-1-5-18:(OI)(CI)F', '*S-1-5-32-544:(OI)(CI)F')
New-Item -ItemType Directory -Path $app,"$root\services","$root\caddy","$root\logs","$root\logs\app" | Out-Null
Expand-Archive -LiteralPath 'C:\Staging\uniproxy-acceptance.zip' -DestinationPath $app
Copy-Item -LiteralPath 'C:\Staging\WinSW-x64.exe' -Destination $winSW
& "$app\deploy\windows\Initialize-Preview.ps1" -Sandbox -Domain $domain -DeploymentRoot $root `
    -ServiceName $service -Port $port -PostgresService $pgService -NodeExe $nodeExe `
    -DatabaseName uniproxy_acceptance -DatabaseRole uniproxy_acceptance
```

The database check should return `uniproxy_acceptance` for both fields. Enter the password just set for that database role at the initializer's hidden prompt. The initializer also prompts for the three provider values and generates the Caddy proxy key and sandbox credential download keyring. The resulting `C:\UniProxyAcceptance\app\.env` includes the settings below. Keep this file under its restricted ACL and use a fresh PowerShell or clear any conflicting inherited UniProxy environment variables before running npm or configuring WinSW.

```dotenv
UNIPROXY_CUSTOMER_MODE=testing
UNIPROXY_CATALOG_SOURCE=catproxies
CATPROXIES_API_KEY=<authorized catalog key>
CATPROXIES_SELLING_PRICE_POLICY=listed-price-provisional
PROXY_MARKUP_PERCENT=12
UNIPROXY_SANDBOX_CHECKOUT_ENABLED=true
NOWPAYMENTS_ENABLED=true
NOWPAYMENTS_ENVIRONMENT=sandbox
NOWPAYMENTS_SANDBOX_API_KEY=<sandbox key>
NOWPAYMENTS_SANDBOX_IPN_SECRET=<sandbox signing secret>
NOWPAYMENTS_SANDBOX_IPN_CALLBACK_URL=https://uniproxy-acceptance.109-122-18-171.sslip.io/api/payments/nowpayments/sandbox/ipn
```

## 3. Build and start the acceptance service

```powershell
Set-Location -LiteralPath $app
Invoke-Checked $npm @('ci', '--include=dev')
Invoke-Checked $npm @('run', 'payments:sandbox:check')
Invoke-Checked $npm @('run', 'db:generate')
Invoke-Checked $npm @('run', 'db:migrate')
Invoke-Checked $npm @('run', 'supplier:verify')
$env:NEXT_TELEMETRY_DISABLED = '1'
Invoke-Checked $npm @('run', 'build')

Invoke-Checked $winSW @('install')
$account = "NT SERVICE\$service"
Invoke-Checked sc.exe @('config', $service, 'obj=', $account, 'start=', 'demand')
Invoke-Checked icacls.exe @($root, '/grant:r', "${account}:RX")
Invoke-Checked icacls.exe @("$root\services", '/grant:r', "${account}:(OI)(CI)RX")
Invoke-Checked icacls.exe @($app, '/grant:r', "${account}:(OI)(CI)RX")
Invoke-Checked icacls.exe @("$app\.next", '/grant:r', "${account}:(OI)(CI)M")
Invoke-Checked icacls.exe @("$root\logs", '/grant:r', "${account}:RX")
Invoke-Checked icacls.exe @("$root\logs\app", '/grant:r', "${account}:(OI)(CI)M")
if ($nodeDir -eq 'C:\UniProxy\node24') {
    Invoke-Checked icacls.exe @('C:\UniProxy', '/grant:r', "${account}:RX")
    Invoke-Checked icacls.exe @($nodeDir, '/grant:r', "${account}:(OI)(CI)RX")
}
Start-Service $service
& "$app\deploy\windows\Test-Preview.ps1" -Port $port
Get-NetTCPConnection -State Listen -LocalPort $port | Select-Object LocalAddress,LocalPort
```

## 4. Protect the preview and expose the signed callback

Use Caddy 2.8 or later for `basic_auth`. Use the working directory and configuration environment of the existing Caddy instance. If its admin API is disabled, pause the public setup and arrange an approved maintenance window. The steps below use a validated hot reload. [Caddy Basic Auth](https://caddyserver.com/docs/caddyfile/directives/basic_auth) · [Caddy reload](https://caddyserver.com/docs/command-line#caddy-reload)

```powershell
# Enter a new preview password at Caddy's prompt. The variable receives its hash.
$previewHash = (& $caddyExe hash-password | Out-String).Trim()
if ($LASTEXITCODE -ne 0 -or $previewHash -notmatch '^\$2[aby]\$\d{2}\$[./A-Za-z0-9]{53}$') { throw 'Caddy password hashing failed.' }
$config = Get-Content -LiteralPath $fragment -Raw
$config = $config -replace '(?m)^([\t ]*)# ([\t ]*(?:basic_auth @previewProtected \{|preview REPLACE_WITH_BCRYPT_HASH|\}))[\t ]*\r?$', '$1$2'
if ($config -notmatch '(?m)^\s*basic_auth @previewProtected \{') { throw 'Preview authentication was not configured.' }
[IO.File]::WriteAllText($fragment, $config.Replace('REPLACE_WITH_BCRYPT_HASH', $previewHash))
Remove-Variable previewHash,config

$caddyProcess = @(Get-CimInstance Win32_Process -Filter "Name='Caddy.exe'" | Where-Object ExecutablePath -eq $caddyExe)
if ($caddyProcess.Count -ne 1) { throw 'Identify the running Caddy process first.' }
$owner = Invoke-CimMethod -InputObject $caddyProcess[0] -MethodName GetOwnerSid
if ($owner.ReturnValue -ne 0 -or !$owner.Sid) { throw 'Could not identify the Caddy process account.' }
if ($owner.Sid -ne 'S-1-5-18') {
    Invoke-Checked icacls.exe @($root, '/grant:r', "*$($owner.Sid):RX")
    Invoke-Checked icacls.exe @("$root\caddy", '/grant:r', "*$($owner.Sid):(OI)(CI)RX")
}

$import = 'import C:/UniProxyAcceptance/caddy/UniProxy.caddyfile'
if (Select-String -LiteralPath $caddyfile -SimpleMatch $import -Quiet) { throw 'Acceptance is already imported.' }
$backup = Join-Path $root "Caddyfile.before-acceptance-$(Get-Date -Format yyyyMMdd-HHmmss)"
Copy-Item -LiteralPath $caddyfile -Destination $backup
Push-Location -LiteralPath (Split-Path -Parent $caddyfile)
try {
    [IO.File]::AppendAllText($caddyfile, "`r`n`r`n$import`r`n")
    Invoke-Checked $caddyExe @('validate', '--config', $caddyfile, '--adapter', 'caddyfile')
    Invoke-Checked $caddyExe @('reload', '--config', $caddyfile, '--adapter', 'caddyfile')
} catch {
    Copy-Item -LiteralPath $backup -Destination $caddyfile -Force
    throw
} finally {
    Pop-Location
}
Get-Service UniProxyApp,$service
```

From outside the RDP network, verify the acceptance homepage returns `401` with `WWW-Authenticate`, `/api/health/ready` returns `404`, and the unsigned callback returns `401` with JSON `{"error":"Invalid signature"}`. This last response must have no `WWW-Authenticate` header. A `503` means the callback configuration or app is unavailable. A `401` challenge at the callback means that an authentication layer is intercepting delivery.

```powershell
$domain = 'uniproxy-acceptance.109-122-18-171.sslip.io'
curl.exe -sS -i --max-time 15 "https://$domain/"
curl.exe -sS -i --max-time 15 "https://$domain/api/health/ready"
curl.exe -sS -i --max-time 15 -H 'Content-Type: application/json' --data-binary '{}' `
    "https://$domain/api/payments/nowpayments/sandbox/ipn"
curl.exe -sS -o NUL -w '%{http_code}\n' --max-time 15 'https://109-122-18-171.sslip.io/'
```

## 5. Complete one hosted acceptance transaction

Open the acceptance hostname with the Caddy username `preview` and the password you set. Register a new customer, choose an IPv6 package, confirm the quote, and select **Pay in sandbox**. Verify the invoice amount and the return to **Payment History**. Follow the [sandbox workflow](PAYMENT_INTEGRATION.md#manual-sandbox-checkout-and-ipn-verification) for the provider simulation and the signed callback. The provider documentation also describes a test case for payment by invoice if the hosted sandbox interface cannot complete the simulation. Record which flow was exercised and keep the invoice and payment IDs for reconciliation. [NOWPayments sandbox API documentation](https://documenter.getpostman.com/view/7907941/T1LSCRHC?version=latest)

```powershell
Set-Location -LiteralPath $app
Invoke-Checked $npm @('run', 'payments:reconcile', '--', '--dry-run')
Invoke-Checked $npm @('run', 'payments:reconcile', '--', '--run-sandbox')
Invoke-Checked $npm @('run', 'payments:reconcile', '--', '--run-settlement-sandbox')
Invoke-Checked $npm @('run', 'fulfillment:worker', '--', '--once')
```

Check for **Paid** in Payments and Orders and an owner-only sandbox credential download in **My Proxies**. The simulated host ends in `.invalid`. If the provider delivers later statuses asynchronously, rerun reconciliation and settlement after the signed `finished` callback arrives. A browser return alone leaves the order pending.

To withdraw acceptance, remove only the acceptance import, validate and hot-reload Caddy from its existing working directory, then run `Stop-Service UniProxyAcceptance`. Preserve the isolated database and restricted configuration for investigation. [Production activation blockers and client decisions](COMMERCIAL_LAUNCH.md#client-and-provider-decisions)
