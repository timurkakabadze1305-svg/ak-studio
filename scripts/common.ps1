# Общие функции сборки (подключается точкой из build-android.ps1, build-ios-cloud.ps1, setup-windows.ps1).
# Скрипты ничего не удаляют из builds\ и не завершают чужие процессы.

$ErrorActionPreference = 'Stop'
try { [Console]::OutputEncoding = New-Object System.Text.UTF8Encoding($false) } catch {}
$OutputEncoding = New-Object System.Text.UTF8Encoding($false)

$script:ProjectRoot = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
$script:BuildsDir = Join-Path $script:ProjectRoot 'builds'
$script:ManifestPath = Join-Path $script:BuildsDir 'manifest.json'
$script:LogPath = $null
$script:Secrets = @()

function Write-Utf8File([string]$Path, [string]$Text) {
    [IO.File]::WriteAllText($Path, $Text, (New-Object System.Text.UTF8Encoding($false)))
}

function Get-ProjectConfig {
    $pkg = Get-Content (Join-Path $script:ProjectRoot 'package.json') -Raw -Encoding UTF8 | ConvertFrom-Json
    $cfg = @{
        name    = [string]$pkg.name
        version = [string]$pkg.version
        prefix  = ([string]$pkg.name -split '-')[0]
        package = ''
        repo    = [string]$pkg.name
    }
    $appPath = Join-Path $script:ProjectRoot 'app.json'
    if (Test-Path $appPath) {
        $app = Get-Content $appPath -Raw -Encoding UTF8 | ConvertFrom-Json
        if ($app.expo.android.package) { $cfg.package = [string]$app.expo.android.package }
    }
    # scripts\build-config.json фиксирует имя артефакта, ожидаемый пакет и имя репозитория
    $pinPath = Join-Path $PSScriptRoot 'build-config.json'
    if (Test-Path $pinPath) {
        $pin = Get-Content $pinPath -Raw -Encoding UTF8 | ConvertFrom-Json
        foreach ($k in 'prefix', 'package', 'repo') { if ($pin.$k) { $cfg[$k] = [string]$pin.$k } }
    }
    if (-not $cfg.version) { throw 'В package.json нет поля version.' }
    if ($cfg.prefix -notmatch '^[A-Za-z0-9_.-]+$') { throw "Недопустимый префикс артефакта: $($cfg.prefix)" }
    if ($cfg.version -notmatch '^[A-Za-z0-9_.+-]+$') { throw "Недопустимая версия в package.json: $($cfg.version)" }
    return $cfg
}

# Хэш текущего коммита именно этого проекта (не родительской папки); без git — nogit
function Get-CommitId {
    if (-not (Test-Path (Join-Path $script:ProjectRoot '.git'))) { return 'nogit' }
    if (-not (Get-Command git -ErrorAction SilentlyContinue)) { return 'nogit' }
    $prev = $ErrorActionPreference; $ErrorActionPreference = 'Continue'
    try { $hash = & git -C $script:ProjectRoot rev-parse HEAD 2>$null; $code = $LASTEXITCODE }
    finally { $ErrorActionPreference = $prev }
    if ($code -ne 0 -or -not $hash) { return 'nogit' }
    return ([string]$hash).Trim().Substring(0, 7)
}

# Путь, который ещё не занят: старые сборки и логи никогда не перезаписываются
function Get-FreePath([string]$Dir, [string]$Base, [string]$Extension) {
    if (-not (Test-Path $Dir)) { New-Item -ItemType Directory -Force -Path $Dir | Out-Null }
    $candidate = Join-Path $Dir "$Base$Extension"
    $i = 2
    while (Test-Path -LiteralPath $candidate) { $candidate = Join-Path $Dir "$Base-$i$Extension"; $i++ }
    return $candidate
}

function Start-BuildLog([string]$Platform, [string]$Stamp) {
    $script:LogPath = Get-FreePath (Join-Path $script:BuildsDir 'logs') "$Stamp-$Platform" '.log'
    Write-Utf8File $script:LogPath ''
    Write-Log "Журнал сборки: $Platform, начало $(Get-Date -Format 'yyyy-MM-dd HH:mm:ss'), проект $script:ProjectRoot"
}

function Hide-Secrets([string]$Text) {
    foreach ($s in $script:Secrets) { if ($s -and $s.Length -ge 3) { $Text = $Text.Replace($s, '***') } }
    return $Text
}

function Write-Log([string]$Text) {
    $line = Hide-Secrets $Text
    Write-Host $line
    if ($script:LogPath) {
        [IO.File]::AppendAllText($script:LogPath, $line + "`r`n", (New-Object System.Text.UTF8Encoding($false)))
    }
}

