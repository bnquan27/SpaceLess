$ErrorActionPreference="Stop"
Add-Type -AssemblyName System.Runtime.WindowsRuntime
$null=[Windows.Media.Editing.MediaComposition,Windows.Media.Editing,ContentType=WindowsRuntime]
$null=[Windows.Media.Editing.MediaClip,Windows.Media.Editing,ContentType=WindowsRuntime]
$null=[Windows.Storage.StorageFile,Windows.Storage,ContentType=WindowsRuntime]
$null=[Windows.Media.Transcoding.TranscodeFailureReason,Windows.Media.Transcoding,ContentType=WindowsRuntime]
$null=[Windows.UI.Colors,Windows.UI,ContentType=WindowsRuntime]
$path=Join-Path $PSScriptRoot 'target\colors.mp4'
[IO.File]::WriteAllBytes($path,[byte[]]@())
$methods=[System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object {$_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1}
$op=$methods | Where-Object {$_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation' + [char]96 +'1'} | Select-Object -First 1
$progress=$methods | Where-Object {$_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperationWithProgress' + [char]96 +'2'} | Select-Object -First 1
$f=$op.MakeGenericMethod([Windows.Storage.StorageFile]).Invoke($null,@([Windows.Storage.StorageFile]::GetFileFromPathAsync($path))).Result
$c=[Windows.Media.Editing.MediaComposition]::new()
foreach($color in @([Windows.UI.Colors]::Orange,[Windows.UI.Colors]::RoyalBlue,[Windows.UI.Colors]::ForestGreen)){
$clip=[Windows.Media.Editing.MediaClip]::CreateFromColor($color,[TimeSpan]::FromSeconds(2))
[Collections.Generic.ICollection[Windows.Media.Editing.MediaClip]].GetMethod('Add').Invoke($c.Clips,@($clip))
}
$progress.MakeGenericMethod([Windows.Media.Transcoding.TranscodeFailureReason],[double]).Invoke($null,@($c.RenderToFileAsync($f))).Result
Get-Item $path | Select-Object Length