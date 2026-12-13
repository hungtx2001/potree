<#
.SYNOPSIS
  One-command Potree2 hardware acceptance run for a Windows PC with a real GPU.

.DESCRIPTION
  Verifies the environment, installs locked dependencies, builds, runs the functional
  browser suite, then runs the GPU benchmark harness with --require-gpu so a SwiftShader
  fallback fails the run instead of producing misleading numbers. Writes JSON + HTML
  reports under benchmarks/results and prints their paths, the commit hash and the host
  configuration. Visual acceptance (Cesium alignment, EDL look) stays manual.

.EXAMPLE
  powershell -ExecutionPolicy Bypass -File benchmarks/pc-acceptance.ps1

.EXAMPLE
  powershell -ExecutionPolicy Bypass -File benchmarks/pc-acceptance.ps1 -Cycles 300 -SkipBrowser
#>
param(
	[int]$Cycles = 100,
	[string]$Label = "pc",
	[switch]$SkipInstall,
	[switch]$SkipBrowser
)

$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $PSScriptRoot
Set-Location $root

function Assert-LastExit([string]$What) {
	if ($LASTEXITCODE -ne 0) {
		throw "$What failed with exit code $LASTEXITCODE"
	}
}

Write-Host "== Potree2 PC acceptance ==" -ForegroundColor Cyan

$nodeVersion = (node --version).TrimStart('v')
Assert-LastExit "node --version"
$nodeMajor = [int]($nodeVersion.Split('.')[0])
if ($nodeMajor -lt 20) {
	throw "Node $nodeVersion is too old; Potree2 requires Node >= 20. Install Node 20 or newer."
}
Write-Host "Node: $nodeVersion"
Write-Host "npm:  $(npm --version)"
Assert-LastExit "npm --version"

$commit = (git rev-parse --short HEAD).Trim()
Write-Host "Commit: $commit"

if (-not $SkipInstall) {
	Write-Host "`n[1/4] npm ci" -ForegroundColor Cyan
	npm ci
	Assert-LastExit "npm ci"
} else {
	Write-Host "`n[1/4] npm ci skipped" -ForegroundColor Yellow
}

Write-Host "`n[2/4] npm run build" -ForegroundColor Cyan
npm run build
Assert-LastExit "npm run build"

if (-not $SkipBrowser) {
	Write-Host "`n[3/4] npm run test:browser" -ForegroundColor Cyan
	npm run test:browser
	Assert-LastExit "npm run test:browser"
} else {
	Write-Host "`n[3/4] browser suite skipped" -ForegroundColor Yellow
}

Write-Host "`n[4/4] GPU benchmark (-Cycles $Cycles, --require-gpu)" -ForegroundColor Cyan
$before = Get-ChildItem "benchmarks/results" -Filter "*.json" -ErrorAction SilentlyContinue |
	Select-Object -ExpandProperty FullName
node benchmarks/run.mjs --label $Label --cycles $Cycles --require-gpu
$exit = $LASTEXITCODE
$after = Get-ChildItem "benchmarks/results" -Filter "*.json" -ErrorAction SilentlyContinue |
	Where-Object { $before -notcontains $_.FullName }

if ($exit -ne 0) {
	throw "GPU benchmark failed (exit $exit). If it reported a software renderer, enable hardware " +
		"acceleration in the browser/OS and re-run; do not record SwiftShader numbers as GPU results."
}

Write-Host "`nReports:" -ForegroundColor Green
foreach ($report in $after) {
	Write-Host "  $($report.FullName)"
	if ($report.BaseName) {
		$html = Join-Path $report.DirectoryName "$($report.BaseName).html"
		if (Test-Path $html) { Write-Host "  $html" }
	}
}
Write-Host "`nCommit: $commit"
Write-Host "Hardware acceptance still PENDING_PC_VERIFICATION until the JSON report shows"
Write-Host "'Acceleration: HARDWARE' and the visual checks in docs/acceptance/final-vps-acceptance.md pass."
