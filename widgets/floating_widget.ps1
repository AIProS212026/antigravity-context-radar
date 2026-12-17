param(
    [Parameter(Mandatory = $true)][string]$ApiBase,
    [Parameter(Mandatory = $true)][string]$Token,
    [Parameter(Mandatory = $true)][string]$DataDir
)

$ErrorActionPreference = "SilentlyContinue"
Add-Type -AssemblyName PresentationFramework
Add-Type -AssemblyName PresentationCore
Add-Type -AssemblyName WindowsBase

if (-not (Test-Path $DataDir)) {
    New-Item -ItemType Directory -Force -Path $DataDir | Out-Null
}

$PidFile = Join-Path $DataDir "floating_widget.pid"
$PosFile = Join-Path $DataDir "widget_pos.json"

# Enforce single-instance widget per DataDir
if (Test-Path $PidFile) {
    try {
        $oldPid = [int]((Get-Content $PidFile -Raw).Trim())
        if ($oldPid -gt 0 -and $oldPid -ne $PID) {
            Stop-Process -Id $oldPid -Force -ErrorAction SilentlyContinue
        }
    } catch {}
}
[System.IO.File]::WriteAllText($PidFile, [string]$PID)

Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;
public class CrHudWin32 {
  [DllImport("user32.dll")]
  public static extern bool SetWindowPos(IntPtr hWnd, IntPtr hWndInsertAfter, int X, int Y, int cx, int cy, uint uFlags);
}
"@

