param([switch]$ServerOnly)
$ErrorActionPreference = 'Stop'
$siteUrl = 'http://127.0.0.1:3000'

function Test-TaskServer {
    try {
        $result = Invoke-RestMethod -Uri "$siteUrl/api/data" -TimeoutSec 2
        return ($null -ne $result.tasks -and $null -ne $result.tags)
    } catch { return $false }
}

try {
    if (-not (Test-TaskServer)) {
        $nodePath = (Get-Command node -ErrorAction Stop).Source
        $serverPath = Join-Path $PSScriptRoot 'server.js'
        $serverProcess = Start-Process -FilePath $nodePath -ArgumentList ('"' + $serverPath + '"') -WorkingDirectory $PSScriptRoot -WindowStyle Hidden -PassThru
        $ready = $false
        for ($attempt = 0; $attempt -lt 30; $attempt++) {
            Start-Sleep -Milliseconds 300
            if (Test-TaskServer) { $ready = $true; break }
            if ($serverProcess.HasExited) { break }
        }
        if (-not $ready) { throw 'Server could not start. Port 3000 may be occupied. Run npm start in the project folder to see details.' }
    }
    if (-not $ServerOnly) { Start-Process 'http://localhost:3000' }
} catch {
    Add-Type -AssemblyName System.Windows.Forms
    [System.Windows.Forms.MessageBox]::Show($_.Exception.Message, 'Task manager', 'OK', 'Error') | Out-Null
}
