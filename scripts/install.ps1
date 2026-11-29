$ErrorActionPreference = "Stop"
$RepoRoot = Split-Path -Parent $PSScriptRoot
$TargetDir = Join-Path $env:USERPROFILE ".gemini\config\plugins\context-radar"

New-Item -ItemType Directory -Force -Path $TargetDir | Out-Null

$RootFiles = @("plugin.json", "mcp_config.json", "hooks.json", "README.md", "LICENSE", "CHANGELOG.md")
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

# Migrate saved settings & telemetry data from legacy usage-monitor if present
$LegacyDataDir = Join-Path $env:USERPROFILE ".gemini\antigravity\plugin_data\usage-monitor"
$NewDataDir = Join-Path $env:USERPROFILE ".gemini\antigravity\plugin_data\context-radar"
if (Test-Path $LegacyDataDir) {
    New-Item -ItemType Directory -Force -Path $NewDataDir | Out-Null
    foreach ($DataFile in @("settings.json", "timings.jsonl", "conv_projects.json", "active_context.json", "widget_pos.json")) {
        $SrcData = Join-Path $LegacyDataDir $DataFile
        $DstData = Join-Path $NewDataDir $DataFile
        if ((Test-Path $SrcData) -and -not (Test-Path $DstData)) {
            Copy-Item -Force -Path $SrcData -Destination $DstData
        }
    }
}

Write-Output "Installed context-radar plugin to: $TargetDir"
