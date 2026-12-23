# Builds everything into dist/. -Test runs the tests first, -Serve starts the server after.
param([switch]$Test, [switch]$Serve, [int]$Port = 8787, [int]$TimeoutSeconds = 900)
$ErrorActionPreference = 'Stop'
$root = $PSScriptRoot
$dist = Join-Path $root 'dist'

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
    $process = Start-Process blood -ArgumentList $args -WorkingDirectory $root -NoNewWindow -PassThru
    $null = $process.Handle
    if (-not $process.WaitForExit($TimeoutSeconds * 1000)) {
        taskkill /T /F /PID $process.Id | Out-Null
        throw "blood $args ran past $TimeoutSeconds s"
    }
    if ($process.ExitCode -ne 0) { throw "blood $args failed ($($process.ExitCode))" }
}

# The directory of a pinned dependency, as `blood pkg info` reports it.
function Get-PackageDir([string]$name) {
    $cached = blood pkg info $name | Select-String 'cached:\s*(\S+)'
    if (-not $cached) { throw "package $name is not fetched; run: blood pkg lock" }
    Join-Path $root $cached.Matches[0].Groups[1].Value
}

Set-Location $root
New-Item -ItemType Directory -Force $dist | Out-Null
if ($Test) {
    Invoke-Blood test app
    Invoke-Blood test catalog
    Invoke-Blood test server
}
Invoke-Blood build app --cdylib --target wasm32-unknown-unknown -o dist/surface.wasm
Invoke-Blood build server -o dist/server.exe
Invoke-Blood build cli -o dist/blood-studio.exe

$web = Join-Path (Get-PackageDir 'ui.web') 'js'
foreach ($name in 'abi.js', 'editor.js', 'host.js', 'render.js', 'trap.js', 'window.js') {
    Copy-Item (Join-Path $web $name) $dist -Force
}
Copy-Item (Join-Path (Get-PackageDir 'ui') 'linux\shaders.wgsl.inc') (Join-Path $dist 'ui.wgsl') -Force
# Keep git from treating dist/ as part of the monorepo, so `git apply` patches plain files.
$env:GIT_CEILING_DIRECTORIES = $root
git -C $dist apply --ignore-whitespace (Join-Path $root 'web\host.patch')
if ($LASTEXITCODE -ne 0) { throw 'web/host.patch no longer applies to the pinned ui.web host' }
Remove-Item Env:GIT_CEILING_DIRECTORIES
Copy-Item (Join-Path $root 'web\*') $dist -Exclude 'host.patch' -Force

bun (Join-Path $root 'viewer\build.ts') $dist
if ($LASTEXITCODE -ne 0) { throw 'the viewer build failed' }

# Placeholder thumbnails for the generated demo catalog.
$thumbs = Join-Path $dist 'thumbs'
if (-not (Test-Path (Join-Path $thumbs '63.jpg'))) {
    New-Item -ItemType Directory -Force $thumbs | Out-Null
    foreach ($i in 0..63) {
        ffmpeg -v error -y -f lavfi -i "testsrc2=size=360x225:rate=1:duration=1,hue=h=$($i * 37)" -frames:v 1 (Join-Path $thumbs "$i.jpg")
        if ($LASTEXITCODE -ne 0) { throw 'ffmpeg failed' }
    }
}

if ($Serve) {
    & (Join-Path $dist 'server.exe') --port $Port --dir $dist
}
