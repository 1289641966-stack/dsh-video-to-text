param([switch]$Rebuild)
$ErrorActionPreference = 'Stop'
$script = Join-Path $PSScriptRoot 'setup-runtime.mjs'
if ($Rebuild) { & node $script --rebuild } else { & node $script }
exit $LASTEXITCODE
