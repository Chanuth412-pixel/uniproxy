#Requires -Version 5.1
[CmdletBinding()]
param(
    [ValidateRange(1, 65535)]
    [int]$Port = 3001,
    [ValidateRange(1, 30)]
    [int]$Attempts = 5
)

$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
$baseUrl = "http://127.0.0.1:$Port"
for ($attempt = 1; $attempt -le $Attempts; $attempt++) {
    try {
        $ready = Invoke-RestMethod -Uri "$baseUrl/api/health/ready" -TimeoutSec 5 -MaximumRedirection 0
        if ($ready.status -ne 'ready') { throw 'Unexpected readiness response.' }
        $storefrontResponse = Invoke-WebRequest -Uri "$baseUrl/" -TimeoutSec 5 -MaximumRedirection 0 -UseBasicParsing
        if ($storefrontResponse.StatusCode -ne 200) { throw 'Unexpected storefront response.' }
        Write-Output 'UniProxy storefront and database are ready on loopback.'
        return
    } catch {
        if ($attempt -eq $Attempts) { throw 'UniProxy preview did not pass its loopback readiness checks.' }
        Start-Sleep -Seconds 2
    }
}
