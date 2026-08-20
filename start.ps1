<#
.SYNOPSIS
    Quick-start the Postman capture sink.

.EXAMPLE
    .\start.ps1
    .\start.ps1 -Port 4000
    .\start.ps1 -Config .\config.qa.json
    .\start.ps1 -Background          # detach, log to sink.log
    .\start.ps1 -Stop                # stop a detached sink
#>
[CmdletBinding()]
param(
    [int]    $Port,
    [string] $Config = "$PSScriptRoot\config.json",
    [switch] $Background,
    [switch] $Stop
)

$ErrorActionPreference = 'Stop'
Set-Location $PSScriptRoot

$pidFile = "$PSScriptRoot\sink.pid"
$logFile = "$PSScriptRoot\sink.log"

function Get-SinkProcess {
    if (-not (Test-Path $pidFile)) { return $null }
    $savedPid = (Get-Content $pidFile -Raw).Trim()
    if (-not $savedPid) { return $null }
    try { Get-Process -Id ([int]$savedPid) -ErrorAction Stop } catch { $null }
}

# --- stop mode -------------------------------------------------------------
if ($Stop) {
    $proc = Get-SinkProcess
    if ($proc) {
        Stop-Process -Id $proc.Id -Force
        Write-Host "stopped sink (PID $($proc.Id))" -ForegroundColor Yellow
    } else {
        Write-Host "no running sink found" -ForegroundColor DarkGray
    }
    if (Test-Path $pidFile) { Remove-Item $pidFile -Force }
    return
}

# --- preflight -------------------------------------------------------------
if (-not (Get-Command node -ErrorAction SilentlyContinue)) {
    Write-Host "node not found on PATH. Install Node.js first." -ForegroundColor Red
    exit 1
}
if (-not (Test-Path $Config)) {
    Write-Host "config not found: $Config" -ForegroundColor Red
    exit 1
}
try {
    $cfg = Get-Content $Config -Raw | ConvertFrom-Json
} catch {
    Write-Host "config is not valid JSON: $($_.Exception.Message)" -ForegroundColor Red
    exit 1
}

$existing = Get-SinkProcess
if ($existing) {
    Write-Host "sink already running (PID $($existing.Id)). Use -Stop first." -ForegroundColor Yellow
    exit 1
}

$effectivePort = if ($PSBoundParameters.ContainsKey('Port')) { $Port } elseif ($cfg.port) { $cfg.port } else { 3777 }
$inUse = Get-NetTCPConnection -LocalPort $effectivePort -State Listen -ErrorAction SilentlyContinue
if ($inUse) {
    Write-Host "port $effectivePort already in use (PID $($inUse[0].OwningProcess))." -ForegroundColor Red
    exit 1
}

$env:CONFIG = (Resolve-Path $Config).Path
$env:PORT   = "$effectivePort"

Write-Host "config    $env:CONFIG"       -ForegroundColor DarkGray
Write-Host "outputDir $($cfg.outputDir)" -ForegroundColor DarkGray
Write-Host "port      $effectivePort"    -ForegroundColor DarkGray

# --- run -------------------------------------------------------------------
if ($Background) {
    $proc = Start-Process node -ArgumentList 'sink.js' `
        -WorkingDirectory $PSScriptRoot `
        -RedirectStandardOutput $logFile `
        -RedirectStandardError "$logFile.err" `
        -WindowStyle Hidden -PassThru
    Set-Content -Path $pidFile -Value $proc.Id
    Start-Sleep -Milliseconds 800
    try {
        $health = Invoke-RestMethod "http://127.0.0.1:$effectivePort/health" -TimeoutSec 3
        Write-Host "sink up (PID $($proc.Id)) -> $($health.outputDir)" -ForegroundColor Green
        Write-Host "log: $logFile  |  stop: .\start.ps1 -Stop" -ForegroundColor DarkGray
    } catch {
        Write-Host "sink did not answer /health. See $logFile.err" -ForegroundColor Red
        exit 1
    }
} else {
    Write-Host "Ctrl+C to stop." -ForegroundColor DarkGray
    node sink.js
}