[xml]$xaml = @"
<Window xmlns="http://schemas.microsoft.com/winfx/2006/xaml/presentation"
        xmlns:x="http://schemas.microsoft.com/winfx/2006/xaml"
        Title="Context Radar HUD"
        WindowStyle="None"
        AllowsTransparency="True"
        Background="Transparent"
        ShowInTaskbar="False"
        SizeToContent="WidthAndHeight"
        Topmost="False"
        ResizeMode="NoResize">
  <Border x:Name="RootBorder"
          CornerRadius="14"
          BorderThickness="1"
          Background="#FF0F172A"
          BorderBrush="#8838BDF8"
          Padding="10,7"
          Cursor="SizeAll">
    <Border.Effect>
      <DropShadowEffect Color="#000000" BlurRadius="16" ShadowDepth="3" Opacity="0.35"/>
    </Border.Effect>

    <Grid>
      <!-- PILL VIEW -->
      <StackPanel x:Name="PillView" Orientation="Horizontal" VerticalAlignment="Center" Visibility="Visible">
        <Ellipse x:Name="PillDot" Width="8" Height="8" Fill="#10B981" Margin="0,0,7,0" VerticalAlignment="Center"/>
        <TextBlock x:Name="PillState" Text="" FontFamily="Segoe UI" FontSize="10.5" FontWeight="Bold" Foreground="#10B981" VerticalAlignment="Center" Margin="0,0,7,0" Visibility="Collapsed"/>
        <TextBlock x:Name="PillGuard" Text="" FontFamily="Segoe UI" FontSize="10.5" FontWeight="Bold" Foreground="#F59E0B" VerticalAlignment="Center" Margin="0,0,7,0" Visibility="Collapsed"/>
        <TextBlock x:Name="PillProj" Text="" MaxWidth="115" TextTrimming="CharacterEllipsis" FontFamily="Segoe UI" FontSize="11.5" FontWeight="SemiBold" Foreground="#94A3B8" VerticalAlignment="Center" Margin="0,0,8,0" Visibility="Collapsed"/>
        <TextBlock x:Name="PillSpeed" Text="-- tok/s" FontFamily="Segoe UI" FontSize="12" FontWeight="SemiBold" Foreground="#F8FAFC" VerticalAlignment="Center" Margin="0,0,10,0"/>
        <TextBlock x:Name="PillCtx" Text="Ctx --%" FontFamily="Segoe UI" FontSize="12" FontWeight="SemiBold" Foreground="#38BDF8" VerticalAlignment="Center" Margin="0,0,10,0"/>
        <TextBlock x:Name="PillCache" Text="Cache --%" FontFamily="Segoe UI" FontSize="12" Foreground="#10B981" VerticalAlignment="Center" Margin="0,0,10,0"/>
        <TextBlock x:Name="PillReq" Text="Req --" FontFamily="Segoe UI" FontSize="12" Foreground="#94A3B8" VerticalAlignment="Center" Margin="0,0,8,0"/>
        <Button x:Name="BtnExpand" Content="+" ToolTip="Expand to Card" Width="22" Height="22" FontSize="12" FontWeight="Bold"
                Background="#273449" Foreground="#F8FAFC" BorderThickness="0" Cursor="Hand" Margin="2,0,3,0"/>
        <Button x:Name="BtnClosePill" Content="x" ToolTip="Close Floating HUD" Width="22" Height="22" FontSize="11" FontWeight="Bold"
                Background="#273449" Foreground="#94A3B8" BorderThickness="0" Cursor="Hand"/>
      </StackPanel>

      <!-- CARD VIEW -->
      <StackPanel x:Name="CardView" Width="300" Visibility="Collapsed">
        <Grid Margin="0,0,0,3">
          <Grid.ColumnDefinitions>
            <ColumnDefinition Width="Auto"/>
            <ColumnDefinition Width="*"/>
            <ColumnDefinition Width="Auto"/>
            <ColumnDefinition Width="Auto"/>
            <ColumnDefinition Width="Auto"/>
            <ColumnDefinition Width="Auto"/>
            <ColumnDefinition Width="Auto"/>
          </Grid.ColumnDefinitions>
          <Ellipse x:Name="CardDot" Grid.Column="0" Width="8" Height="8" Fill="#10B981" VerticalAlignment="Center" Margin="0,0,6,0"/>
          <TextBlock x:Name="CardTitle" Grid.Column="1" Text="Context Radar" FontFamily="Segoe UI" FontSize="12.5" FontWeight="Bold" Foreground="#F8FAFC" VerticalAlignment="Center"/>
          <Border x:Name="CardGuardBadge" Grid.Column="2" CornerRadius="8" Background="#3B250B" Padding="5,1" Margin="0,0,4,0" VerticalAlignment="Center" Visibility="Collapsed">
            <TextBlock x:Name="CardGuardText" Text="! 0" FontFamily="Segoe UI" FontSize="9.5" FontWeight="Bold" Foreground="#F59E0B"/>
          </Border>
          <Border x:Name="CardStateBadge" Grid.Column="3" CornerRadius="8" Background="#132A26" Padding="6,1" Margin="0,0,4,0" VerticalAlignment="Center">
            <TextBlock x:Name="CardStateText" Text="IDLE" FontFamily="Segoe UI" FontSize="9.5" FontWeight="Bold" Foreground="#94A3B8"/>
          </Border>
          <Border x:Name="CardScopeBadge" Grid.Column="4" CornerRadius="8" Background="#273449" Padding="6,1" Margin="0,0,5,0" VerticalAlignment="Center">
            <TextBlock x:Name="CardScopeText" Text="Conv" FontFamily="Segoe UI" FontSize="10" FontWeight="SemiBold" Foreground="#94A3B8"/>
          </Border>
          <Button x:Name="BtnCollapse" Grid.Column="5" Content="-" ToolTip="Collapse to Pill" Width="22" Height="20" FontSize="12" FontWeight="Bold"
                  Background="#273449" Foreground="#F8FAFC" BorderThickness="0" Cursor="Hand" Margin="0,0,3,0"/>
          <Button x:Name="BtnCloseCard" Grid.Column="6" Content="x" ToolTip="Close Floating HUD" Width="22" Height="20" FontSize="11" FontWeight="Bold"
                  Background="#273449" Foreground="#94A3B8" BorderThickness="0" Cursor="Hand"/>
        </Grid>

        <TextBlock x:Name="CardConv" Text="Loading..." FontFamily="Segoe UI" FontSize="11" Foreground="#94A3B8" TextTrimming="CharacterEllipsis" Margin="0,0,0,1"/>
        <TextBlock x:Name="CardModel" Text="" FontFamily="Segoe UI" FontSize="10" Foreground="#64748B" TextTrimming="CharacterEllipsis" Margin="0,0,0,7" Visibility="Collapsed"/>

        <Grid>
          <Grid.ColumnDefinitions>
            <ColumnDefinition Width="*"/>
            <ColumnDefinition Width="*"/>
          </Grid.ColumnDefinitions>
          <Grid.RowDefinitions>
            <RowDefinition Height="Auto"/>
            <RowDefinition Height="Auto"/>
          </Grid.RowDefinitions>

          <Border x:Name="Tile1" Grid.Row="0" Grid.Column="0" CornerRadius="8" Background="#1E293B" Padding="8,6" Margin="0,0,4,4">
            <StackPanel>
              <TextBlock x:Name="Lbl1" Text="SPEED" FontSize="9.5" FontWeight="Bold" Foreground="#94A3B8"/>
              <TextBlock x:Name="CardSpeed" Text="-- tok/s" FontSize="14" FontWeight="Bold" Foreground="#F8FAFC" Margin="0,1,0,0"/>
            </StackPanel>
          </Border>

          <Border x:Name="Tile2" Grid.Row="0" Grid.Column="1" CornerRadius="8" Background="#1E293B" Padding="8,6" Margin="4,0,0,4">
            <StackPanel>
              <TextBlock x:Name="Lbl2" Text="CONTEXT" FontSize="9.5" FontWeight="Bold" Foreground="#94A3B8"/>
              <TextBlock x:Name="CardCtx" Text="--%" FontSize="14" FontWeight="Bold" Foreground="#38BDF8" Margin="0,1,0,2"/>
              <Border Height="4" CornerRadius="2" Background="#334155">
                <Border x:Name="CardCtxBar" HorizontalAlignment="Left" Width="10" Height="4" CornerRadius="2" Background="#38BDF8"/>
              </Border>
              <TextBlock x:Name="CardCtxSub" Text="" FontSize="9.5" Foreground="#94A3B8" TextTrimming="CharacterEllipsis" Margin="0,3,0,0"/>
            </StackPanel>
          </Border>

          <Border x:Name="Tile3" Grid.Row="1" Grid.Column="0" CornerRadius="8" Background="#1E293B" Padding="8,6" Margin="0,4,4,0">
            <StackPanel>
              <TextBlock x:Name="Lbl3" Text="WARM CACHE" FontSize="9.5" FontWeight="Bold" Foreground="#94A3B8"/>
              <TextBlock x:Name="CardCache" Text="--%" FontSize="14" FontWeight="Bold" Foreground="#10B981" Margin="0,1,0,0"/>
              <TextBlock x:Name="CardCacheSub" Text="No resets" FontSize="9.5" Foreground="#94A3B8" TextTrimming="CharacterEllipsis" Margin="0,2,0,0"/>
            </StackPanel>
          </Border>

          <Border x:Name="Tile4" Grid.Row="1" Grid.Column="1" CornerRadius="8" Background="#1E293B" Padding="8,6" Margin="4,4,0,0">
            <StackPanel>
              <TextBlock x:Name="Lbl4" Text="REQUESTS" FontSize="9.5" FontWeight="Bold" Foreground="#94A3B8"/>
              <TextBlock x:Name="CardReq" Text="--" FontSize="14" FontWeight="Bold" Foreground="#F8FAFC" Margin="0,1,0,0"/>
            </StackPanel>
          </Border>
        </Grid>
      </StackPanel>
    </Grid>
  </Border>
