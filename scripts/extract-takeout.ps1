param(
  [string]$DownloadsDir = '.\downloads',
  [string]$DestDir = '.\takeout-extracted'
)

$ErrorActionPreference = 'Stop'
$stateFile = Join-Path $DestDir '.extracted-zips.txt'
$logFile = Join-Path $DestDir 'extract.log'
$sevenZip = 'C:\Program Files\7-Zip\7z.exe'

if (-not (Test-Path -LiteralPath $DestDir)) {
  New-Item -ItemType Directory -Path $DestDir -Force | Out-Null
}
if (-not (Test-Path -LiteralPath $sevenZip)) {
  throw "7-Zip not found at $sevenZip"
}

$doneSet = @{}
if (Test-Path -LiteralPath $stateFile) {
  Get-Content -LiteralPath $stateFile | ForEach-Object {
    $line = $_.Trim()
    if ($line) { $doneSet[$line] = $true }
  }
}

$zips = Get-ChildItem -LiteralPath $DownloadsDir -Filter 'takeout-*.zip' | Sort-Object Name
$total = $zips.Count
$failures = 0

function Write-Log([string]$msg) {
  $ts = (Get-Date).ToString('yyyy-MM-dd HH:mm:ss')
  $entry = "[$ts] $msg"
  Write-Output $entry
  Add-Content -LiteralPath $logFile -Value $entry -Encoding UTF8
}

Write-Log "Starting extraction of $total zips into $DestDir (already done: $($doneSet.Count))"

for ($i = 0; $i -lt $total; $i++) {
  $zip = $zips[$i]
  $idx = $i + 1
  if ($doneSet.ContainsKey($zip.Name)) {
    continue
  }
  Write-Log "[$idx/$total] Extracting $($zip.Name)..."
  & $sevenZip x $zip.FullName "-o$DestDir" -aoa -y -bso0 -bsp0
  $code = $LASTEXITCODE
  if ($code -le 1) {
    Add-Content -LiteralPath $stateFile -Value $zip.Name -Encoding UTF8
    $doneSet[$zip.Name] = $true
    if ($code -eq 1) {
      Write-Log "[$idx/$total] Completed with warnings (code 1): $($zip.Name)"
    }
  } else {
    $failures++
    Write-Log "[$idx/$total] ERROR (code $code): $($zip.Name)"
  }
}

$files = Get-ChildItem -LiteralPath $DestDir -Recurse -File -ErrorAction SilentlyContinue | Where-Object { $_.Name -notin @('.extracted-zips.txt', 'extract.log') }
$totalBytes = ($files | Measure-Object -Property Length -Sum).Sum
$totalGB = [math]::Round($totalBytes / 1GB, 2)
Write-Log "DONE: extracted files=$($files.Count), totalGB=$totalGB, failures=$failures"

if ($failures -gt 0) {
  exit 1
}
