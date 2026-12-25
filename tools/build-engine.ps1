param(
  [Parameter(Mandatory)] [string] $Source,
  [Parameter(Mandatory)] [string] $VulkanSdk,
  [Parameter(Mandatory)] [string] $SpeechDetector,
  [Parameter(Mandatory)] [string] $Build
)
$ErrorActionPreference = 'Stop'
$tools = & "${env:ProgramFiles(x86)}\Microsoft Visual Studio\Installer\vswhere.exe" -latest -products * -property installationPath
$cmake = Join-Path $tools 'Common7\IDE\CommonExtensions\Microsoft\CMake\CMake\bin\cmake.exe'
$env:VULKAN_SDK = $VulkanSdk
$env:PATH = "$VulkanSdk\Bin;$env:PATH"

& $cmake -S $Source -B $Build -A x64 `
  -DBUILD_SHARED_LIBS=ON -DGGML_BACKEND_DL=ON -DGGML_CPU_ALL_VARIANTS=ON -DGGML_NATIVE=OFF `
  -DGGML_VULKAN=ON -DGGML_OPENMP=OFF -DWHISPER_BUILD_TESTS=OFF -DWHISPER_BUILD_SERVER=ON
if ($LASTEXITCODE) { throw 'The engine could not be configured.' }
& $cmake --build $Build --config Release --parallel 6
if ($LASTEXITCODE) { throw 'The engine could not be built.' }

$engine = Join-Path $PSScriptRoot '..\src-tauri\engine'
Get-ChildItem $engine -Exclude README.md | Remove-Item -Confirm:$false
$made = Join-Path $Build 'bin\Release'
Copy-Item (Join-Path $made 'whisper-server.exe') $engine
Copy-Item (Join-Path $made '*.dll') $engine
Copy-Item $SpeechDetector (Join-Path $engine 'silero.bin')
Copy-Item (Join-Path $Source 'LICENSE') (Join-Path $engine 'LICENSE.txt')
$runtime = Get-ChildItem (Join-Path $tools 'VC\Redist\MSVC') -Directory -Filter '14.*' | Sort-Object Name | Select-Object -Last 1
Get-ChildItem (Join-Path $runtime.FullName 'x64') -Recurse -Include 'msvcp140.dll', 'vcruntime140.dll', 'vcruntime140_1.dll' | Copy-Item -Destination $engine
Get-ChildItem $engine | Select-Object Name, Length
