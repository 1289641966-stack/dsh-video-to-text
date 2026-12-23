param(
  [string]$Python = "python"
)

$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $PSScriptRoot
$target = Join-Path $root "pydeps"
$requirementsFiles = @(
  (Join-Path $root "requirements-ocr.txt"),
  (Join-Path $root "requirements-url.txt")
)

foreach ($requirements in $requirementsFiles) {
  Write-Host "Installing dependencies from $(Split-Path -Leaf $requirements) into $target ..."
  & $Python -m pip install --target $target --upgrade --disable-pip-version-check -r $requirements
  if ($LASTEXITCODE -ne 0) { throw "pip install failed with exit code $LASTEXITCODE" }
}
Write-Host "Runtime dependencies installed. Python: $Python"
