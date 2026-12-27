param(
  [Parameter(Mandatory)][string]$Summary,
  [string]$Destination = (Join-Path $env:LOCALAPPDATA 'PromptPort\promptport-update.json')
)

$ErrorActionPreference = 'Stop'
$path = Join-Path $env:LOCALAPPDATA 'PromptPort\release-key.dpapi'
[byte[]]$key = [Security.Cryptography.ProtectedData]::Unprotect(
  [IO.File]::ReadAllBytes($path), $null, [Security.Cryptography.DataProtectionScope]::CurrentUser
)
try {
  [Convert]::ToBase64String($key) | node (Join-Path $PSScriptRoot 'release.mjs') $Destination $Summary
  if ($LASTEXITCODE -ne 0) { throw 'Signing failed.' }
} finally {
  [Array]::Clear($key, 0, $key.Length)
}
