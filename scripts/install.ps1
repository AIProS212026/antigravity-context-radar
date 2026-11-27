$ErrorActionPreference = "Stop"
$RepoRoot = Split-Path -Parent $PSScriptRoot
$TargetDir = Join-Path $env:USERPROFILE ".gemini\config\plugins\usage-monitor"

New-Item -ItemType Directory -Force -Path $TargetDir | Out-Null

$RootFiles = @("plugin.json", "mcp_config.json", "hooks.json", "README.md")
foreach ($File in $RootFiles) {
    $Src = Join-Path $RepoRoot $File
    if (Test-Path $Src) {
        Copy-Item -Force -Path $Src -Destination (Join-Path $TargetDir $File)
    }
}

$SubDirs = @("assets", "hooks", "skills", "dist", "widgets")
foreach ($Dir in $SubDirs) {
    $SrcDir = Join-Path $RepoRoot $Dir
    $DstDir = Join-Path $TargetDir $Dir
    if (Test-Path $DstDir) {
        Remove-Item -Recurse -Force -Path $DstDir
    }
    if (Test-Path $SrcDir) {
        Copy-Item -Recurse -Force -Path $SrcDir -Destination $DstDir
    }
}

Write-Output "Installed usage-monitor plugin to: $TargetDir"
