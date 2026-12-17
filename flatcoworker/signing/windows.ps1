$ErrorActionPreference = 'Stop'
Set-StrictMode -Version Latest
if (!$IsWindows -or $env:RUNNER_ENVIRONMENT -ne 'github-hosted' -or !$env:WINDOWS_PUBLISHER) {
    throw 'Expected a hosted Windows runner and the full publisher certificate subject'
}
$env:ACTIONS_ID_TOKEN_REQUEST_TOKEN = $env:ACTIONS_ID_TOKEN_REQUEST_URL = $null

$signTool = Get-ChildItem "${env:ProgramFiles(x86)}\Windows Kits\10\bin\*\$env:ARCH\signtool.exe" -File |
    Sort-Object FullName -Descending | Select-Object -First 1 -ExpandProperty FullName
if (!$signTool) { throw 'Windows SDK SignTool not found' }

function Assert-Signed([string]$File) {
    & $signTool verify /pa /all /tw /v $File
    if ($LASTEXITCODE -ne 0) { throw "SignTool verification failed: $File" }
    $signature = Get-AuthenticodeSignature -LiteralPath $File
    if ($signature.Status -ne 'Valid' -or $signature.SignatureType -ne 'Authenticode' -or
        !$signature.TimeStamperCertificate -or $signature.SignerCertificate.Subject -cne $env:WINDOWS_PUBLISHER) {
        throw "Expected timestamped Authenticode from the configured publisher: $File"
    }
}

$installer = (Resolve-Path -LiteralPath "dist\$env:INSTALLER").Path
Assert-Signed $installer
$digest = (Get-FileHash -Algorithm SHA256 -LiteralPath $installer).Hash.ToLowerInvariant()
$destination = Join-Path $env:RUNNER_TEMP 'FlatCoworker'
if (Test-Path -LiteralPath $destination) { throw 'Expected a clean installation directory' }
$install = Start-Process -FilePath $installer -ArgumentList '/S', "/D=$destination" -PassThru -Wait
if ($install.ExitCode -ne 0) { throw "NSIS installation failed: $($install.ExitCode)" }

$env:COWORKER_EXE = Join-Path $destination 'FlatCoworker.exe'
Assert-Signed $env:COWORKER_EXE
Assert-Signed (Join-Path $destination 'Uninstall FlatCoworker.exe')
node --test test/desktop.mjs
if ($LASTEXITCODE -ne 0) { throw 'Installed app smoke test failed' }
if ((Get-FileHash -LiteralPath $installer -Algorithm SHA256).Hash -ne $digest) { throw 'Installer changed' }
Set-Content -LiteralPath "$installer.sha256" -Value $digest -NoNewline -Encoding ascii
