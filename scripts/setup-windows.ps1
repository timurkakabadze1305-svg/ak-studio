<#
Установка окружения сборки на Windows. Скрипт идемпотентный: установленное не переустанавливается.
  powershell -ExecutionPolicy Bypass -File scripts\setup-windows.ps1              # проверить и доустановить
  powershell -ExecutionPolicy Bypass -File scripts\setup-windows.ps1 -CheckOnly   # только проверить
Если winget недоступен или не хватает прав администратора — останавливается и называет компонент.
#>
[CmdletBinding()]
param([switch]$CheckOnly)

. (Join-Path $PSScriptRoot 'common.ps1')

$SdkRoot = Join-Path $env:LOCALAPPDATA 'Android\Sdk'
$SdkManager = Join-Path $SdkRoot 'cmdline-tools\latest\bin\sdkmanager.bat'
$results = [ordered]@{}

Start-BuildLog 'setup' (Get-Date -Format 'yyyyMMdd-HHmm')
Update-SessionEnvironment

function Test-Admin {
    $identity = [Security.Principal.WindowsIdentity]::GetCurrent()
    return (New-Object Security.Principal.WindowsPrincipal($identity)).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
}

function Stop-Setup([string]$Component, [string]$Reason) {
    $results[$Component] = "НЕ УСТАНОВЛЕНО: $Reason"
    Write-Log ''
    Write-Log "ОСТАНОВКА: не установлен компонент «$Component». $Reason"
    Write-Log 'Сборку продолжать нельзя.'
    Show-Summary
    exit 1
}

function Show-Summary {
    Write-Log ''
    Write-Log '--- Состояние компонентов ---'
    foreach ($k in $results.Keys) { Write-Log ("{0}: {1}" -f $k, $results[$k]) }
}

function Install-WingetPackage([string]$Component, [string]$Id) {
    if ($CheckOnly) { Stop-Setup $Component "не найден (режим -CheckOnly, ничего не устанавливаю). Пакет winget: $Id" }
    if (-not (Get-Command winget -ErrorAction SilentlyContinue)) {
        Stop-Setup $Component "winget недоступен. Установите «App Installer» из Microsoft Store, затем повторите. Пакет: $Id"
    }
    if (-not (Test-Admin)) { Stop-Setup $Component "нужны права администратора. Откройте PowerShell «от имени администратора» и повторите." }
    Write-Log "Устанавливаю $Component ($Id) через winget…"
    $r = Invoke-Logged "winget install --id $Id --exact --source winget --silent --accept-package-agreements --accept-source-agreements --disable-interactivity"
    Update-SessionEnvironment
    return $r.Code
}

# ---------------- Node.js 24 LTS
function Get-NodeVersion {
    $node = Get-Command node -ErrorAction SilentlyContinue
    if (-not $node) { return '' }
    return [string](& $node.Source --version)
}
$nodeVersion = Get-NodeVersion
if ($nodeVersion -notmatch '^v24\.') {
    if ($nodeVersion) { Write-Log "Найден Node $nodeVersion, нужна ветка v24." }
    $code = Install-WingetPackage 'Node.js 24 LTS' 'OpenJS.NodeJS.LTS'
    $nodeVersion = Get-NodeVersion
    if ($nodeVersion -notmatch '^v24\.') {
        Stop-Setup 'Node.js 24 LTS' "после установки node --version = '$nodeVersion' (код winget $code). Другая версия Node могла остаться в PATH."
    }
}
$results['Node.js 24 LTS'] = "ok ($nodeVersion)"

# ---------------- Git
if (-not (Get-Command git -ErrorAction SilentlyContinue)) {
    $code = Install-WingetPackage 'Git' 'Git.Git'
    if (-not (Get-Command git -ErrorAction SilentlyContinue)) { Stop-Setup 'Git' "не появился в PATH (код winget $code)." }
}
$results['Git'] = "ok ($((& git --version) -join ' '))"

