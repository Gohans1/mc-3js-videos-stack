# Builds the native Windows probe into %LOCALAPPDATA%\blood-studio-desktop\out.
# The workspace is staged there because Blood's store paths exceed MAX_PATH under a deep checkout.
# -Dev builds unoptimized for iteration. A cold release build takes tens of minutes here; finished
# objects are cached, so a run that hits the timeout resumes on the next one.
param([switch]$Run, [switch]$Dev, [int]$TimeoutSeconds = 2400)
$ErrorActionPreference = 'Stop'
$root = Split-Path $PSScriptRoot
$home_ = Join-Path $env:LOCALAPPDATA 'blood-studio-desktop'
$stage = Join-Path $home_ 'ws'
$out = Join-Path $home_ 'out'

# WebView2 SDK: NuGet package microsoft.web.webview2, unpacked (licence in its LICENSE.txt).
$webview2 = Join-Path $home_ 'sdk\1.0.4402.50\build\native'
if (-not (Test-Path (Join-Path $webview2 'include\WebView2.h'))) { throw "WebView2 SDK missing: $webview2" }

$sysroot = "$env:LOCALAPPDATA\xwin\winsysroot"
$msvc = (Get-ChildItem "$sysroot\VC\Tools\MSVC" | Select-Object -Last 1).FullName
$sdk = (Get-ChildItem "$sysroot\Windows Kits\10\Lib" | Select-Object -Last 1).Name
$lib = "$sysroot\Windows Kits\10\Lib\$sdk"
$include = "$sysroot\Windows Kits\10\Include\$sdk"
$env:PATH = "$env:USERPROFILE\scoop\apps\llvm\current\bin;$env:LOCALAPPDATA\Programs\Blood\bin;$env:PATH"
$env:LIB = "$msvc\lib\x64;$lib\ucrt\x64;$lib\um\x64;$webview2\x64"
$env:INCLUDE = "$msvc\include;$include\ucrt;$include\shared;$include\um;$include\winrt;$webview2\include"

foreach ($name in 'protocol', 'app', 'desktop') {
    robocopy (Join-Path $root $name) (Join-Path $stage $name) /MIR /XD .blood /NFL /NDL /NJH /NJS /NP | Out-Null
    if ($LASTEXITCODE -ge 8) { throw "copying $name failed ($LASTEXITCODE)" }
}
$workspace = @'
Workspace {
    members: ["protocol", "app", "desktop"]
    grants: [
        Grant { via: ["http", "schedule"], caps: [.Clock] }
        Grant { via: ["http", "tls"], caps: [.Fs] }
        Grant { via: ["http", "tls.io"], caps: [.Fs, .Net] }
    ]
    toolchain: "0.0.19"
}
'@
[IO.File]::WriteAllText((Join-Path $stage 'workspace.blood'), $workspace)

function Invoke-Blood {
    $process = Start-Process blood -ArgumentList $args -WorkingDirectory $stage -NoNewWindow -PassThru
    $null = $process.Handle
    if (-not $process.WaitForExit($TimeoutSeconds * 1000)) {
        taskkill /T /F /PID $process.Id | Out-Null
        throw "blood $args ran past $TimeoutSeconds s"
    }
    if ($process.ExitCode -ne 0) { throw "blood $args failed ($($process.ExitCode))" }
}

New-Item -ItemType Directory -Force $out | Out-Null
if (-not (Test-Path (Join-Path $stage 'package.lock'))) { Invoke-Blood pkg lock }
$exe = if ($Dev) { 'blood-studio-desktop-dev.exe' } else { 'blood-studio-desktop.exe' }
$mode = if ($Dev) { '--dev' } else { '--release' }
Invoke-Blood build desktop.main $mode -o (Join-Path $out $exe)

# The viewer page comes from the server, so one must be running on its port.
if ($Run) { & (Join-Path $out $exe) }