# cmd получает строку как есть: передача аргументов самим PowerShell 5.1 портит вложенные кавычки.
# Процесс не ограничивается по времени и принудительно не завершается.
function Start-CmdProcess([string]$CommandLine, [string]$WorkDir) {
    $info = New-Object System.Diagnostics.ProcessStartInfo
    $info.FileName = "$env:SystemRoot\System32\cmd.exe"
    $info.Arguments = "/d /s /c `"$CommandLine 2>&1`""
    $info.WorkingDirectory = $WorkDir
    $info.UseShellExecute = $false
    $info.RedirectStandardInput = $true
    $info.RedirectStandardOutput = $true
    $info.StandardOutputEncoding = New-Object System.Text.UTF8Encoding($false)
    $process = [System.Diagnostics.Process]::Start($info)
    $process.StandardInput.Close()
    return $process
}

# Внешняя команда: весь вывод (включая stderr) — в журнал; возвращает код возврата и строки вывода
function Invoke-Logged([string]$CommandLine, [string]$WorkDir = $script:ProjectRoot) {
    Write-Log "> $CommandLine"
    $lines = New-Object System.Collections.Generic.List[string]
    $process = Start-CmdProcess $CommandLine $WorkDir
    while ($null -ne ($raw = $process.StandardOutput.ReadLine())) {
        $text = [regex]::Replace($raw, "\x1b\[[0-9;?]*[A-Za-z]", '')
        $lines.Add($text); Write-Log $text
    }
    $process.WaitForExit()
    $code = $process.ExitCode
    Write-Log "(код возврата $code)"
    return @{ Code = $code; Lines = $lines.ToArray() }
}

function Get-Sha256([string]$Path) {
    return (Get-FileHash -LiteralPath $Path -Algorithm SHA256).Hash.ToLower()
}

function Read-Manifest {
    if (-not (Test-Path $script:ManifestPath)) { return @() }
    $raw = Get-Content $script:ManifestPath -Raw -Encoding UTF8
    if (-not $raw -or -not $raw.Trim()) { return @() }
    # повреждённый журнал не перезаписывается: ConvertFrom-Json бросит исключение
    $data = $raw | ConvertFrom-Json
    if ($null -eq $data.builds) { throw "Неизвестный формат $script:ManifestPath — не перезаписываю." }
    return @($data.builds)
}

function Add-ManifestRecord($Record) {
    if (-not (Test-Path $script:BuildsDir)) { New-Item -ItemType Directory -Force -Path $script:BuildsDir | Out-Null }
    $all = @(Read-Manifest) + @($Record)
    $json = ConvertTo-Json -InputObject @{ schema = 1; builds = $all } -Depth 8
    $tmp = "$script:ManifestPath.tmp"
    Write-Utf8File $tmp $json
    if (Test-Path $script:ManifestPath) { [IO.File]::Replace($tmp, $script:ManifestPath, "$script:ManifestPath.prev") }
    else { [IO.File]::Move($tmp, $script:ManifestPath) }
}

function Get-RelativePath([string]$Path) {
    if (-not $Path) { return $null }
    if ($Path.StartsWith($script:ProjectRoot, [StringComparison]::OrdinalIgnoreCase)) {
        return $Path.Substring($script:ProjectRoot.Length).TrimStart('\')
    }
    return $Path
}

function New-BuildRecord([string]$Platform, [string]$Stamp, [string]$Commit, [string]$Version) {
    return [ordered]@{
        date       = $Stamp
        platform   = $Platform
        version    = $Version
        file       = $null
        sha256     = $null
        size_bytes = 0
        commit     = $Commit
        status     = 'failed'
        checks     = [ordered]@{ typecheck = 'not_run'; tests = 'not_run'; signature = 'not_run'; package = 'not_run' }
        log        = (Get-RelativePath $script:LogPath)
        step       = 'start'
        error      = $null
        note       = $null
    }
}

# Одна сборка на проект: замок держится открытым файлом и освобождается вместе с процессом
function Open-BuildLock {
    if (-not (Test-Path $script:BuildsDir)) { New-Item -ItemType Directory -Force -Path $script:BuildsDir | Out-Null }
    try { return [IO.File]::Open((Join-Path $script:BuildsDir '.lock'), 'OpenOrCreate', 'ReadWrite', 'None') }
    catch { throw 'Уже идёт другая сборка этого проекта (занят builds\.lock).' }
}

# Переменные окружения, заданные установкой в этом же сеансе, подхватываются без перезапуска консоли
function Update-SessionEnvironment {
    foreach ($name in 'ANDROID_HOME', 'JAVA_HOME') {
        $value = [Environment]::GetEnvironmentVariable($name, 'User')
        if (-not $value) { $value = [Environment]::GetEnvironmentVariable($name, 'Machine') }
        if ($value) { Set-Item -Path "Env:$name" -Value $value }
    }
    $machine = [Environment]::GetEnvironmentVariable('Path', 'Machine')
    $user = [Environment]::GetEnvironmentVariable('Path', 'User')
    $merged = @(($env:Path, $machine, $user) -join ';' -split ';' | Where-Object { $_ } | Select-Object -Unique)
    $env:Path = $merged -join ';'
}

function Get-JavaVersionText([string]$JavaHome) {
    $exe = Join-Path $JavaHome 'bin\java.exe'
    if (-not (Test-Path -LiteralPath $exe)) { return '' }
    $process = Start-CmdProcess "`"$exe`" -version" $script:ProjectRoot
    $text = $process.StandardOutput.ReadToEnd()
    $process.WaitForExit()
    return ($text -replace '\r?\n', ' ')
}

function Test-Jdk17([string]$JavaHome) {
    if (-not $JavaHome) { return $false }
    return (Get-JavaVersionText $JavaHome) -match 'version "17[\.\"]'
}

function Get-BuildTool([string]$SdkRoot, [string]$FileName) {
    $root = Join-Path $SdkRoot 'build-tools'
    if (-not (Test-Path $root)) { return $null }
    $dirs = Get-ChildItem $root -Directory | Where-Object { $_.Name -match '^\d+\.\d+\.\d+$' } |
        Sort-Object { [version]$_.Name } -Descending
    foreach ($d in $dirs) {
        $p = Join-Path $d.FullName $FileName
        if (Test-Path -LiteralPath $p) { return $p }
    }
    return $null
}

# Итоговые строки jest из настоящего вывода npm test
function Get-TestSummary([string[]]$Lines) {
    $found = @($Lines | Where-Object { $_ -match '^\s*(Test Suites|Tests|Snapshots):\s' } | ForEach-Object { ($_ -replace '\s+', ' ').Trim() })
    return ($found -join '; ')
}
