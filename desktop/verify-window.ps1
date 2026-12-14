$ErrorActionPreference = 'Stop'
Add-Type @"
using System;
using System.Runtime.InteropServices;
using System.Threading;
public static class WindowProbe {
  [StructLayout(LayoutKind.Sequential)] public struct Point { public int x,y; }
  [StructLayout(LayoutKind.Sequential)] public struct Rect { public int x,y,r,b; }
  [DllImport("user32.dll")] static extern IntPtr SetThreadDpiAwarenessContext(IntPtr context);
  [DllImport("user32.dll")] static extern bool GetWindowRect(IntPtr h, out Rect r);
  [DllImport("user32.dll")] static extern bool GetCursorPos(out Point p);
  [DllImport("user32.dll")] static extern bool SetCursorPos(int x, int y);
  [DllImport("user32.dll")] static extern IntPtr WindowFromPoint(Point p);
  [DllImport("user32.dll")] static extern IntPtr SendMessage(IntPtr h,int msg,IntPtr a,IntPtr b);
  [DllImport("user32.dll")] static extern bool SetForegroundWindow(IntPtr h);
  [DllImport("user32.dll")] static extern void mouse_event(int flag,int x,int y,int data,IntPtr extra);
  [DllImport("user32.dll")] public static extern bool IsZoomed(IntPtr h);
  [DllImport("user32.dll")] public static extern bool IsIconic(IntPtr h);
  [DllImport("user32.dll")] public static extern bool ShowWindowAsync(IntPtr h,int code);
  [DllImport("user32.dll")] static extern uint GetDpiForWindow(IntPtr h);
  static IntPtr h,previous;
  static Point origin;
  public static Rect Bounds(){Rect r; GetWindowRect(h,out r);return r;}
  public static void Begin(IntPtr handle){
    h=handle;previous=SetThreadDpiAwarenessContext((IntPtr)(-4));GetCursorPos(out origin);
    Console.WriteLine("Windows DPI "+GetDpiForWindow(h)+", GPUI QA scale 125%");
    SetForegroundWindow(h); Thread.Sleep(450);
  }
  public static void End(){SetCursorPos(origin.x,origin.y);if(previous!=IntPtr.Zero)SetThreadDpiAwarenessContext(previous);}
  static Point Find(int hit){
    var r=Bounds();
    for(int y=Math.Max(0,r.y)+(int)(21*GetDpiForWindow(h)/96);y<r.y+75;y+=5)
    for(int x=hit==2?(r.x+r.r)/2:r.r-12;x>r.r-320 || hit==2;x-=6){
      var p=new Point{x=x,y=y};
      if(WindowFromPoint(p)==h && (int)SendMessage(h,0x84,IntPtr.Zero,(IntPtr)((y<<16)|(x&65535)))==hit){
        if(hit!=2){
          // Native caption buttons follow Windows DPI, independent of the GPUI test scale.
          int offset = hit==8 ? 121 : hit==9 ? 76 : 29;
          p.x=r.r-(int)Math.Round(offset*GetDpiForWindow(h)/96.0);
        }
        Console.WriteLine("hit "+hit+" at "+p.x+","+p.y);
        return p;
      }
      if(hit==2)break;
    }
    throw new Exception("Native hit target not found: "+hit);
  }
  public static void Click(int hit,int count,bool drag){
    var p=Find(hit); SetCursorPos(p.x,p.y);Thread.Sleep(140);
    for(int i=0;i<count;i++){
      Point at;GetCursorPos(out at);
      if(at.x!=p.x || at.y!=p.y || WindowFromPoint(at)!=h)throw new Exception("Target moved");
      mouse_event(2,0,0,0,IntPtr.Zero);
      try{Thread.Sleep(95);if(drag)for(int n=1;n<=8;n++){SetCursorPos(p.x+n*6,p.y+n*3);Thread.Sleep(22);}}
      finally{mouse_event(4,0,0,0,IntPtr.Zero);}
      Thread.Sleep(50);
    }
    Thread.Sleep(950);
  }
}
"@
$binary = Join-Path $PSScriptRoot 'target/debug/spaceless.exe'
$testEnv = @{ USERNAME="WindowQA$PID"; SPACELESS_QA_SCALE='125'; SPACELESS_QA_KEYS='sleep:60000'; SPACELESS_DESKTOP_LOCAL_API='http://127.0.0.1:1/api/v1'; SPACELESS_SCREENSHOT=$null }
$proc=Start-Process -FilePath $binary -WindowStyle Normal -PassThru -Environment $testEnv
try {
    for($i=0;$i -lt 60 -and $proc.MainWindowHandle -eq [IntPtr]::Zero;$i++){ Start-Sleep -Milliseconds 200; $proc.Refresh() }
    $h=$proc.MainWindowHandle
    if($h -eq [IntPtr]::Zero){ throw 'No QA window' }
    Start-Sleep -Seconds 2
    [WindowProbe]::Begin($h)
    try {
        $before=[WindowProbe]::Bounds()
        [WindowProbe]::Click(2,1,$true)
        $after=[WindowProbe]::Bounds()
        if($after.x -eq $before.x -and $after.y -eq $before.y){ throw 'No movement' }
        "PASS drag ($($before.x),$($before.y)) -> ($($after.x),$($after.y))"
        [WindowProbe]::Click(2,2,$false)
        if(![WindowProbe]::IsZoomed($h)){throw 'Double click did not maximize'}
        [WindowProbe]::Click(2,2,$false)
        if([WindowProbe]::IsZoomed($h)){throw 'Double click did not restore'}
        'PASS double-click maximize/restore'
        [WindowProbe]::Click(9,1,$false)
        if(![WindowProbe]::IsZoomed($h)){throw "Maximize failed: minimized=$([WindowProbe]::IsIconic($h)) rect=$([WindowProbe]::Bounds()|ConvertTo-Json -Compress)"}
        [WindowProbe]::Click(9,1,$false)
        $restored=[WindowProbe]::Bounds()
        if([WindowProbe]::IsZoomed($h) -or $restored.x -ne $after.x -or ($restored.r -ne $after.r) -or ($restored.y -ne $after.y) -or ($restored.b -ne $after.b)){throw 'Restore failed'}
        'PASS maximize/restore buttons'
        [WindowProbe]::Click(8,1,$false)
        if(![WindowProbe]::IsIconic($h)){throw "Minimize failed zoom=$([WindowProbe]::IsZoomed($h))"}
        $null=[WindowProbe]::ShowWindowAsync($h,9)
        Start-Sleep -Milliseconds 850
        if([WindowProbe]::IsIconic($h)){throw 'Still minimized'}
        'PASS minimize/restore'
        [WindowProbe]::Click(20,1,$false)
        if(!$proc.WaitForExit(5000) -or $proc.ExitCode -ne 0){throw 'Close failed'}
        'PASS close'
    } finally { [WindowProbe]::End() }
} finally {
    if(!$proc.HasExited){$null=$proc.CloseMainWindow()}
}
