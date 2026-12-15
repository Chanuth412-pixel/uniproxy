#Requires -Version 5.1
[CmdletBinding()]
param(
    [string]$DeploymentRoot = 'C:\UniProxy',
    [Parameter(Mandatory)]
    [string]$NodeExe,
    [string]$PostgresService = 'postgresql-x64-17'
)

$ErrorActionPreference = 'Stop'
$root = (Get-Item -LiteralPath $DeploymentRoot).FullName
$app = Join-Path $root 'app'
$services = Join-Path $root 'services'
$logs = Join-Path $root 'logs\fulfillment'
$config = Join-Path $services 'UniProxyFulfillment.xml'
if (-not (Test-Path -LiteralPath "$app\scripts\process-fulfillment.ts" -PathType Leaf) -or
    -not (Test-Path -LiteralPath "$app\node_modules\tsx\dist\cli.mjs" -PathType Leaf) -or
    -not (Test-Path -LiteralPath $services -PathType Container)) {
    throw 'Stage UniProxy and install the release dependencies before preparing the worker.'
}
if (-not (Test-Path -LiteralPath $NodeExe -PathType Leaf) -or $PostgresService -notmatch '^[A-Za-z0-9_-]+$') {
    throw 'Provide the Node executable and PostgreSQL service name.'
}
if (Test-Path -LiteralPath $config) {
    throw 'The fulfillment service configuration already exists.'
}

[xml]$template = Get-Content -LiteralPath "$PSScriptRoot\UniProxyFulfillment.xml" -Raw
$template.service.executable = (Get-Item -LiteralPath $NodeExe).FullName
$template.service.depend = $PostgresService
New-Item -ItemType Directory -Path $logs -Force | Out-Null
$output = [IO.File]::Open($config, [IO.FileMode]::CreateNew)
try { $template.Save($output) } finally { $output.Dispose() }
Write-Output 'Simulated fulfillment service configuration staged in Manual mode.'
