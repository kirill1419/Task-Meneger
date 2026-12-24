param(
    [ValidateSet('Stop', 'Restart')]
    [string]$Action = 'Restart'
)

$ErrorActionPreference = 'Stop'

try {
    $serverPath = Join-Path $PSScriptRoot 'server.js'
    $listeners = @(Get-NetTCPConnection -LocalPort 3000 -State Listen -ErrorAction SilentlyContinue)
    $ownerIds = @($listeners | Select-Object -ExpandProperty OwningProcess -Unique)
    foreach ($ownerId in $ownerIds) {
        $serverProcess = Get-CimInstance Win32_Process -Filter "ProcessId = $ownerId"
        # Never stop an unrelated application using the same port.
        if ($serverProcess.Name -ne 'node.exe' -or
            $serverProcess.CommandLine -notmatch [regex]::Escape($serverPath)) {
            throw 'Port 3000 is used by another process or a manually started server. Stop it in its terminal first.'
        }
        Stop-Process -Id $ownerId -ErrorAction Stop
        Wait-Process -Id $ownerId -Timeout 10 -ErrorAction SilentlyContinue
    }
    if ($Action -eq 'Restart') {
        & (Join-Path $PSScriptRoot 'start-site.ps1')
    }
} catch {
    Add-Type -AssemblyName System.Windows.Forms
    [System.Windows.Forms.MessageBox]::Show($_.Exception.Message, 'Task manager', 'OK', 'Error') | Out-Null
}
