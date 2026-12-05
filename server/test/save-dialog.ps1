param([int]$AppId, [string]$Destination)
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [Text.UTF8Encoding]::new($false)
$ExpectedType = $env:SPACELESS_QA_FILE_TYPE
Add-Type -AssemblyName UIAutomationClient,UIAutomationTypes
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
    public static string Describe(IntPtr window) {
        var values = new System.Collections.Generic.List<string>();
        EnumChildWindows(window, (child, data) => {
            var name = new System.Text.StringBuilder(128);
            GetClassName(child, name, name.Capacity);
            values.Add(name + ":" + GetDlgCtrlID(child));
            return true;
        }, IntPtr.Zero);
        return string.Join(", ", values);
    }
    public static string[] SelectedCombos(IntPtr window) {
        var values = new System.Collections.Generic.List<string>();
        EnumChildWindows(window, (child, data) => {
            var name = new System.Text.StringBuilder(128);
            GetClassName(child, name, name.Capacity);
            if (name.ToString() != "ComboBox") return true;
            IntPtr index, length, ignored;
            if (SendMessageTimeout(child, 0x0147, IntPtr.Zero, (string)null, 2, 500, out index) == IntPtr.Zero || index.ToInt64() < 0) return true;
            if (SendMessageTimeout(child, 0x0149, index, (string)null, 2, 500, out length) == IntPtr.Zero || length.ToInt64() < 0 || length.ToInt64() >= 512) return true;
            var value = new System.Text.StringBuilder(512);
            if (SendMessageTimeout(child, 0x0148, index, value, 2, 500, out ignored) != IntPtr.Zero) values.Add(value.ToString());
            return true;
        }, IntPtr.Zero);
        return values.ToArray();
    }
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
$a = [Windows.Automation.AutomationElement]
$children = [Windows.Automation.TreeScope]::Children
$desc = [Windows.Automation.TreeScope]::Descendants
function Condition($property, $value) { [Windows.Automation.PropertyCondition]::new($property, $value) }
$app = Condition $a::ProcessIdProperty $AppId
$title = Condition $a::NameProperty $env:SPACELESS_QA_SAVE_TITLE
$class = Condition $a::ClassNameProperty '#32770'
$match = [Windows.Automation.AndCondition]::new($app, $title, $class)
$deadline = [DateTime]::UtcNow.AddSeconds(12)
do {
    $dialog = $a::RootElement.FindFirst($children, $match)
    if (!$dialog) {
        foreach ($window in $a::RootElement.FindAll($children, $app)) {
            $dialog = $window.FindFirst($desc, $match)
            if ($dialog) { break }
        }
    }
    if (!$dialog) { Start-Sleep -Milliseconds 150 }
} until ($dialog -or [DateTime]::UtcNow -gt $deadline)
if (!$dialog) {
    $ownedWindows = @($a::RootElement.FindAll($children, $app) | ForEach-Object { $_.Current.Name }) -join ', '
    throw "SpaceLess native Save dialog not found. Owned windows: $ownedWindows"
}
$handle = [IntPtr]$dialog.Current.NativeWindowHandle
[uint32]$ownerId = 0
[void][SaveDialogWindow]::GetWindowThreadProcessId($handle, [ref]$ownerId)
if ($ownerId -ne $AppId) { throw 'Native dialog handle is not owned by SpaceLess QA' }
if ($ExpectedType) {
    $kind = Condition $a::ControlTypeProperty ([Windows.Automation.ControlType]::ComboBox)
    $seen = @()
    $actual = $null
    foreach ($combo in $dialog.FindAll($desc, $kind)) {
        $values = @()
        $pattern = $null
        if ($combo.TryGetCurrentPattern([Windows.Automation.SelectionPattern]::Pattern, [ref]$pattern)) {
            $values += @($pattern.Current.GetSelection() | ForEach-Object { $_.Current.Name })
        }
        $pattern = $null
        if ($combo.TryGetCurrentPattern([Windows.Automation.ValuePattern]::Pattern, [ref]$pattern)) {
            $values += $pattern.Current.Value
        }
        $comboHandle = [IntPtr]$combo.Current.NativeWindowHandle
        $value = [System.Text.StringBuilder]::new(512)
        if ($comboHandle -ne [IntPtr]::Zero) {
            [void][SaveDialogWindow]::GetWindowText($comboHandle, $value, $value.Capacity)
            if ($value.Length) { $values += $value.ToString() }
        }
        $seen += "id=$($combo.Current.AutomationId) name=$($combo.Current.Name) values=$($values -join '|')"
        if ($values -ccontains $ExpectedType) { $actual = $ExpectedType; break }
    }
    if (!$actual) {
        $selected = [SaveDialogWindow]::SelectedCombos($handle)
        if ($selected -ccontains $ExpectedType) { $actual = $ExpectedType }
        else { throw "Native file type mismatch: expected '$ExpectedType'; found $($seen -join '; ') / $($selected -join '; ')" }
    }
    Write-Output (@{ fileType = $actual } | ConvertTo-Json -Compress)
}
if ($Destination) {
    $deadline = [DateTime]::UtcNow.AddSeconds(4)
    do {
        $edit = [SaveDialogWindow]::FindControl($handle, 1001, 'Edit')
        if ($edit -eq [IntPtr]::Zero) { Start-Sleep -Milliseconds 150 }
    } until ($edit -ne [IntPtr]::Zero -or [DateTime]::UtcNow -gt $deadline)
    if ($edit -eq [IntPtr]::Zero) { throw ('Native filename edit not found: ' + [SaveDialogWindow]::Describe($handle)) }
    $result = [IntPtr]::Zero
    if ([SaveDialogWindow]::SendMessageTimeout($edit, 0x000C, [IntPtr]::Zero, $Destination, 2, 3000, [ref]$result) -eq [IntPtr]::Zero -or $result -eq [IntPtr]::Zero) { throw 'Could not set native filename' }
    $action = [SaveDialogWindow]::GetDlgItem($handle, 1)
    if ($action -eq [IntPtr]::Zero -or ![SaveDialogWindow]::PostMessage($action, 0x00F5, [IntPtr]::Zero, [IntPtr]::Zero)) { throw 'Could not submit the owned Save dialog' }
} else {
    if (![SaveDialogWindow]::PostMessage($handle, 0x0010, [IntPtr]::Zero, [IntPtr]::Zero)) { throw 'Could not close the owned Save dialog' }
    exit 0
}