</Window>
"@

$reader = New-Object System.Xml.XmlNodeReader $xaml
$window = [Windows.Markup.XamlReader]::Load($reader)

$RootBorder = $window.FindName("RootBorder")
$PillView = $window.FindName("PillView")
$CardView = $window.FindName("CardView")
$PillDot = $window.FindName("PillDot")
$PillState = $window.FindName("PillState")
$PillGuard = $window.FindName("PillGuard")
$PillProj = $window.FindName("PillProj")
$PillSpeed = $window.FindName("PillSpeed")
$PillCtx = $window.FindName("PillCtx")
$PillCache = $window.FindName("PillCache")
$PillReq = $window.FindName("PillReq")
$BtnExpand = $window.FindName("BtnExpand")
$BtnClosePill = $window.FindName("BtnClosePill")

$CardDot = $window.FindName("CardDot")
$CardTitle = $window.FindName("CardTitle")
$CardGuardBadge = $window.FindName("CardGuardBadge")
$CardGuardText = $window.FindName("CardGuardText")
$CardStateBadge = $window.FindName("CardStateBadge")
$CardStateText = $window.FindName("CardStateText")
$CardScopeBadge = $window.FindName("CardScopeBadge")
$CardScopeText = $window.FindName("CardScopeText")
$BtnCollapse = $window.FindName("BtnCollapse")
$BtnCloseCard = $window.FindName("BtnCloseCard")
$CardConv = $window.FindName("CardConv")
$CardModel = $window.FindName("CardModel")
$CardSpeed = $window.FindName("CardSpeed")
$CardCtx = $window.FindName("CardCtx")
$CardCtxBar = $window.FindName("CardCtxBar")
$CardCtxSub = $window.FindName("CardCtxSub")
$CardCache = $window.FindName("CardCache")
$CardCacheSub = $window.FindName("CardCacheSub")
$CardReq = $window.FindName("CardReq")
$Tile1 = $window.FindName("Tile1")
$Tile2 = $window.FindName("Tile2")
$Tile3 = $window.FindName("Tile3")
$Tile4 = $window.FindName("Tile4")
$Lbl1 = $window.FindName("Lbl1")
$Lbl2 = $window.FindName("Lbl2")
$Lbl3 = $window.FindName("Lbl3")
$Lbl4 = $window.FindName("Lbl4")

