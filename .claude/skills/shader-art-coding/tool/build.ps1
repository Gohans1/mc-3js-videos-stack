# Builds dist/shader.exe and dist/geometry.wasm, the terrain, forest and marsh scenes' geometry. -Test runs the tests first.
param([switch]$Test, [int]$TimeoutSeconds = 900)
$ErrorActionPreference = 'Stop'

# clang/lld-link from scoop LLVM, and the MSVC CRT + Windows SDK libraries fetched by xwin.
$env:PATH = "$env:USERPROFILE\scoop\apps\llvm\current\bin;$env:LOCALAPPDATA\Programs\Blood\bin;$env:PATH"
if (-not $env:LIB -or -not $env:INCLUDE) {
    $sysroot = "$env:LOCALAPPDATA\xwin\winsysroot"
    $msvc = (Get-ChildItem "$sysroot\VC\Tools\MSVC" | Select-Object -Last 1).FullName
    $sdk = (Get-ChildItem "$sysroot\Windows Kits\10\Lib" | Select-Object -Last 1).Name
    $lib = "$sysroot\Windows Kits\10\Lib\$sdk"
    $include = "$sysroot\Windows Kits\10\Include\$sdk"
    $env:LIB = "$msvc\lib\x64;$lib\ucrt\x64;$lib\um\x64"
    $env:INCLUDE = "$msvc\include;$include\ucrt;$include\shared;$include\um;$include\winrt"
}

function Invoke-Blood {
    $process = Start-Process blood -ArgumentList $args -WorkingDirectory $PSScriptRoot -NoNewWindow -PassThru
    $null = $process.Handle
    if (-not $process.WaitForExit($TimeoutSeconds * 1000)) {
        taskkill /T /F /PID $process.Id | Out-Null
        throw "blood $args ran past $TimeoutSeconds s"
    }
    if ($process.ExitCode -ne 0) { throw "blood $args failed ($($process.ExitCode))" }
}

New-Item -ItemType Directory -Force (Join-Path $PSScriptRoot 'dist') | Out-Null
if ($Test) { Invoke-Blood test }
Invoke-Blood build geometry --cdylib --target wasm32-unknown-unknown --release -o dist/geometry.wasm
Invoke-Blood build --release -o dist/shader.exe
