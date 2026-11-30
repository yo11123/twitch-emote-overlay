# open-settings.ps1
# Reads ONLY the name of the Twitch account linked to OBS (Settings > Stream > Connect Account),
# writes it to obs-account.js next to settings.html, then opens settings.html.
# Tokens in the OBS profile are never read or copied.

param([switch]$NoOpen)   # -NoOpen: write obs-account.js only (for checking)

$ErrorActionPreference = 'SilentlyContinue'
$root = Split-Path -Parent (Split-Path -Parent $MyInvocation.MyCommand.Path)
$obs = Join-Path $env:APPDATA 'obs-studio'

function Read-IniValue([string]$path, [string]$section, [string]$key) {
  if (-not (Test-Path -LiteralPath $path)) { return '' }
  $current = ''
  foreach ($line in Get-Content -LiteralPath $path -Encoding UTF8) {
    $t = $line.Trim()
    if ($t -match '^\[(.+)\]$') { $current = $Matches[1]; continue }
    if ($current -eq $section -and $t.StartsWith($key + '=')) { return $t.Substring($key.Length + 1).Trim() }
  }
  return ''
}

# The profile OBS is using now (OBS 31+: user.ini, older: global.ini)
$profileDir = Read-IniValue (Join-Path $obs 'user.ini') 'Basic' 'ProfileDir'
if (-not $profileDir) { $profileDir = Read-IniValue (Join-Path $obs 'global.ini') 'Basic' 'ProfileDir' }

$candidates = @()
if ($profileDir) { $candidates += (Join-Path $obs ('basic\profiles\' + $profileDir + '\basic.ini')) }
$candidates += Get-ChildItem -LiteralPath (Join-Path $obs 'basic\profiles') -Filter 'basic.ini' -Recurse | ForEach-Object { $_.FullName }

$name = ''
$profileName = ''
foreach ($ini in $candidates) {
  if ((Read-IniValue $ini 'Auth' 'Type') -ne 'Twitch') { continue }
  $n = Read-IniValue $ini 'Twitch' 'Name'
  if ($n) { $name = $n; $profileName = Split-Path -Leaf (Split-Path -Parent $ini); break }
}

$info = [ordered]@{ name = $name; profile = $profileName; checkedAt = (Get-Date).ToString('s') }
$json = $info | ConvertTo-Json -Compress
$text = "// Written by open-settings (the Twitch account linked to OBS, name only)`r`nwindow.__obsAccount && window.__obsAccount($json);`r`n"
[IO.File]::WriteAllText((Join-Path $root 'obs-account.js'), $text, (New-Object Text.UTF8Encoding $false))

if (-not $NoOpen) { Start-Process (Join-Path $root 'settings.html') }