# ---------------- Temurin JDK 17
function Find-Jdk17 {
    if (Test-Jdk17 $env:JAVA_HOME) { return $env:JAVA_HOME }
    $roots = @("$env:ProgramFiles\Eclipse Adoptium", "$env:ProgramFiles\Java", "$env:LOCALAPPDATA\Programs\Eclipse Adoptium")
    foreach ($root in $roots) {
        if (-not (Test-Path $root)) { continue }
        foreach ($d in (Get-ChildItem $root -Directory | Where-Object { $_.Name -match '^jdk-?17' } | Sort-Object Name -Descending)) {
            if (Test-Jdk17 $d.FullName) { return $d.FullName }
        }
    }
    return $null
}
$jdk = Find-Jdk17
if (-not $jdk) {
    $code = Install-WingetPackage 'Temurin JDK 17' 'EclipseAdoptium.Temurin.17.JDK'
    $jdk = Find-Jdk17
    if (-not $jdk) { Stop-Setup 'Temurin JDK 17' "JDK 17 не найден после установки (код winget $code)." }
}
$results['Temurin JDK 17'] = "ok ($jdk)"
if ([Environment]::GetEnvironmentVariable('JAVA_HOME', 'User') -ne $jdk) {
    if ($CheckOnly) { $results['JAVA_HOME'] = "не задан для пользователя (нужно: $jdk)" }
    else { [Environment]::SetEnvironmentVariable('JAVA_HOME', $jdk, 'User'); $results['JAVA_HOME'] = "задан: $jdk" }
}
else { $results['JAVA_HOME'] = "ok ($jdk)" }
$env:JAVA_HOME = $jdk

# ---------------- Android Studio
function Find-AndroidStudio {
    foreach ($p in "$env:ProgramFiles\Android\Android Studio", "$env:LOCALAPPDATA\Programs\Android Studio") {
        if (Test-Path (Join-Path $p 'bin\studio64.exe')) { return $p }
    }
    return $null
}
$studio = Find-AndroidStudio
if (-not $studio) {
    $code = Install-WingetPackage 'Android Studio' 'Google.AndroidStudio'
    $studio = Find-AndroidStudio
    if (-not $studio) { Stop-Setup 'Android Studio' "studio64.exe не найден после установки (код winget $code)." }
}
$results['Android Studio'] = "ok ($studio)"

