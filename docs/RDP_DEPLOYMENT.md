# UniProxy Windows RDP preview deployment

Use elevated Windows PowerShell 5.1 on the client's Windows Server 2022 Standard x64 host (4 cores, 8 GB RAM). PASTE.AD already uses port 3000. UniProxy will run at `127.0.0.1:3001` behind the existing Caddy instance. The deployment uses PostgreSQL 17.12 at `127.0.0.1:5432` and the existing `uniproxy` database and role. See [Commercial launch](COMMERCIAL_LAUNCH.md) before using the release on a customer hostname.

To verify hosted sandbox payments beside the existing customer-facing deployment, use the [isolated RDP acceptance setup](RDP_SANDBOX_ACCEPTANCE.md).

## 1. Check the host and stage the release

Choose a distinct preview hostname and point its DNS A record at the server. Publish an AAAA record only if the server is reachable over IPv6. Use the existing public Caddy listeners on TCP 80 and 443. Keep TCP 3001 and 5432 off public ingress. Connect directly to Caddy for the preview so the authentication rate limiter receives the client IP from Caddy's socket peer.

Stage the release ZIP with `package.json`, `package-lock.json` and the source at its root. Include only `.env.example` among environment files and exclude `node_modules` and `.next`. Put the [WinSW 2 x64 executable](https://github.com/winsw/winsw/releases) at `C:\Staging\WinSW-x64.exe`. Run the blocks in the same elevated PowerShell session.

```powershell
$ErrorActionPreference = 'Stop'
$root = 'C:\UniProxy'
$app = "$root\app"
$services = "$root\services"
$caddyExe = 'C:\Caddy\Caddy.exe'
$caddyfile = 'C:\Caddy\Caddyfile'
$pgService = 'postgresql-x64-17'
$pgBin = 'C:\Program Files\PostgreSQL\17\bin'
$domain = 'preview.example.com'   # Replace with the public preview hostname.

function Invoke-Checked([string]$Executable, [string[]]$Arguments) {
    & $Executable @Arguments
    if ($LASTEXITCODE -ne 0) { throw "$Executable failed with exit code $LASTEXITCODE." }
}

if ((Get-Service -Name $pgService).Status -ne 'Running') {
    throw 'The existing PostgreSQL service must be running.'
}
if (Get-NetTCPConnection -State Listen -LocalPort 3001 -ErrorAction SilentlyContinue) {
    throw 'Port 3001 is already in use.'
}
Invoke-Checked curl.exe @('-fsS', '-o', 'NUL', 'https://paste.ad/')
Invoke-Checked "$pgBin\psql.exe" @('-h', '127.0.0.1', '-p', '5432', '-U', 'uniproxy', '-d', 'uniproxy', '-W', '-c', 'SELECT current_database(), current_user;')

New-Item -ItemType Directory -Path $root
Invoke-Checked icacls.exe @($root, '/inheritance:r', '/grant:r', '*S-1-5-18:(OI)(CI)F', '*S-1-5-32-544:(OI)(CI)F')
New-Item -ItemType Directory -Path $app,$services,"$root\caddy","$root\logs","$root\logs\app"
Expand-Archive -LiteralPath 'C:\Staging\uniproxy-release.zip' -DestinationPath $app
Copy-Item -LiteralPath 'C:\Staging\WinSW-x64.exe' -Destination "$services\UniProxyApp.exe"
```

The database check should report `uniproxy` for both fields. Use a fresh `C:\UniProxy` directory for these first-deployment commands.

### Upgrade an existing acceptance preview

Use the existing WinSW service, Node.js installation, restricted `app\.env`, and Caddy site. Back up the database with the command in section 3 before upgrading. Stop `UniProxyFulfillment` if it is running, then stop `UniProxyApp`. Stage the reviewed source release in the service's app directory, preserving the restricted `.env` and its ACLs. For sandbox acceptance, confirm the environment points to the isolated database, sets `UNIPROXY_CUSTOMER_MODE=testing`, and uses sandbox-only payment credentials. Run these commands from an elevated PowerShell session after staging. Use the Node.js path configured in the existing WinSW service.

```powershell
$app = 'C:\UniProxy\app'
$nodeDir = 'C:\UniProxy\node24'
$env:Path = "$nodeDir;$env:Path"
$npm = Join-Path $nodeDir 'npm.cmd'
Set-Location $app

& $npm ci --include=dev
if ($LASTEXITCODE -ne 0) { throw 'Dependency installation failed.' }
foreach ($task in 'db:generate', 'db:migrate', 'supplier:verify', 'build') {
    & $npm run $task
    if ($LASTEXITCODE -ne 0) { throw "Release check failed during $task." }
}
Start-Service UniProxyApp
& "$app\deploy\windows\Test-Preview.ps1" -Port 3001
```

Check the public HTTPS callback from outside the preview network using [the callback probe](#sandbox-callback-through-preview-authentication). Then use the [sandbox runbook](PAYMENT_INTEGRATION.md#manual-sandbox-checkout-and-ipn-verification) to verify one signed provider delivery, settlement and simulated fulfillment on the acceptance database.

## 2. Select Node.js and configure the preview

The client's Node.js 26.13.1 satisfies the engine ranges declared by the pinned Next.js 16.4.6 and Prisma 7.10.1 packages. Prisma 7.10.1's preinstall check still warns on Node.js 26, and the Prisma 7 support table lists Node.js 24. Use the latest supported Node.js 24 x64 Windows ZIP for UniProxy. Extract it in staging and copy its contents as shown below. Keep the installed Node.js 26.13.1 and npm 11.20.0 for PASTE.AD. [Prisma 7 system requirements](https://www.prisma.io/docs/orm/v7/reference/system-requirements) · [Node.js downloads](https://nodejs.org/en/download)

```powershell
$nodeDir = "$root\node24"
New-Item -ItemType Directory -Path $nodeDir
# Replace the version in this path with the extracted ZIP's directory name.
Copy-Item -Path 'C:\Staging\node-v24.x.y-win-x64\*' -Destination $nodeDir -Recurse

$nodeExe = Join-Path $nodeDir 'node.exe'
$npm = Join-Path $nodeDir 'npm.cmd'
$env:Path = "$nodeDir;$env:Path"
Invoke-Checked $nodeExe @('--version')
Invoke-Checked $nodeExe @('-p', 'process.arch')
Invoke-Checked $npm @('--version')
```

Expect Node.js `v24.x.y` and architecture `x64`. To qualify the installed Node.js 26 with the install, build and preview checks below, skip the first three lines of the block and set `$nodeDir = Split-Path (Get-Command node.exe -CommandType Application).Source` before resolving `$nodeExe` and `$npm`. Use the same selection for npm, Prisma and the service. The PATH change applies to this PowerShell session. WinSW uses the absolute executable path.

Run the initializer and enter the existing database password at its hidden prompt. The initializer URL-encodes the password for Prisma and generates one proxy key for the app and the Caddy site fragment. If Windows blocks the downloaded script, review it and use `Unblock-File -LiteralPath "$app\deploy\windows\Initialize-Preview.ps1"`.

```powershell
& "$app\deploy\windows\Initialize-Preview.ps1" -Domain $domain -PostgresService $pgService -NodeExe $nodeExe
```

The initializer produces `app\.env`, `services\UniProxyApp.xml` and `caddy\UniProxy.caddyfile` under the restricted root. Keep a single root `.env` and keep its settings out of machine and user environment overrides. Inherited process variables take precedence over `.env`. Preserve the file ACLs and keep the values out of shell arguments, transcripts, browser-prefixed variables and source control.

The initializer selects live customer mode and the CatProxies catalog with both payment flags disabled. Set a read-only `CATPROXIES_API_KEY` and keep `CATPROXIES_SELLING_PRICE_POLICY=listed-price-provisional` and `PROXY_MARKUP_PERCENT=12` in the restricted app `.env`. Run `npm.cmd run supplier:verify` from the app directory and restart UniProxyApp so it reads the same configuration. An isolated instance with `UNIPROXY_CUSTOMER_MODE=testing` and `UNIPROXY_CATALOG_SOURCE=temporary` can still create test orders. Datacenter allocations depend on current supplier stock.

Enable only sandbox checkout for an isolated acceptance instance. Use the sandbox credentials and HTTPS callback from [the sandbox runbook](PAYMENT_INTEGRATION.md#manual-sandbox-checkout-and-ipn-verification). Leave production credentials and production payment activation out of the acceptance environment.

## 3. Back up the database, migrate and build

Run these steps from the staging session using the selected npm. Schedule the production build for a quieter period on the shared host.

```powershell
Set-Location $app
$dbBackup = "$root\uniproxy-before-preview-$(Get-Date -Format 'yyyyMMdd-HHmmss').dump"
Invoke-Checked "$pgBin\pg_dump.exe" @('-h', '127.0.0.1', '-p', '5432', '-U', 'uniproxy', '-d', 'uniproxy', '-W', '-Fc', '-f', $dbBackup)
Invoke-Checked $npm @('ci', '--include=dev')
Invoke-Checked $npm @('run', 'db:generate')
Invoke-Checked $npm @('run', 'db:migrate')
Invoke-Checked $npm @('run', 'build')
```

Use an unused email address and a password of 16 to 128 characters to create the administrator.

```powershell
$env:ADMIN_EMAIL = Read-Host 'Administrator email'
$adminPassword = Read-Host 'Administrator password' -AsSecureString
try {
    $env:ADMIN_PASSWORD = [System.Net.NetworkCredential]::new('', $adminPassword).Password
    Invoke-Checked $npm @('run', 'admin:create')
} finally {
    Remove-Item Env:ADMIN_EMAIL,Env:ADMIN_PASSWORD -ErrorAction SilentlyContinue
    $adminPassword.Dispose()
}
```

## 4. Install and start the UniProxy Windows service

WinSW registers UniProxyApp in Manual mode for setup. Configure automatic startup under the virtual account `NT SERVICE\UniProxyApp` before starting it. The service depends on `postgresql-x64-17` and WinSW is configured to restart it on failure. The service account reads the app, including `.env`, and writes to the Next.js build/cache tree and its own logs. [Windows service configuration](https://learn.microsoft.com/en-us/windows-server/administration/windows-commands/sc-config)

```powershell
Invoke-Checked "$services\UniProxyApp.exe" @('install')
$appAccount = 'NT SERVICE\UniProxyApp'
Invoke-Checked sc.exe @('config', 'UniProxyApp', 'obj=', $appAccount, 'start=', 'auto')

Invoke-Checked icacls.exe @($root, '/grant:r', "$($appAccount):RX")
Invoke-Checked icacls.exe @($services, '/grant:r', "$($appAccount):(OI)(CI)RX")
Invoke-Checked icacls.exe @($app, '/grant:r', "$($appAccount):(OI)(CI)RX")
Invoke-Checked icacls.exe @("$app\.next", '/grant:r', "$($appAccount):(OI)(CI)M")
Invoke-Checked icacls.exe @("$root\logs", '/grant:r', "$($appAccount):RX")
Invoke-Checked icacls.exe @("$root\logs\app", '/grant:r', "$($appAccount):(OI)(CI)M")
if ($nodeDir -eq "$root\node24") {
    Invoke-Checked icacls.exe @($nodeDir, '/grant:r', "$($appAccount):(OI)(CI)RX")
}

Start-Service UniProxyApp
```

Once Next.js is ready, confirm it answers on loopback before changing Caddy.

```powershell
Invoke-Checked curl.exe @('-fsS', '-o', 'NUL', 'http://127.0.0.1:3001/')
Get-NetTCPConnection -State Listen -LocalPort 3001
```

## 5. Add the preview site to the existing Caddy instance

Confirm `C:\Caddy\Caddyfile` is the configuration used by the running Caddy instance and the selected hostname is available. Review any existing imports and site blocks. Use Caddy's existing working directory and configuration environment if its other sites rely on them.

The preview fragment configures only the selected hostname. Caddy overwrites the inbound `X-Real-IP` and `X-UniProxy-Proxy-Key` headers with the connection address and the generated secret before forwarding to `127.0.0.1:3001`. Keep the fragment and Caddy's admin endpoint private. Avoid debug logging that records upstream request headers. [Caddy import](https://caddyserver.com/docs/caddyfile/directives/import) · [Caddy reverse proxy](https://caddyserver.com/docs/caddyfile/directives/reverse_proxy)

Allow the current Caddy process identity to read the fragment directory. Caddy needs read access only to the import.

```powershell
$caddyProcess = @(Get-CimInstance Win32_Process -Filter "Name='Caddy.exe'" |
    Where-Object ExecutablePath -eq $caddyExe)
if ($caddyProcess.Count -ne 1) { throw 'Identify the running Caddy instance before continuing.' }
$caddyProcess | Select-Object ProcessId,CommandLine
$caddyOwner = Invoke-CimMethod -InputObject $caddyProcess[0] -MethodName GetOwnerSid
if ($caddyOwner.ReturnValue -ne 0 -or !$caddyOwner.Sid) {
    throw 'Could not determine the current Caddy process identity.'
}
if ($caddyOwner.Sid -ne 'S-1-5-18') {
    Invoke-Checked icacls.exe @($root, '/grant:r', "*$($caddyOwner.Sid):RX")
    Invoke-Checked icacls.exe @("$root\caddy", '/grant:r', "*$($caddyOwner.Sid):(OI)(CI)RX")
}
```

Back up the original Caddyfile and append the import once, outside the existing site and global blocks. Validate the complete configuration and reload the running instance. For a custom admin listener, use the existing address with `caddy reload --address` as needed. If the current configuration sets `admin off`, omit the reload line and schedule a restart using the host's existing Caddy service or task after validation. That restart briefly interrupts PASTE.AD. [Caddy validation and reload](https://caddyserver.com/docs/command-line#caddy-reload)

```powershell
$caddyBackup = "$root\Caddyfile.before-uniproxy-$(Get-Date -Format 'yyyyMMdd-HHmmss')"
Copy-Item -LiteralPath $caddyfile -Destination $caddyBackup
try {
    [IO.File]::AppendAllText($caddyfile, "`r`n`r`nimport C:/UniProxy/caddy/UniProxy.caddyfile`r`n")
    Invoke-Checked $caddyExe @('validate', '--config', $caddyfile, '--adapter', 'caddyfile')
    Invoke-Checked $caddyExe @('reload', '--config', $caddyfile, '--adapter', 'caddyfile')
} catch {
    Copy-Item -LiteralPath $caddyBackup -Destination $caddyfile -Force
    throw
}
```

## 6. Verify and roll back if needed

```powershell
Get-Service $pgService,UniProxyApp
& "$app\deploy\windows\Test-Preview.ps1" -Port 3001
Get-CimInstance Win32_Service -Filter "Name='UniProxyApp'" | Select-Object Name,State,StartMode,StartName
Get-NetTCPConnection -State Listen -LocalPort 80,443,3000,3001,5432
Invoke-Checked icacls.exe @("$app\.env")
Set-Location $app
Invoke-Checked "$app\node_modules\.bin\prisma.cmd" @('migrate', 'status')
Invoke-Checked curl.exe @('-fsS', '-o', 'NUL', 'https://paste.ad/')
Invoke-Checked curl.exe @('-sS', '-o', 'NUL', '-w', '%{http_code}\n', "http://$domain/")
Invoke-Checked curl.exe @('-fsS', '-o', 'NUL', '-w', '%{http_code}\n', "https://$domain/")
Invoke-Checked curl.exe @('-sS', '-o', 'NUL', '-w', '%{http_code}\n', '-H', 'Content-Type: application/json', '-d', '{}', "https://$domain/api/payments/nowpayments/sandbox/ipn")
```

Expect `127.0.0.1:3001` as UniProxy's only listener and automatic startup under `NT SERVICE\UniProxyApp`. The `.env` ACL should grant access to Administrators, SYSTEM and UniProxyApp. From another machine, confirm that PASTE.AD responds and that the preview returns an HTTP-to-HTTPS redirect, HTTPS `200` and payment callback `503`. Sign in over HTTPS to verify `/admin`. With a separate customer account, browse the temporary catalog, place an IPv6 test order and verify that payment and fulfillment are unavailable. Check both sites after RDP sign-out and after the next planned reboot.

For `502` or startup failures, check the loopback response, the UniProxyApp logs under `C:\UniProxy\logs\app` and the Windows Application and System logs. For TLS issues, check DNS, port reachability and the existing Caddy logs. For database or sign-in failures, check migration status, PostgreSQL logs and service access to `.env`.

To withdraw the preview, remove the single `import C:/UniProxy/caddy/UniProxy.caddyfile` line, validate and reload Caddy using the previous commands, then stop UniProxyApp and set its startup type to Manual. If the Caddyfile has had no other changes since the deployment, restoring `$caddyBackup` is an alternative to removing the import. Verify `https://paste.ad/` after restoring the configuration.

The readiness script checks the storefront and the credential migration over loopback. A `503` means the app could not query the expected schema. The Caddy site fragment blocks public access to the readiness endpoint.

### Sandbox callback through preview authentication

If the preview uses Basic Auth or an identity proxy, its owner must route the exact sandbox IPN POST directly to UniProxy. Apply the exception at every authentication layer on that hostname. Keep the preview pages protected and keep signature verification enabled in UniProxy. The repository Caddy fragment includes the matcher and an example Basic Auth block. For an existing Caddy site, apply the matcher below to its existing auth directive. [Caddy request matchers](https://caddyserver.com/docs/caddyfile/matchers#not)

```caddyfile
@previewProtected {
    not {
        method POST
        path /api/payments/nowpayments/sandbox/ipn
    }
}
# Use @previewProtected on the site's existing basic_auth directive.
```

From outside the preview network, send an unsigned POST over HTTPS without cookies or preview credentials.

```powershell
curl.exe -sS -D - -o NUL --max-time 15 https://$domain/
curl.exe -sS -i --max-time 15 -H 'Content-Type: application/json' --data-binary '{}' "https://$domain/api/payments/nowpayments/sandbox/ipn"
```

On a Basic Auth preview, expect the page to challenge for credentials. With sandbox IPNs enabled, the callback response must be UniProxy's `401` JSON body `{"error":"Invalid signature"}` with no `WWW-Authenticate` header. A challenge or redirect indicates that the provider cannot reach the callback. When IPNs are intentionally disabled, expect UniProxy's `503` response. Verify a signed delivery using the provider sandbox before acceptance.

## 7. Stage the optional simulation service

The initial shared preview starts only UniProxyApp. Rehearse the optional worker in an isolated Windows environment using a migrated test database. Stage its WinSW files in Manual mode after the app dependencies are installed.

```powershell
& "$app\deploy\windows\Prepare-FulfillmentService.ps1" -DeploymentRoot $root -NodeExe $nodeExe -PostgresService $pgService
Copy-Item -LiteralPath 'C:\Staging\WinSW-x64.exe' -Destination "$services\UniProxyFulfillment.exe"
```

Before installing in that isolated environment, run `npm.cmd run fulfillment:worker` from the app directory for a read-only queue count. The worker uses the app `.env` and the same Node version. If the rehearsal includes downloads, put the server-only keyring in that environment. Run the following from an elevated session on the isolated host.

```powershell
Invoke-Checked "$services\UniProxyFulfillment.exe" @('install')
$workerAccount = 'NT SERVICE\UniProxyFulfillment'
Invoke-Checked sc.exe @('config', 'UniProxyFulfillment', 'obj=', $workerAccount, 'start=', 'demand')
Invoke-Checked icacls.exe @($root, '/grant:r', "$($workerAccount):RX")
Invoke-Checked icacls.exe @($services, '/grant:r', "$($workerAccount):(OI)(CI)RX")
Invoke-Checked icacls.exe @($app, '/grant:r', "$($workerAccount):(OI)(CI)RX")
Invoke-Checked icacls.exe @("$root\logs", '/grant:r', "$($workerAccount):RX")
Invoke-Checked icacls.exe @("$root\logs\fulfillment", '/grant:r', "$($workerAccount):(OI)(CI)M")
if ($nodeDir -eq "$root\node24") {
    Invoke-Checked icacls.exe @($nodeDir, '/grant:r', "$($workerAccount):(OI)(CI)RX")
}
Start-Service UniProxyFulfillment
Get-Service UniProxyFulfillment
```

Check aggregate results in `C:\UniProxy\logs\fulfillment`. Stop the worker before a schema upgrade or application rollback. A stopped worker releases the claim on its interrupted transaction, so a later worker can resume from the queue. For an upgrade, preserve the restricted `.env`, take a PostgreSQL backup, stage the new release and record the application version and applied migrations together. Verify the replacement on loopback before reloading Caddy.

## Stage production payments with checkout disabled

Use elevated Windows PowerShell on the established `C:\UniProxy` deployment. For a fresh host, complete sections 1 through 6 first. The commands below assume the existing `UniProxyApp`, `postgresql-x64-17`, `C:\UniProxy\node24`, `C:\Caddy` and the `uniproxy` database. Adjust the path, service or database variables to match the host. Keep the sandbox acceptance instance isolated.

1. Place the reviewed release ZIP at `C:\Staging\uniproxy-release.zip` and keep the prior release archive for rollback. The ZIP should include `.env.example` and exclude real environment files, dependencies and build output. Stage the source and back up PostgreSQL before stopping the app. Enter the database password at the hidden `pg_dump` prompt.

   ```powershell
   $ErrorActionPreference = 'Stop'
   $root = 'C:\UniProxy'
   $app = "$root\app"
   $services = "$root\services"
   $nodeDir = "$root\node24"
   $npm = "$nodeDir\npm.cmd"
   $env:Path = "$nodeDir;$env:Path"
   $pgBin = 'C:\Program Files\PostgreSQL\17\bin'
   $dbHost = '127.0.0.1'
   $dbPort = '5432'
   $dbName = 'uniproxy'
   $dbRole = 'uniproxy'
   $domain = 'payments.example.com' # Replace with the existing public UniProxy hostname.
   $stamp = Get-Date -Format 'yyyyMMdd-HHmmss'
   $stage = "$root\stage-$stamp"
   $backup = "$root\uniproxy-before-production-payments-$stamp.dump"

   function Invoke-Checked([string]$Executable, [string[]]$Arguments) {
       & $Executable @Arguments
       if ($LASTEXITCODE -ne 0) { throw "$Executable failed with exit code $LASTEXITCODE." }
   }

   Expand-Archive -LiteralPath 'C:\Staging\uniproxy-release.zip' -DestinationPath $stage
   if (!(Test-Path -LiteralPath "$stage\package-lock.json")) { throw 'The release ZIP must have the source at its root.' }
   Invoke-Checked "$pgBin\pg_dump.exe" @('-h',$dbHost,'-p',$dbPort,'-U',$dbRole,'-d',$dbName,'-W','-Fc','-f',$backup)
   Invoke-Checked "$pgBin\pg_restore.exe" @('--list',$backup) | Out-Null
   ```

2. Edit the existing restricted `C:\UniProxy\app\.env` on the RDP host. Preserve the database, trusted-proxy and catalog settings. Enter the two production credentials from the approved secret source. Replace the example domain with `$domain`. Keep a single definition of each variable and use only this `.env` for the service. Avoid values in shell history, command arguments, WinSW XML and transcripts. Remove any inherited service flags or extra `.env.*` files that would override these settings.

   ```dotenv
   UNIPROXY_CUSTOMER_MODE=live
   UNIPROXY_CATALOG_SOURCE=catproxies
   CATPROXIES_SELLING_PRICE_POLICY=listed-price-provisional
   PROXY_MARKUP_PERCENT=12
   UNIPROXY_SANDBOX_CHECKOUT_ENABLED=false
   UNIPROXY_PRODUCTION_CHECKOUT_ENABLED=false
   NOWPAYMENTS_ENABLED=false
   NOWPAYMENTS_ENVIRONMENT=production
   NOWPAYMENTS_PRODUCTION_API_KEY=
   NOWPAYMENTS_PRODUCTION_IPN_SECRET=
   NOWPAYMENTS_PRODUCTION_IPN_CALLBACK_URL=https://payments.example.com/api/payments/nowpayments/production/ipn
   NOWPAYMENTS_REQUEST_TIMEOUT_MS=10000
   ```

3. Stop any existing UniProxy workers, stop the app, and overlay the reviewed release. The build regenerates `.next`. These commands run offline configuration checks and migrate the existing database. Keep the payment worker stopped.

   ```powershell
   foreach ($serviceName in 'UniProxyPayments', 'UniProxyFulfillment', 'UniProxyApp') {
       $service = Get-Service -Name $serviceName -ErrorAction SilentlyContinue
       if ($service -and $service.Status -ne 'Stopped') { Stop-Service -Name $serviceName }
   }
   robocopy.exe $stage $app /E /XD node_modules .next .git /XF .env .env.local .env.production .env.production.local
   if ($LASTEXITCODE -ge 8) { throw 'Release staging failed.' }
   Set-Location $app
   Invoke-Checked $npm @('ci','--include=dev')
   Invoke-Checked $npm @('run','db:generate')
   Invoke-Checked $npm @('run','payments:production:check')
   Invoke-Checked $npm @('run','db:migrate')
   Invoke-Checked $npm @('run','payments:reconcile','--','--dry-run-production')
   Invoke-Checked $npm @('run','build')
   Start-Service UniProxyApp
   & "$app\deploy\windows\Test-Preview.ps1" -Port 3001
   ```

   Expect the preflight to report `configurationValid: true`, `invoiceCreationLocked: true`, and `processingEnabled: false`. The production dry run reports queue counts. Verify that the storefront, sign-in and Payment History load and that checkout reports payments unavailable.

4. If authentication protects the site at the edge, have its owner exempt only the exact callback POST from the authentication challenge. Add `/api/payments/nowpayments/production/ipn` to the existing `@previewProtected` matcher shown above. Keep the sandbox exception only where already intended. Keep the trusted-proxy headers and internal readiness restriction. Validate and reload Caddy using section 5. Run the public probe from outside the server network, replacing the domain.

   ```powershell
   curl.exe -sS -i --max-time 15 -H 'Content-Type: application/json' --data-binary '{}' "https://$domain/api/payments/nowpayments/production/ipn"
   ```

   Expect `503` with `{"error":"Callback unavailable"}` and no edge authentication challenge. A redirect, HTML challenge or `404` needs a routing fix. This probe sends an unsigned callback and cannot create a payment.

5. Stage the payment worker in Manual mode. Use the same WinSW 2 executable as `UniProxyApp`. If the worker service already exists, keep its executable and configuration, review the template changes and retain its virtual account. The included XML assumes the same Node and PostgreSQL defaults used above.

   ```powershell
   $workerAccount = 'NT SERVICE\UniProxyPayments'
   if (-not (Get-Service UniProxyPayments -ErrorAction SilentlyContinue)) {
       New-Item -ItemType Directory -Path "$root\logs\payments" -Force | Out-Null
       Copy-Item -LiteralPath 'C:\Staging\WinSW-x64.exe' -Destination "$services\UniProxyPayments.exe"
       Copy-Item -LiteralPath "$app\deploy\windows\UniProxyPayments.xml" -Destination "$services\UniProxyPayments.xml"
       Invoke-Checked "$services\UniProxyPayments.exe" @('install')
   }
   Invoke-Checked sc.exe @('config','UniProxyPayments','obj=',$workerAccount,'start=','demand')
   Invoke-Checked icacls.exe @($root,'/grant:r',"$($workerAccount):RX")
   Invoke-Checked icacls.exe @($services,'/grant:r',"$($workerAccount):(OI)(CI)RX")
   Invoke-Checked icacls.exe @($app,'/grant:r',"$($workerAccount):(OI)(CI)RX")
   Invoke-Checked icacls.exe @("$app\.env",'/grant:r',"$($workerAccount):R")
   Invoke-Checked icacls.exe @($nodeDir,'/grant:r',"$($workerAccount):(OI)(CI)RX")
   Invoke-Checked icacls.exe @("$root\logs",'/grant:r',"$($workerAccount):RX")
   Invoke-Checked icacls.exe @("$root\logs\payments",'/grant:r',"$($workerAccount):(OI)(CI)M")
   Get-Service UniProxyApp,UniProxyPayments
   ```

   Expect `UniProxyApp` running and `UniProxyPayments` stopped. Keep the existing restricted access for the app service, SYSTEM and Administrators. Leave the simulator stopped on the live host.

### After explicit activation approval

Complete the [commercial launch checks](COMMERCIAL_LAUNCH.md#client-and-provider-decisions) first. Set `NOWPAYMENTS_ENABLED=true` while keeping `UNIPROXY_PRODUCTION_CHECKOUT_ENABLED=false`. Restart `UniProxyApp` and run the unsigned HTTPS probe again. Expect `401` with `{"error":"Invalid signature"}` and no `WWW-Authenticate` challenge. Verify the offline preflight shows processing enabled and invoice creation locked. Start `UniProxyPayments`, check its status and restricted logs, and set it to Automatic when verified.

Only when customer collections and the delivery process have been approved, set `UNIPROXY_PRODUCTION_CHECKOUT_ENABLED=true` in the app `.env` and restart `UniProxyApp`. A real payment requires separate authorization. The worker runs one reconciliation and settlement pass per minute after the previous pass completes. Monitor `C:\UniProxy\logs\payments`, `/admin` and `npm.cmd run payments:reconcile -- --dry-run-production` for failed passes, review items, queue age and paid orders awaiting delivery.

To pause checkout, set `UNIPROXY_PRODUCTION_CHECKOUT_ENABLED=false` and restart `UniProxyApp`. Leave production processing and the worker running to handle previously issued invoices. Previously opened provider links can still accept funds. For an application rollback, coordinate continued callback processing, keep the payment records, restore the prior application release and rebuild with checkout locked. Use the database backup for a separately validated recovery, preserving and reconciling any later payment history.

To stop production processing altogether, stop `UniProxyPayments`, set both payment switches to `false` and restart `UniProxyApp`. The callback returns `503` until processing is restored. Restart both services after authorized production credential changes so they read the same settings.