function New-Brush([string]$hex) {
    $conv = New-Object System.Windows.Media.BrushConverter
    return $conv.ConvertFromString($hex)
}

function Format-Tok([double]$n) {
    if ($n -ge 1000000) { return ("{0:N2}M" -f ($n / 1000000)) }
    if ($n -ge 1000) { return ("{0:N1}k" -f ($n / 1000)) }
    return [string][Math]::Round($n)
}

function Format-RelTime([string]$iso) {
    if ([string]::IsNullOrWhiteSpace($iso)) { return "" }
    try {
        $dt = [DateTimeOffset]::Parse($iso)
        $diff = [DateTimeOffset]::UtcNow - $dt.ToUniversalTime()
        $secs = [Math]::Max(0, [int]$diff.TotalSeconds)
        if ($secs -lt 60) { return "just now" }
        $mins = [int]$diff.TotalMinutes
        if ($mins -lt 60) { return ("{0}m ago" -f $mins) }
        $hrs = [int]$diff.TotalHours
        if ($hrs -lt 24) { return ("{0}h ago" -f $hrs) }
        $days = [int]$diff.TotalDays
        return ("{0}d ago" -f $days)
    } catch {
        return ""
    }
}

function Format-ResetReason([string]$reason) {
    switch ($reason) {
        "compaction" { return "compact" }
        "model_switch" { return "model" }
        "idle_ttl_15m" { return "idle 15m+" }
        "idle_ttl_5m" { return "idle 5m+" }
        "prefix_change" { return "prefix" }
        "ttl_or_prefix_change" { return "TTL" }
        default { return $reason }
    }
}

$script:CurrentMode = "pill"
$script:LastServerMode = ""
$script:WantTopmost = $false
$script:LastTopmostApplied = $null
$script:FailCount = 0

function Set-HudTopmost([bool]$pinned) {
    $script:WantTopmost = $pinned
    $window.Topmost = $pinned
    try {
        $hwnd = (New-Object System.Windows.Interop.WindowInteropHelper($window)).Handle
        if ($hwnd -ne [IntPtr]::Zero) {
            if ($pinned) { $flag = [IntPtr](-1) } else { $flag = [IntPtr](-2) }
            [CrHudWin32]::SetWindowPos($hwnd, $flag, 0, 0, 0, 0, 0x0013) | Out-Null
        }
    } catch {}
}

