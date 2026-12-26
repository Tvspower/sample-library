# Drags one row of the app onto a plain Windows drop target with real mouse input, and prints the
# path of the file that landed. FL Studio itself is tested by hand.
param([int]$AppId, [int]$X, [int]$Y, [string]$DropLog, [switch]$Cancel, [switch]$DropTarget, [switch]$Place)

$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Windows.Forms, System.Drawing

if ($DropTarget) {
    $form = New-Object Windows.Forms.Form -Property @{
        Text = 'Drop target'; StartPosition = 'Manual'; Left = 700; Top = 40
        Width = 300; Height = 300; AllowDrop = $true; TopMost = $true
    }
    $form.Add_DragEnter({ $_.Effect = 'Copy'; Set-Content "$DropLog.entered" 'yes' })
    $form.Add_DragDrop({ $_.Data.GetData('FileDrop') | Set-Content $DropLog -Encoding UTF8 })
    [void]$form.ShowDialog()
    exit
}

Add-Type @'
using System;
using System.Runtime.InteropServices;
public static class Native {
    [StructLayout(LayoutKind.Sequential)] public struct Point { public int X, Y; }
    [DllImport("user32.dll")] public static extern void mouse_event(uint flags, int x, int y, uint data, UIntPtr extra);
    [DllImport("user32.dll")] public static extern void keybd_event(byte key, byte scan, uint flags, UIntPtr extra);
    [DllImport("user32.dll")] public static extern bool MoveWindow(IntPtr window, int x, int y, int width, int height, bool repaint);
    [DllImport("user32.dll")] public static extern bool ClientToScreen(IntPtr window, ref Point point);
}
'@

function Move-Mouse([int]$ToX, [int]$ToY) {
    $from = [Windows.Forms.Cursor]::Position
    foreach ($step in 0..20) {
        $position = New-Object Drawing.Point ([int]($from.X + ($ToX - $from.X) * $step / 20)), ([int]($from.Y + ($ToY - $from.Y) * $step / 20))
        [Windows.Forms.Cursor]::Position = $position
        # A zero-length move makes Windows report the new position as mouse input.
        [Native]::mouse_event(0x0001, 0, 0, 0, [UIntPtr]::Zero)
        Start-Sleep -Milliseconds 30
    }
}

$window = (Get-Process -Id $AppId).MainWindowHandle
if ($Place) {
    # Leaves room for the drop target beside the app.
    [void][Native]::MoveWindow($window, 10, 40, 680, 700, $true)
    exit
}

Remove-Item $DropLog, "$DropLog.entered" -ErrorAction SilentlyContinue
$start = New-Object Native+Point -Property @{ X = $X; Y = $Y }
[void][Native]::ClientToScreen($window, [ref]$start)
$target = Start-Process powershell -PassThru -NoNewWindow -ArgumentList '-STA', '-ExecutionPolicy', 'Bypass', '-File', $PSCommandPath, '-DropLog', "`"$DropLog`"", '-DropTarget'
try {
    # The first PowerShell window on a fresh machine can take many seconds to open.
    $deadline = (Get-Date).AddSeconds(40)
    while (-not $target.MainWindowHandle) {
        if ((Get-Date) -gt $deadline) { throw 'The drop target did not open' }
        Start-Sleep -Milliseconds 250
        $target.Refresh()
    }
    Start-Sleep -Seconds 1
    Move-Mouse $start.X $start.Y
    $pressed = [Diagnostics.Stopwatch]::StartNew()
    [Native]::mouse_event(0x0002, 0, 0, 0, [UIntPtr]::Zero)
    Move-Mouse 850 200
    # Like a person, this lets go once the file is over the target. The first drag after a start
    # can begin late on a slow machine.
    while (-not (Test-Path "$DropLog.entered") -and $pressed.Elapsed.TotalSeconds -lt 10) {
        Move-Mouse 851 200
        Move-Mouse 850 200
    }
    $arrived = if (Test-Path "$DropLog.entered") { 'was there' } else { 'had not arrived' }
    Write-Host "The drag $arrived $($pressed.ElapsedMilliseconds) ms after the press"
    Start-Sleep -Milliseconds 500
    if ($Cancel) {
        [Native]::keybd_event(0x1B, 1, 0, [UIntPtr]::Zero)
        Start-Sleep -Milliseconds 100
        [Native]::keybd_event(0x1B, 1, 2, [UIntPtr]::Zero)
        Start-Sleep -Milliseconds 500
    }
    [Native]::mouse_event(0x0004, 0, 0, 0, [UIntPtr]::Zero)
    Start-Sleep -Seconds 1
    if (-not (Get-Process -Id $AppId).Responding) { throw 'The app stopped responding' }
} finally {
    Stop-Process $target
}
