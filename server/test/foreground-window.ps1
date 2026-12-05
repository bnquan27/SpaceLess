param([Parameter(Mandatory=$true)][string]$Title, [switch]$ObserveOnly)
$ErrorActionPreference = 'Stop'
Add-Type @'
using System;
using System.Runtime.InteropServices;
using System.Text;
public static class ForegroundWindow {
    [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
    [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr window);
    [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr window, out uint process);
    [DllImport("user32.dll", CharSet=CharSet.Unicode)] public static extern int GetWindowText(IntPtr window, StringBuilder text, int capacity);
}
'@
$windows = @(Get-Process | Where-Object { $_.MainWindowHandle -ne 0 -and $_.MainWindowTitle.Contains($Title) })
if ($windows.Count -ne 1) { throw 'Expected one window with the synthetic QA title' }
$window = $windows[0]
if (!$ObserveOnly) {
    [void][ForegroundWindow]::SetForegroundWindow($window.MainWindowHandle)
    Start-Sleep -Milliseconds 150
}
$handle = [ForegroundWindow]::GetForegroundWindow()
[uint32]$owner = 0
[void][ForegroundWindow]::GetWindowThreadProcessId($handle, [ref]$owner)
$currentTitle = [Text.StringBuilder]::new(512)
[void][ForegroundWindow]::GetWindowText($handle, $currentTitle, $currentTitle.Capacity)
$confirmed = $handle -eq $window.MainWindowHandle -and $owner -eq $window.Id -and $currentTitle.ToString().Contains($Title)
@{ confirmed = $confirmed; pid = $owner; hwnd = $handle.ToInt64() } | ConvertTo-Json -Compress