function Set-ViewMode([string]$mode) {
    $script:CurrentMode = $mode
    if ($mode -eq "card") {
        $PillView.Visibility = [System.Windows.Visibility]::Collapsed
        $CardView.Visibility = [System.Windows.Visibility]::Visible
        $RootBorder.CornerRadius = New-Object System.Windows.CornerRadius(14)
        $RootBorder.Padding = New-Object System.Windows.Thickness(12, 10, 12, 10)
    } else {
        $PillView.Visibility = [System.Windows.Visibility]::Visible
        $CardView.Visibility = [System.Windows.Visibility]::Collapsed
        $RootBorder.CornerRadius = New-Object System.Windows.CornerRadius(18)
        $RootBorder.Padding = New-Object System.Windows.Thickness(11, 6, 11, 6)
    }
}

function Apply-WidgetTheme([string]$themeName, [double]$ctxPct, [double]$warnPct, [double]$dangerPct) {
    $isLight = ($themeName -eq "light")
    if ($isLight) {
        $RootBorder.Background = New-Brush "#FFFFFFFF"
        $RootBorder.BorderBrush = New-Brush "#880284C7"
        $fgMain = New-Brush "#0F172A"
        $fgSub = New-Brush "#475569"
        $tileBg = New-Brush "#F1F5F9"
        $btnBg = New-Brush "#E2E8F0"
        $accent = New-Brush "#0284C7"
    } else {
        $RootBorder.Background = New-Brush "#FF0F172A"
        $RootBorder.BorderBrush = New-Brush "#8838BDF8"
        $fgMain = New-Brush "#F8FAFC"
        $fgSub = New-Brush "#94A3B8"
        $tileBg = New-Brush "#1E293B"
        $btnBg = New-Brush "#273449"
        $accent = New-Brush "#38BDF8"
    }

    $ctxBrush = $accent
    if ($ctxPct -ge $dangerPct) {
        $ctxBrush = New-Brush "#EF4444"
    } elseif ($ctxPct -ge $warnPct) {
        $ctxBrush = New-Brush "#F59E0B"
    }

    $PillProj.Foreground = $fgSub
    $PillSpeed.Foreground = $fgMain
    $PillReq.Foreground = $fgSub
    $PillCtx.Foreground = $ctxBrush
    $CardTitle.Foreground = $fgMain
    $CardConv.Foreground = $fgSub
    $CardModel.Foreground = $fgSub
    $CardSpeed.Foreground = $fgMain
    $CardReq.Foreground = $fgMain
    $CardCtx.Foreground = $ctxBrush
    $CardCtxBar.Background = $ctxBrush
    $CardCtxSub.Foreground = $fgSub
    $CardCacheSub.Foreground = $fgSub

    $CardScopeBadge.Background = $btnBg
    $CardScopeText.Foreground = $fgSub
    $BtnExpand.Background = $btnBg
    $BtnExpand.Foreground = $fgMain
    $BtnClosePill.Background = $btnBg
    $BtnClosePill.Foreground = $fgSub
    $BtnCollapse.Background = $btnBg
    $BtnCollapse.Foreground = $fgMain
    $BtnCloseCard.Background = $btnBg
    $BtnCloseCard.Foreground = $fgSub

    $Tile1.Background = $tileBg
    $Tile2.Background = $tileBg
    $Tile3.Background = $tileBg
    $Tile4.Background = $tileBg
    $Lbl1.Foreground = $fgSub
    $Lbl2.Foreground = $fgSub
    $Lbl3.Foreground = $fgSub
    $Lbl4.Foreground = $fgSub
}

# Restore saved window position or place top-right of primary work area
$workArea = [System.Windows.SystemParameters]::WorkArea
$restoredPos = $false
if (Test-Path $PosFile) {
    try {
        $posObj = Get-Content $PosFile -Raw | ConvertFrom-Json
        if ($null -ne $posObj.left -and $null -ne $posObj.top) {
            $left = [double]$posObj.left
            $top = [double]$posObj.top
            if ($left -ge $workArea.Left -and $left -le ($workArea.Right - 80) -and $top -ge $workArea.Top -and $top -le ($workArea.Bottom - 40)) {
                $window.Left = $left
                $window.Top = $top
                $restoredPos = $true
            }
        }
    } catch {}
}
if (-not $restoredPos) {
    $window.Left = [Math]::Max($workArea.Left + 16, $workArea.Right - 460)
    $window.Top = $workArea.Top + 18
}

