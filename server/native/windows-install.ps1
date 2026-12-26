# Install this exported TMR native Windows game and create shortcuts.
$ErrorActionPreference = 'Stop'

$StudioName = @STUDIO_NAME@
$AppName = @APP_NAME@
$AppTitle = @APP_TITLE@
$AppId = @APP_ID@
$ExeName = @EXEC_NAME@

$Source = Split-Path -Parent $MyInvocation.MyCommand.Path
$Root = if ($env:TMFORGE_GAMES_ROOT) { $env:TMFORGE_GAMES_ROOT } else { Join-Path $env:USERPROFILE $StudioName }
$Dest = Join-Path $Root $AppName
$SourceExe = Join-Path $Source $ExeName

if (-not (Test-Path -LiteralPath $SourceExe)) { throw "runtime executable not found next to setup: $ExeName" }
New-Item -ItemType Directory -Force -Path $Root | Out-Null
if (Test-Path -LiteralPath $Dest) { Remove-Item -Recurse -Force -LiteralPath $Dest }
New-Item -ItemType Directory -Force -Path $Dest | Out-Null
Copy-Item -Force -LiteralPath $SourceExe -Destination (Join-Path $Dest $ExeName)

$Target = Join-Path $Dest $ExeName
$SafeTitle = ($AppTitle -replace '[\\/:*?"<>|]', '-').Trim()
if (-not $SafeTitle) { $SafeTitle = $AppName }

$shell = New-Object -ComObject WScript.Shell
foreach ($folder in @([Environment]::GetFolderPath('DesktopDirectory'), [Environment]::GetFolderPath('Programs'))) {
  if (-not $folder) { continue }
  New-Item -ItemType Directory -Force -Path $folder | Out-Null
  $shortcut = $shell.CreateShortcut((Join-Path $folder ($SafeTitle + '.lnk')))
  $shortcut.TargetPath = $Target
  $shortcut.WorkingDirectory = $Dest
  $shortcut.Description = $AppTitle
  $shortcut.IconLocation = "$Target,0"
  $shortcut.Save()
}

Write-Host "Installed $AppTitle to: $Dest"
