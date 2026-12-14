param([string]$Api = 'http://127.0.0.1:55784/api/v1')
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName UIAutomationClient, UIAutomationTypes
$binary = Join-Path $PSScriptRoot 'target\debug\spaceless.exe'

function Test-PreviewWindow([string]$flags, [string]$keys, [string[]]$expected) {
    $testEnv = @{ SPACELESS_QA_KEYS = $keys; SPACELESS_SCREENSHOT = $null; SPACELESS_DESKTOP_LOCAL_API = $Api }
    $proc = Start-Process -FilePath $binary -ArgumentList $flags -WindowStyle Normal -PassThru -Environment $testEnv
    try {
        $deadline = (Get-Date).AddSeconds(10)
        do {
            Start-Sleep -Milliseconds 150
            $proc.Refresh()
            if ($proc.HasExited) { throw "SpaceLess exited early ($($proc.ExitCode))" }
            if ($proc.MainWindowHandle -eq [IntPtr]::Zero) { continue }
            Start-Sleep -Milliseconds 350
            $window = [System.Windows.Automation.AutomationElement]::FromHandle($proc.MainWindowHandle)
            $nodes = $window.FindAll([System.Windows.Automation.TreeScope]::Descendants, [System.Windows.Automation.Condition]::TrueCondition)
            $labels = foreach ($node in $nodes) {
                $item = $node.Current
                if (!$item.ControlType) { continue }
                "$($item.ControlType.ProgrammaticName.Replace('ControlType.', '')) $($item.Name)"
            }
            $missing = @($expected | Where-Object { $_ -notin $labels })
            if (!$missing.Count) {
                Write-Output "PASS $flags [$keys] ($($nodes.Count) nodes)"
                return
            }
        } while ((Get-Date) -lt $deadline)
        throw "Missing in $flags [$keys]: $($missing -join ', ')"
    } finally {
        if (!$proc.HasExited) {
            $proc.Refresh()
            $null = $proc.CloseMainWindow()
            if (!$proc.WaitForExit(5000)) { throw 'SpaceLess did not close' }
        }
    }
}

$forms = 'sleep:1500 '
$rules = 'Từ 8 đến 128 ký tự, có ít nhất 1 chữ hoa, 1 số và 1 ký tự đặc biệt (không phải khoảng trắng).'
$signUp = $forms + 'shift-tab enter sleep:300 '
Test-PreviewWindow '--small' $forms @('Text Đăng nhập', 'Edit Tên đăng nhập', 'Edit Mật khẩu', 'Button Hiện mật khẩu', 'Button Quên mật khẩu?', 'Button Đăng nhập', 'Button Tạo tài khoản')
Test-PreviewWindow '--small' ($forms + 'enter') @('Edit Tên đăng nhập. Nhập tên đăng nhập.', 'Edit Mật khẩu. Nhập mật khẩu.')
Test-PreviewWindow '--small' ($forms + 'type:qa-khong-ton-tai tab type:sai enter') @('StatusBar Chưa thể đăng nhập. Tên đăng nhập hoặc mật khẩu không khớp. Vui lòng kiểm tra lại.', 'Button Đóng thông báo')
Test-PreviewWindow '--small' ($signUp + 'enter') @('Text Tạo tài khoản', 'Edit Tên đăng nhập. Nhập tên đăng nhập.', 'Edit Họ và tên. Nhập họ và tên.', 'Edit Email. Nhập email.', 'Edit Số điện thoại. Nhập số điện thoại.', 'Edit Ngày sinh. Nhập ngày sinh.', "Edit Mật khẩu. Nhập mật khẩu. $rules", 'Edit Nhập lại mật khẩu. Cần xác nhận mật khẩu.', "StatusBar $rules")
Test-PreviewWindow '--small' ($signUp + 'type:bao%20an tab tab tab type:abc tab type:31022030 tab type:abc enter') @('Edit Tên đăng nhập. Viết liền như bao.an_21, không có dấu cách.', 'Edit Số điện thoại. Chỉ nhập số, hoặc + ở đầu.', 'Edit Ngày sinh. Ngày không hợp lệ.', 'StatusBar Còn thiếu: ít nhất 8 ký tự, chữ hoa, số, ký tự đặc biệt.')
Test-PreviewWindow '--small' ($forms + 'tab tab tab enter sleep:300 type:ban enter') @('Text Khôi phục mật khẩu', 'Edit Email. Email chưa đúng, ví dụ ban@example.com.', 'Button Gửi email khôi phục', 'Button Quay lại đăng nhập')
Test-PreviewWindow "spacelessapp://reset-password/$('ab' * 32)" 'sleep:500 type:Abcdef1!' @('Text Đặt mật khẩu mới', "Edit Mật khẩu mới. $rules", 'Edit Nhập lại mật khẩu mới', 'StatusBar Trung bình', 'StatusBar Đủ điều kiện. Mạnh hơn nếu dài từ 12 ký tự.', 'Button Lưu mật khẩu mới', 'Button Quay lại đăng nhập')
Test-PreviewWindow "spacelessapp://reset-password/$('ab' * 32)" 'sleep:500 type:Abcdef1! tab type:Abcdef1! enter sleep:1500' @('StatusBar Liên kết không còn dùng được. Liên kết đã hết hạn hoặc đã được sử dụng. Hãy yêu cầu email mới.', 'Button Nhập email để nhận liên kết mới')
$Api = 'http://127.0.0.1:1/api/v1'
Test-PreviewWindow '--small' '' @('StatusBar SpaceLess sẽ tự thử lại sau mỗi 10 giây. Bạn cũng có thể thử ngay.', 'Button Thử lại', 'Button Thoát ứng dụng')