$RootBorder.Add_MouseLeftButtonDown({
    param($sender, $e)
    if ($e.ChangedButton -eq [System.Windows.Input.MouseButton]::Left) {
        try { $window.DragMove() } catch {}
    }
})

$RootBorder.Add_MouseLeftButtonUp({
    try {
        $posJson = @{ left = [Math]::Round($window.Left); top = [Math]::Round($window.Top) } | ConvertTo-Json -Compress
        [System.IO.File]::WriteAllText($PosFile, $posJson)
    } catch {}
})

$BtnExpand.Add_Click({ Set-ViewMode "card" })
$BtnCollapse.Add_Click({ Set-ViewMode "pill" })
$BtnClosePill.Add_Click({ $window.Close() })
$BtnCloseCard.Add_Click({ $window.Close() })

$window.Add_Deactivated({
    if ($script:WantTopmost) {
        Set-HudTopmost $true
    }
})

$window.Add_Closed({
    try {
        if (Test-Path $PidFile) {
            $stored = (Get-Content $PidFile -Raw).Trim()
            if ($stored -eq [string]$PID) {
                Remove-Item -Force -Path $PidFile -ErrorAction SilentlyContinue
            }
        }
    } catch {}
})

$timer = New-Object System.Windows.Threading.DispatcherTimer
$timer.Interval = [TimeSpan]::FromSeconds(2)