# ---------------- Android SDK: cmdline-tools (sdkmanager)
function Install-CommandLineTools {
    # официальный список пакетов Google: адрес архива и его контрольная сумма берутся из одного источника
    [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
    $base = 'https://dl.google.com/android/repository/'
    $ProgressPreference = 'SilentlyContinue'
    $work = Join-Path ([IO.Path]::GetTempPath()) ("android-cmdline-" + [Guid]::NewGuid().ToString('N'))
    New-Item -ItemType Directory -Path $work | Out-Null
    $index = Join-Path $work 'repository.xml'
    Invoke-WebRequest -UseBasicParsing -Uri ($base + 'repository2-3.xml') -OutFile $index
    [xml]$xml = Get-Content $index -Raw
    $pkg = $xml.SelectNodes("//*[local-name()='remotePackage']") | Where-Object { $_.path -eq 'cmdline-tools;latest' } | Select-Object -First 1
    if (-not $pkg) { throw 'В списке пакетов Google нет cmdline-tools;latest.' }
    $archive = $pkg.SelectNodes(".//*[local-name()='archive']") |
        Where-Object { $_.SelectSingleNode("*[local-name()='host-os']").InnerText -eq 'windows' } | Select-Object -First 1
    $file = $archive.SelectSingleNode(".//*[local-name()='url']").InnerText
    $expected = $archive.SelectSingleNode(".//*[local-name()='checksum']").InnerText.Trim().ToLower()
    if ($file -notmatch '^commandlinetools-win-[\w.-]+\.zip$') { throw "Неожиданное имя архива: $file" }
    $zip = Join-Path $work $file
    Write-Log "Скачиваю $base$file"
    Invoke-WebRequest -UseBasicParsing -Uri ($base + $file) -OutFile $zip
    $algorithm = if ($expected.Length -eq 64) { 'SHA256' } else { 'SHA1' }
    $actual = (Get-FileHash -LiteralPath $zip -Algorithm $algorithm).Hash.ToLower()
    if ($actual -ne $expected) { throw "Контрольная сумма $algorithm не совпала: ожидалась $expected, получена $actual." }
    Write-Log "Контрольная сумма $algorithm совпала: $actual"
    $unpacked = Join-Path $work 'unpacked'
    Expand-Archive -LiteralPath $zip -DestinationPath $unpacked
    $target = Join-Path $SdkRoot 'cmdline-tools\latest'
    if (Test-Path $target) { throw "Папка $target уже существует, но sdkmanager в ней не найден — разберитесь вручную." }
    New-Item -ItemType Directory -Force -Path (Split-Path $target) | Out-Null
    Copy-Item -LiteralPath (Join-Path $unpacked 'cmdline-tools') -Destination $target -Recurse
    Write-Log "Временные файлы загрузки оставлены в $work"
}

if (-not (Test-Path $SdkManager)) {
    if ($CheckOnly) { Stop-Setup 'Android SDK cmdline-tools (sdkmanager)' "не найден: $SdkManager" }
    try { Install-CommandLineTools }
    catch { Stop-Setup 'Android SDK cmdline-tools (sdkmanager)' $_.Exception.Message }
    if (-not (Test-Path $SdkManager)) { Stop-Setup 'Android SDK cmdline-tools (sdkmanager)' 'после распаковки sdkmanager не найден.' }
}
$results['sdkmanager'] = "ok ($SdkManager)"

if (-not $CheckOnly) {
    if ([Environment]::GetEnvironmentVariable('ANDROID_HOME', 'User') -ne $SdkRoot) {
        [Environment]::SetEnvironmentVariable('ANDROID_HOME', $SdkRoot, 'User')
    }
}
$userHome = [Environment]::GetEnvironmentVariable('ANDROID_HOME', 'User')
$results['ANDROID_HOME'] = if ($userHome -eq $SdkRoot) { "ok ($SdkRoot)" } else { "не задан для пользователя (нужно: $SdkRoot)" }
$env:ANDROID_HOME = $SdkRoot

# ---------------- лицензии и platform-tools
if (-not $CheckOnly) {
    Write-Log 'Принимаю лицензии Android SDK (sdkmanager --licenses)…'
    $answers = Join-Path ([IO.Path]::GetTempPath()) ("sdk-yes-" + [Guid]::NewGuid().ToString('N') + '.txt')
    Write-Utf8File $answers (("y`r`n") * 200)
    $r = Invoke-Logged "`"$SdkManager`" --sdk_root=`"$SdkRoot`" --licenses < `"$answers`""
    if ($r.Code -ne 0) { Stop-Setup 'Лицензии Android SDK' "sdkmanager --licenses вернул код $($r.Code)." }
    $results['Лицензии Android SDK'] = 'приняты'
}
else {
    $results['Лицензии Android SDK'] = if (Test-Path (Join-Path $SdkRoot 'licenses\android-sdk-license')) { 'файл лицензии есть' } else { 'не приняты' }
}

$adb = Join-Path $SdkRoot 'platform-tools\adb.exe'
if (-not (Test-Path $adb)) {
    if ($CheckOnly) { Stop-Setup 'Android platform-tools' 'adb.exe не найден.' }
    $r = Invoke-Logged "`"$SdkManager`" --sdk_root=`"$SdkRoot`" platform-tools"
    if (-not (Test-Path $adb)) { Stop-Setup 'Android platform-tools' "sdkmanager вернул код $($r.Code)." }
}
$results['Android platform-tools'] = 'ok'

if (-not (Get-BuildTool $SdkRoot 'apksigner.bat')) {
    if ($CheckOnly) { Stop-Setup 'Android build-tools' 'apksigner.bat не найден.' }
    $r = Invoke-Logged "`"$SdkManager`" --sdk_root=`"$SdkRoot`" `"build-tools;36.0.0`""
    if (-not (Get-BuildTool $SdkRoot 'apksigner.bat')) { Stop-Setup 'Android build-tools' "sdkmanager вернул код $($r.Code)." }
}
$results['Android build-tools'] = "ok ($(Split-Path (Get-BuildTool $SdkRoot 'apksigner.bat')))"

# ---------------- GitHub CLI (нужен только для облачной сборки iOS)
if (-not (Get-Command gh -ErrorAction SilentlyContinue)) {
    $code = Install-WingetPackage 'GitHub CLI' 'GitHub.cli'
    if (-not (Get-Command gh -ErrorAction SilentlyContinue)) { Stop-Setup 'GitHub CLI' "gh не появился в PATH (код winget $code)." }
}
$results['GitHub CLI'] = "ok ($(@(& gh --version)[0]))"

Show-Summary
Write-Log 'Окружение готово. Авторизацию GitHub (gh auth login) выполняет владелец.'
exit 0
