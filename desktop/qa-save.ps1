param([int]$AppId, [string]$Destination)
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName UIAutomationClient,UIAutomationTypes
$a = [Windows.Automation.AutomationElement]
$desc = [Windows.Automation.TreeScope]::Descendants
Add-Type @'
using System;
using System.Runtime.InteropServices;
public static class SaveDialogWindow {
    [DllImport("user32.dll")] public static extern bool PostMessage(IntPtr window, uint message, IntPtr wParam, IntPtr lParam);
    [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr window, out uint process);
    [DllImport("user32.dll")] public static extern IntPtr GetDlgItem(IntPtr window, int id);
    [DllImport("user32.dll", CharSet=CharSet.Unicode)] public static extern int GetWindowText(IntPtr window, System.Text.StringBuilder text, int capacity);
    [DllImport("user32.dll", CharSet=CharSet.Unicode)] private static extern IntPtr SendMessageTimeout(IntPtr window, uint message, IntPtr wParam, System.Text.StringBuilder text, uint flags, uint timeout, out IntPtr result);
    private delegate bool ChildCallback(IntPtr window, IntPtr data);
    [DllImport("user32.dll")] private static extern bool EnumChildWindows(IntPtr window, ChildCallback callback, IntPtr data);
    [DllImport("user32.dll")] private static extern int GetDlgCtrlID(IntPtr window);
    [DllImport("user32.dll", CharSet=CharSet.Unicode)] private static extern int GetClassName(IntPtr window, System.Text.StringBuilder value, int capacity);
    public static IntPtr FindControl(IntPtr window, int id, string expectedClass) {
        IntPtr result = IntPtr.Zero;
        EnumChildWindows(window, (child, data) => {
            if (GetDlgCtrlID(child) != id) return true;
            var name = new System.Text.StringBuilder(128);
            GetClassName(child, name, name.Capacity);
            if (name.ToString() != expectedClass) return true;
            result = child;
            return false;
        }, IntPtr.Zero);
        return result;
    }
    [DllImport("user32.dll", CharSet=CharSet.Unicode)] public static extern IntPtr SendMessageTimeout(IntPtr window, uint message, IntPtr wParam, string text, uint flags, uint timeout, out IntPtr result);
}
'@
$match = [Windows.Automation.AndCondition]::new(
    [Windows.Automation.PropertyCondition]::new($a::ProcessIdProperty, $AppId),
    [Windows.Automation.PropertyCondition]::new($a::ClassNameProperty, '#32770'))
$deadline = [DateTime]::UtcNow.AddSeconds(40)
foreach ($id in 2,1) {
    do {
        Start-Sleep -Milliseconds 150
        $dialog = $a::RootElement.FindFirst([Windows.Automation.TreeScope]::Children, $match)
        if (!$dialog) {
            $owner = [Windows.Automation.PropertyCondition]::new($a::ProcessIdProperty, $AppId)
            foreach ($window in $a::RootElement.FindAll([Windows.Automation.TreeScope]::Children, $owner)) {
                $dialog = $window.FindFirst($desc,$match)
                if ($dialog) { break }
            }
        }
        if ([DateTime]::UtcNow -gt $deadline) { throw "Save dialog missing for QA process $AppId" }
    } until ($dialog)
    Start-Sleep -Milliseconds 450
    $handle = [IntPtr]$dialog.Current.NativeWindowHandle
    [uint32]$ownerId = 0
    [void][SaveDialogWindow]::GetWindowThreadProcessId($handle, [ref]$ownerId)
    if ($ownerId -ne $AppId) { throw 'Not the QA dialog' }
    $edit = [SaveDialogWindow]::FindControl($handle, 1001, 'Edit')
    if ($edit -eq [IntPtr]::Zero) { throw 'Missing filename field' }
    if ($id -eq 1) {
        if (Test-Path -LiteralPath $Destination) { throw 'Destination already exists' }
        $result = [IntPtr]::Zero
        if ([SaveDialogWindow]::SendMessageTimeout($edit, 0x000C, [IntPtr]::Zero, $Destination, 2, 3000, [ref]$result) -eq [IntPtr]::Zero -or $result -eq [IntPtr]::Zero) { throw 'Could not set filename' }
    }
    $button = [SaveDialogWindow]::GetDlgItem($handle, $id)
    if (!$button -or ![SaveDialogWindow]::PostMessage($button, 0x00F5, [IntPtr]::Zero, [IntPtr]::Zero)) { throw 'Could not invoke button' }
    Write-Output "QA Save dialog invoked $id"
    Start-Sleep -Milliseconds 800
}
