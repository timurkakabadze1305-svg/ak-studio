<#
Локальная сборка release-APK.
  powershell -ExecutionPolicy Bypass -File scripts\build-android.ps1
Подпись: по умолчанию отладочный ключ. Свой ключ — только через переменные окружения
ZAPISI_KEYSTORE_FILE, ZAPISI_KEYSTORE_PASSWORD, ZAPISI_KEY_ALIAS, ZAPISI_KEY_PASSWORD.
Каждый запуск (удачный и нет) попадает в builds\manifest.json; старые сборки не трогаются.
#>
[CmdletBinding()]
param(
    [string]$Abis = 'armeabi-v7a,arm64-v8a',   # настоящие телефоны; x86 нужен только эмуляторам и удваивает нагрузку
    [ValidateRange(1, 12)][int]$MaxWorkers = 4
)

. (Join-Path $PSScriptRoot 'common.ps1')

$stamp = Get-Date -Format 'yyyyMMdd-HHmm'
$lock = $null
$record = $null

function Stop-Build([string]$Step, [string]$Message) {
    $record.step = $Step
    $record.error = Hide-Secrets $Message
    throw "BUILD-STOP"
}

try {
    $lock = Open-BuildLock
    Start-BuildLog 'android' $stamp
    $record = New-BuildRecord 'android' $stamp 'nogit' ''
    try { (Get-Process -Id $PID).PriorityClass = 'BelowNormal' } catch { Write-Log 'Приоритет процесса понизить не удалось.' }

    $record.step = 'config'
    $cfg = Get-ProjectConfig
    $record.version = $cfg.version
    $record.commit = Get-CommitId
    if ($Abis -notmatch '^(armeabi-v7a|arm64-v8a|x86|x86_64)(,(armeabi-v7a|arm64-v8a|x86|x86_64))*$') {
        Stop-Build 'config' "Недопустимый список архитектур: $Abis"
    }

    # 1. окружение
    $record.step = 'environment'
    Update-SessionEnvironment
    $missing = @()
    $node = if (Get-Command node -ErrorAction SilentlyContinue) { [string](& node --version) } else { '' }
    if ($node -notmatch '^v24\.') { $missing += "Node.js 24 (сейчас: '$node')" }
    if (-not (Test-Jdk17 $env:JAVA_HOME)) { $missing += "JDK 17 (JAVA_HOME = '$env:JAVA_HOME')" }
    $sdk = $env:ANDROID_HOME
    if (-not $sdk -or -not (Test-Path $sdk)) { $missing += "Android SDK (ANDROID_HOME = '$sdk')" }
    else {
        if (-not (Test-Path (Join-Path $sdk 'platform-tools\adb.exe'))) { $missing += 'Android platform-tools' }
        if (-not (Get-BuildTool $sdk 'apksigner.bat')) { $missing += 'apksigner (Android build-tools)' }
        if (-not (Get-BuildTool $sdk 'aapt.exe')) { $missing += 'aapt (Android build-tools)' }
        if (-not (Test-Path (Join-Path $sdk 'licenses\android-sdk-license'))) { $missing += 'лицензии Android SDK' }
    }
    if ($missing.Count) { Stop-Build 'environment' ('Не готово: ' + ($missing -join '; ') + '. Запустите scripts\setup-windows.ps1.') }
    Write-Log "Окружение: node $node; JAVA_HOME=$env:JAVA_HOME; ANDROID_HOME=$sdk; коммит $($record.commit)"

    # ключ подписи — только из окружения
    $ownKey = [bool]$env:ZAPISI_KEYSTORE_FILE
    if ($ownKey) {
        $script:Secrets = @($env:ZAPISI_KEYSTORE_PASSWORD, $env:ZAPISI_KEY_PASSWORD)
        $absent = @('ZAPISI_KEYSTORE_PASSWORD', 'ZAPISI_KEY_ALIAS', 'ZAPISI_KEY_PASSWORD' | Where-Object { -not [Environment]::GetEnvironmentVariable($_) })
        if (-not (Test-Path -LiteralPath $env:ZAPISI_KEYSTORE_FILE)) { Stop-Build 'environment' 'Файл ключа из ZAPISI_KEYSTORE_FILE не найден.' }
        if ($absent.Count) { Stop-Build 'environment' ('Не заданы переменные: ' + ($absent -join ', ')) }
    }

    # 2. зависимости
    $record.step = 'npm ci'
    $r = Invoke-Logged 'npm ci --no-audit --no-fund'
    if ($r.Code -ne 0) { Stop-Build 'npm ci' "npm ci завершился с кодом $($r.Code): $(($r.Lines | Select-Object -Last 8) -join ' | ')" }

    # 3. типы и тесты
    $record.step = 'npm run check'
    $r = Invoke-Logged 'npm run check'
    $summary = Get-TestSummary $r.Lines
    $testsStarted = [bool]($r.Lines | Where-Object { $_ -match '^>\s*jest\b' })
    if ($r.Code -ne 0) {
        if ($testsStarted) {
            $record.checks.typecheck = 'ok'
            $record.checks.tests = if ($summary) { $summary } else { "failed: код $($r.Code), итоговых строк jest нет" }
        }
        else { $record.checks.typecheck = "failed: код $($r.Code)" }
        Stop-Build 'npm run check' "Проверка не пройдена (код $($r.Code)): $(($r.Lines | Where-Object { $_ -match 'error TS|✕|●|Tests:' } | Select-Object -First 8) -join ' | ')"
    }
    $record.checks.typecheck = 'ok'
    $record.checks.tests = if ($summary) { $summary } else { 'not_run' }

    # 4. нативный проект
    $record.step = 'expo prebuild'
    $r = Invoke-Logged 'npx --no-install expo prebuild --platform android --no-install'
    if ($r.Code -ne 0) { Stop-Build 'expo prebuild' "prebuild завершился с кодом $($r.Code): $(($r.Lines | Select-Object -Last 8) -join ' | ')" }
    $androidDir = Join-Path $script:ProjectRoot 'android'
    if (-not (Test-Path (Join-Path $androidDir 'gradlew.bat'))) { Stop-Build 'expo prebuild' 'Не появился android\gradlew.bat.' }

    # правила R8: без них сжатие удаляет конструкторы классов, создаваемых по имени, и релиз падает при запуске
    $record.step = 'r8 rules'
    $rulesFile = Join-Path $PSScriptRoot 'r8-keep.pro'
    $proguard = Join-Path $androidDir 'app\proguard-rules.pro'
    if (-not (Test-Path -LiteralPath $rulesFile)) { Stop-Build 'r8 rules' 'Нет scripts\r8-keep.pro.' }
    if (-not (Test-Path -LiteralPath $proguard)) { Stop-Build 'r8 rules' 'Нет android\app\proguard-rules.pro.' }
    if (-not ([IO.File]::ReadAllText($proguard).Contains('atlas-r8-keep'))) {
        [IO.File]::AppendAllText($proguard, "`r`n" + [IO.File]::ReadAllText($rulesFile, [Text.Encoding]::UTF8), (New-Object System.Text.UTF8Encoding($false)))
        Write-Log 'Добавил правила R8 из scripts\r8-keep.pro в android\app\proguard-rules.pro'
    }
    else { Write-Log 'Правила R8 уже есть в android\app\proguard-rules.pro' }

    # 5. Gradle
    $record.step = 'gradle assembleRelease'
    $outDir = Join-Path $androidDir 'app\build\outputs\apk\release'
    $started = Get-Date
    $gradle = ".\gradlew.bat assembleRelease --no-daemon --console=plain --max-workers=$MaxWorkers `"-PreactNativeArchitectures=$Abis`" `"-Dorg.gradle.jvmargs=-Xmx4096m -XX:MaxMetaspaceSize=1024m`""
    # без длинных путей Windows нативная сборка падает: промежуточные файлы CMake — в короткую папку вне проекта
    $longPaths = (Get-ItemProperty 'HKLM:\SYSTEM\CurrentControlSet\Control\FileSystem' -ErrorAction SilentlyContinue).LongPathsEnabled
    $initScript = Join-Path $PSScriptRoot 'short-paths.gradle'
    if ($longPaths -ne 1 -and (Test-Path -LiteralPath $initScript)) {
        $sha = [Security.Cryptography.SHA1]::Create()
        $digest = $sha.ComputeHash([Text.Encoding]::UTF8.GetBytes($script:ProjectRoot.ToLower()))
        $env:ATLAS_CXX_DIR = Join-Path $env:LOCALAPPDATA ('acx\' + (-join ($digest[0..3] | ForEach-Object { $_.ToString('x2') })))
        $gradle += " --init-script `"$initScript`""
        Write-Log "Длинные пути Windows выключены: промежуточные файлы CMake — в $env:ATLAS_CXX_DIR"
    }
    $r = Invoke-Logged $gradle $androidDir
    if ($r.Code -ne 0) {
        $why = @($r.Lines | Where-Object { $_ -match 'What went wrong|error:|FAILED|Exception|longer than|^e: ' } | Select-Object -First 10)
        Stop-Build 'gradle assembleRelease' "Gradle завершился с кодом $($r.Code): $($why -join ' | ')"
    }

    # 6. копирование под уникальным именем
    $record.step = 'copy apk'
    $built = @(Get-ChildItem $outDir -Filter '*.apk' -ErrorAction SilentlyContinue |
            Where-Object { $_.LastWriteTime -ge $started.AddMinutes(-1) -or $_.Name -eq 'app-release.apk' } |
            Sort-Object LastWriteTime -Descending)
    if (-not $built.Count) { Stop-Build 'copy apk' "В $outDir нет APK." }
    $target = Get-FreePath (Join-Path $script:BuildsDir 'android') "$($cfg.prefix)-$($cfg.version)-$stamp-$($record.commit)" '.apk'
    Copy-Item -LiteralPath $built[0].FullName -Destination $target
    $record.file = Get-RelativePath $target

    # 7. проверки APK
    $record.step = 'verify apk'
    $size = (Get-Item -LiteralPath $target).Length
    $record.size_bytes = $size
    if ($size -le 1MB) { $record.checks.package = "failed: размер $size байт"; Stop-Build 'verify apk' "APK меньше 1 МБ ($size байт)." }

    $signer = Get-BuildTool $sdk 'apksigner.bat'
    $r = Invoke-Logged "`"$signer`" verify --print-certs `"$target`""
    if ($r.Code -ne 0) { $record.checks.signature = "failed: apksigner код $($r.Code)"; Stop-Build 'verify apk' 'apksigner verify не пройден.' }
    $dn = [string](@($r.Lines | Where-Object { $_ -match 'certificate DN:' })[0] -replace '^.*certificate DN:\s*', '')
    $kind = if ($dn -match 'CN=Android Debug') { 'отладочный ключ (для Google Play не годится)' } else { 'ключ владельца' }
    $record.checks.signature = "ok: $kind; $dn"
    if ($ownKey -and $dn -match 'CN=Android Debug') {
        $record.checks.signature = "failed: задан свой ключ, а APK подписан отладочным"
        Stop-Build 'verify apk' 'Задан свой ключ, но APK подписан отладочным. Проверьте плагин подписи.'
    }

    $aapt = Get-BuildTool $sdk 'aapt.exe'
    $r = Invoke-Logged "`"$aapt`" dump badging `"$target`""
    $line = [string](@($r.Lines | Where-Object { $_ -like 'package:*' })[0])
    $found = if ($line -match "name='([^']+)'") { $Matches[1] } else { '' }
    if ($r.Code -ne 0 -or $found -ne $cfg.package) {
        $record.checks.package = "failed: пакет '$found', ожидался '$($cfg.package)'"
        Stop-Build 'verify apk' "aapt: пакет '$found', ожидался '$($cfg.package)' (код $($r.Code))."
    }
    $versionName = if ($line -match "versionName='([^']+)'") { $Matches[1] } else { '?' }
    $record.checks.package = "ok: $found, versionName $versionName, архитектуры $Abis"

    $record.step = 'verify r8'
    $r = Invoke-Logged "node `"$(Join-Path $PSScriptRoot 'check-r8.js')`" `"$androidDir`""
    $verdict = [string](@($r.Lines | Where-Object { $_ -like 'R8: *' })[-1] -replace '^R8: ', '')
    $record.checks.r8 = if ($verdict) { $verdict } else { "failed: проверка R8 не дала ответа (код $($r.Code))" }
    if ($r.Code -ne 0 -or -not $verdict) { Stop-Build 'verify r8' $record.checks.r8 }

    $record.step = 'sha256'
    $record.sha256 = Get-Sha256 $target
    if ($record.checks.tests -eq 'not_run') { $record.status = 'partial'; $record.note = 'Итоговых строк тестов в выводе нет.' }
    else { $record.status = 'ok'; $record.note = 'На телефоне не проверено.' }
    $record.step = 'done'
}
catch {
    if (-not $record) { Write-Host "ОШИБКА: $($_.Exception.Message)"; if ($lock) { $lock.Close() }; exit 2 }
    if ($_.Exception.Message -ne 'BUILD-STOP') { $record.error = Hide-Secrets $_.Exception.Message }
    $record.status = 'failed'
    if ($record.file -and -not $record.sha256) {
        $p = Join-Path $script:ProjectRoot $record.file
        if (Test-Path -LiteralPath $p) { $record.sha256 = Get-Sha256 $p }
    }
    Write-Log "СБОЙ на шаге «$($record.step)»: $($record.error)"
}

try { Add-ManifestRecord $record }
catch { Write-Log "Не удалось записать manifest.json: $($_.Exception.Message)"; if ($lock) { $lock.Close() }; exit 2 }
finally { }

Write-Log "ИТОГ: статус $($record.status); файл $($record.file); sha256 $($record.sha256); журнал $($record.log)"
if ($lock) { $lock.Close() }
if ($record.status -eq 'failed') { exit 1 }
exit 0