$RefreshHud = {
    try {
        $hud = Invoke-RestMethod -Method Get -Uri "$ApiBase/api/hud" -Headers @{ "x-cr-token" = $Token } -TimeoutSec 2
        $script:FailCount = 0

        $s = $hud.settings
        if ($null -ne $s) {
            if ($null -ne $s.floatingAlwaysOnTop) {
                $want = [bool]$s.floatingAlwaysOnTop
                if ($null -eq $script:LastTopmostApplied -or $script:LastTopmostApplied -ne $want) {
                    $script:LastTopmostApplied = $want
                    Set-HudTopmost $want
                }
            }
            if ($null -ne $s.floatingOpacity) {
                $op = [double]$s.floatingOpacity
                if ($op -lt 0.35) { $op = 0.35 }
                if ($op -gt 1.0) { $op = 1.0 }
                $window.Opacity = $op
            }
            if ($null -ne $s.floatingMode -and $s.floatingMode -ne $script:LastServerMode) {
                $script:LastServerMode = [string]$s.floatingMode
                Set-ViewMode ([string]$s.floatingMode)
            }
        }

        $spd = "--"
        if ($null -ne $hud.avgTokensPerSec) { $spd = [string]$hud.avgTokensPerSec }
        $ctxPct = 0.0
        if ($null -ne $hud.contextPct) { $ctxPct = [double]$hud.contextPct }
        $ctxTok = Format-Tok ([double]$hud.contextTokens)
        $cachePct = [Math]::Round(([double]$hud.warmCacheHitRate) * 100, 1)
        $reqText = [string]$hud.requests
        if ([int]$hud.subagentRequests -gt 0) {
            $reqText = ("{0} (+{1}s)" -f $hud.mainRequests, $hud.subagentRequests)
        }

        $isRunning = ([string]$hud.runState -eq "running")
        $elapsed = $hud.turnElapsedSec
        if ($isRunning) {
            if ($null -ne $elapsed) { $runLabel = ("RUN {0}s" -f [int]$elapsed) } else { $runLabel = "RUN" }
            $PillState.Text = $runLabel
            $PillState.Visibility = [System.Windows.Visibility]::Visible
            $CardStateText.Text = $runLabel
            $CardStateText.Foreground = New-Brush "#10B981"
            $CardStateBadge.Background = New-Brush "#132E28"
        } else {
            $PillState.Visibility = [System.Windows.Visibility]::Collapsed
            $CardStateText.Text = "IDLE"
            $CardStateText.Foreground = New-Brush "#94A3B8"
            if ($null -ne $s -and [string]$s.theme -eq "light") {
                $CardStateBadge.Background = New-Brush "#E2E8F0"
            } else {
                $CardStateBadge.Background = New-Brush "#273449"
            }
        }

        $gCount = 0
        if ($null -ne $hud.guardrailCount) { $gCount = [int]$hud.guardrailCount }
        $gTip = ""
        if ($gCount -gt 0 -and $null -ne $hud.guardrailAlerts) {
            $msgs = @($hud.guardrailAlerts | ForEach-Object { [string]$_.message })
            $gTip = ($msgs -join "`n")
        }
        if ($gCount -gt 0) {
            $PillGuard.Text = ("!{0}" -f $gCount)
            $PillGuard.ToolTip = $gTip
            $PillGuard.Visibility = [System.Windows.Visibility]::Visible
            $CardGuardText.Text = ("! {0}" -f $gCount)
            $CardGuardBadge.ToolTip = $gTip
            $CardGuardBadge.Visibility = [System.Windows.Visibility]::Visible
        } else {
            $PillGuard.Visibility = [System.Windows.Visibility]::Collapsed
            $CardGuardBadge.Visibility = [System.Windows.Visibility]::Collapsed
        }

        $projName = ""
        if ($null -ne $hud.projectName) { $projName = [string]$hud.projectName }
        if ($projName -ne "") {
            $PillProj.Text = $projName
            $PillProj.Visibility = [System.Windows.Visibility]::Visible
        } else {
            $PillProj.Visibility = [System.Windows.Visibility]::Collapsed
        }

        $PillSpeed.Text = "$spd tok/s"
        $PillCtx.Text = ("Ctx {0}% ({1})" -f $ctxPct, $ctxTok)
        $PillCache.Text = ("Cache {0}%" -f $cachePct)
        if ($null -ne $hud.requestsSinceLastCacheReset -and [int]$hud.requestsSinceLastCacheReset -eq 0) {
            $PillCache.Foreground = New-Brush "#F59E0B"
        } else {
            $PillCache.Foreground = New-Brush "#10B981"
        }
        $PillReq.Text = ("Req {0}" -f $hud.requests)

        $hudScope = [string]$hud.scope
        if ($hudScope -eq "global") {
            $CardScopeText.Text = "All"
            $CardConv.Text = [string]$hud.activeTitle
        } elseif ($hudScope -eq "project") {
            $CardScopeText.Text = "Proj"
            $CardConv.Text = [string]$hud.activeTitle
        } else {
            $CardScopeText.Text = "Conv"
            if ($projName -ne "") {
                $CardConv.Text = ("{0} · {1}" -f $projName, [string]$hud.activeTitle)
            } else {
                $CardConv.Text = [string]$hud.activeTitle
            }
        }
        $warnPct = 70.0
        $dangerPct = 85.0
        if ($null -ne $s -and $null -ne $s.contextWarningPct) { $warnPct = [double]$s.contextWarningPct }
        if ($null -ne $s -and $null -ne $s.contextDangerPct) { $dangerPct = [double]$s.contextDangerPct }

        if ($null -ne $hud.activeModel -and [string]$hud.activeModel -ne "") {
            $tierPrefix = ""
            if ([string]$hud.activeTier -eq "plan") {
                $tierPrefix = "[PLAN] "
            } elseif ([string]$hud.activeTier -eq "execution") {
                $tierPrefix = "[EXEC] "
            }
            $CardModel.Text = ($tierPrefix + [string]$hud.activeModel)
            $CardModel.Visibility = [System.Windows.Visibility]::Visible
        } else {
            $CardModel.Visibility = [System.Windows.Visibility]::Collapsed
        }
        $CardSpeed.Text = "$spd tok/s"
        $CardCtx.Text = ("{0}% ({1})" -f $ctxPct, $ctxTok)
        $CardCache.Text = ("{0}%" -f $cachePct)
        $CardReq.Text = $reqText

        $burn = $hud.contextBurn
        if ($null -ne $burn) {
            if ($ctxPct -ge $dangerPct) {
                $CardCtxSub.Text = ("Above {0}% danger" -f [int]$dangerPct)
            } elseif ($null -ne $burn.turnsToDanger) {
                $CardCtxSub.Text = ("~{0} turns to {1}%" -f [int]$burn.turnsToDanger, [int]$burn.dangerPct)
            } elseif ($null -ne $burn.avgTokensPerTurn -and [double]$burn.avgTokensPerTurn -gt 0) {
                $CardCtxSub.Text = ("+{0}/turn" -f (Format-Tok ([double]$burn.avgTokensPerTurn)))
            } else {
                $CardCtxSub.Text = ""
            }
        } else {
            $CardCtxSub.Text = ""
        }

        $savedTok = 0.0
        if ($null -ne $hud.cacheSavings -and $null -ne $hud.cacheSavings.tokensSaved) {
            $savedTok = [double]$hud.cacheSavings.tokensSaved
        } elseif ($null -ne $hud.cacheReadTokens) {
            $savedTok = [double]$hud.cacheReadTokens
        }
        $tipParts = @("Saved by cache: " + (Format-Tok $savedTok) + " tok")
        if ($null -ne $hud.cacheSavings -and $hud.cacheSavings.estimatorEnabled -eq $true -and $null -ne $hud.cacheSavings.estimatedValueSaved) {
            $sym = "$"
            if ($null -ne $hud.cacheSavings.currencySymbol -and [string]$hud.cacheSavings.currencySymbol -ne "") {
                $sym = [string]$hud.cacheSavings.currencySymbol
            }
            $ev = [double]$hud.cacheSavings.estimatedValueSaved
            if ($ev -gt 0 -and $ev -lt 0.01) {
                $tipParts += ("Offline API est.: ~{0}{1:N4}" -f $sym, $ev)
            } else {
                $tipParts += ("Offline API est.: ~{0}{1:N2}" -f $sym, $ev)
            }
        }
        if ($null -ne $hud.lastCacheResetOverheadTokens) {
            $tipParts += ("Last reset overhead: +" + (Format-Tok ([double]$hud.lastCacheResetOverheadTokens)) + " tok")
        }
        $Tile3.ToolTip = ($tipParts -join " | ")

        if ($null -ne $hud.lastCacheResetAt -and [string]$hud.lastCacheResetAt -ne "") {
            $rel = Format-RelTime ([string]$hud.lastCacheResetAt)
            $rsn = Format-ResetReason ([string]$hud.lastCacheResetReason)
            if ($rel -ne "" -and $rsn -ne "") {
                $CardCacheSub.Text = ("Reset {0} · {1}" -f $rel, $rsn)
            } elseif ($rel -ne "") {
                $CardCacheSub.Text = ("Reset {0}" -f $rel)
            } elseif ($null -ne $hud.requestsSinceLastCacheReset) {
                $CardCacheSub.Text = ("Reset {0} req ago" -f [int]$hud.requestsSinceLastCacheReset)
            } else {
                $CardCacheSub.Text = "Reset recorded"
            }
        } elseif ($savedTok -gt 0) {
            $CardCacheSub.Text = ("Saved {0} tok" -f (Format-Tok $savedTok))
        } else {
            $CardCacheSub.Text = "No resets"
        }

        $barWidth = [Math]::Max(4, [Math]::Min(128, ($ctxPct / 100.0) * 128.0))
        $CardCtxBar.Width = $barWidth

        $themeName = "dark"
        if ($null -ne $s -and $null -ne $s.theme) { $themeName = [string]$s.theme }
        Apply-WidgetTheme $themeName $ctxPct $warnPct $dangerPct

        if ($isRunning) {
            $dotBrush = New-Brush "#10B981"
        } elseif ($hud.timingHookActive) {
            $dotBrush = New-Brush "#38BDF8"
        } else {
            $dotBrush = New-Brush "#64748B"
        }
        $PillDot.Fill = $dotBrush
        $CardDot.Fill = $dotBrush
    } catch {
        $script:FailCount = $script:FailCount + 1
        if ($script:FailCount -ge 5) {
            $timer.Stop()
            $window.Close()
        }
    }
}

$timer.Add_Tick($RefreshHud)
$window.Add_Loaded({
    & $RefreshHud
    $timer.Start()
})

$window.ShowDialog() | Out-Null
