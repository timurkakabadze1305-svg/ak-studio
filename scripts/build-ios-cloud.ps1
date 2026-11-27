<#
Облачная сборка неподписанного IPA в GitHub Actions (Mac не нужен).
  powershell -ExecutionPolicy Bypass -File scripts\build-ios-cloud.ps1
Нужна авторизация владельца: gh auth login. Репозиторий создаётся только приватным.
Ограничение: неподписанный IPA нельзя поставить на iPhone напрямую — его подписывают через Sideloadly
на Windows своим Apple ID (действует 7 дней) либо платной учётной записью Apple Developer.
#>
[CmdletBinding()]
param([string]$Message = '')

. (Join-Path $PSScriptRoot 'common.ps1')

$WorkflowName = 'Сборка приложения'
$ArtifactName = 'zapisi-ios-unsigned-ipa'
$Limitation = 'IPA без подписи: на iPhone напрямую не ставится — нужна подпись (Sideloadly + Apple ID на 7 дней или платный Apple Developer). На телефоне не проверено.'
$Forbidden = '(?i)(\.p8|\.p12|\.mobileprovision|\.keystore|\.jks)$|(^|/)\.env($|\.)'

$stamp = Get-Date -Format 'yyyyMMdd-HHmm'
$lock = $null
$record = $null

function Stop-Build([string]$Step, [string]$Text) {
    $record.step = $Step
    $record.error = $Text
    throw "BUILD-STOP"
}

function Invoke-Step([string]$Step, [string]$CommandLine) {
    $record.step = $Step
    $r = Invoke-Logged $CommandLine
    if ($r.Code -ne 0) { Stop-Build $Step "Команда завершилась с кодом $($r.Code): $(($r.Lines | Select-Object -Last 6) -join ' | ')" }
    return $r
}

try {
    $lock = Open-BuildLock
    Start-BuildLog 'ios' $stamp
    $record = New-BuildRecord 'ios' $stamp 'nogit' ''
    $cfg = Get-ProjectConfig
    $record.version = $cfg.version
    $record.commit = Get-CommitId
    $record.checks.signature = 'not_run'
    Update-SessionEnvironment

    $record.step = 'environment'
    foreach ($tool in 'git', 'gh') {
        if (-not (Get-Command $tool -ErrorAction SilentlyContinue)) { Stop-Build 'environment' "Не найден $tool. Запустите scripts\setup-windows.ps1." }
    }
    if (-not (Test-Path (Join-Path $script:ProjectRoot '.github\workflows\build.yml'))) { Stop-Build 'environment' 'Нет .github\workflows\build.yml.' }

    # настройки iOS проверяются на этом компьютере ещё до GitHub: фоновые задачи и описания доступа
    $record.step = 'ios config'
    if (Test-Path (Join-Path $script:ProjectRoot 'node_modules\expo')) {
        $r = Invoke-Logged "node `"$(Join-Path $PSScriptRoot 'check-ios-config.js')`" project"
        $verdict = [string](@($r.Lines | Where-Object { $_ -like 'iOS: *' })[-1] -replace '^iOS: ', '')
        $record.checks.config = if ($verdict) { $verdict } else { "failed: проверка не дала ответа (код $($r.Code))" }
        if ($r.Code -ne 0 -or -not $verdict) { Stop-Build 'ios config' $record.checks.config }
    }
    else { $record.checks.config = 'not_run: нет node_modules (выполните npm ci)' }

    $record.step = 'gh auth status'
    $r = Invoke-Logged 'gh auth status'
    if ($r.Code -ne 0) { Stop-Build 'gh auth status' 'GitHub CLI не авторизован. Выполните один раз: gh auth login (вход делает владелец), затем повторите.' }

    # репозиторий
    if (-not (Test-Path (Join-Path $script:ProjectRoot '.git'))) { $null = Invoke-Step 'git init' 'git init -b main' }
    $ignore = Get-Content (Join-Path $script:ProjectRoot '.gitignore') -Raw -Encoding UTF8 -ErrorAction SilentlyContinue
    foreach ($rule in '*.p8', '*.mobileprovision', '*.keystore', 'node_modules/', 'android/', 'ios/', 'builds/') {
        if (-not $ignore -or ($ignore -split "`r?`n") -notcontains $rule) { Stop-Build 'gitignore' "В .gitignore нет строки «$rule»." }
    }
    $record.step = 'repository'
    $remote = Invoke-Logged 'git remote get-url origin'
    if ($remote.Code -ne 0) {
        $view = Invoke-Logged "gh repo view $($cfg.repo) --json url,visibility"
        if ($view.Code -ne 0) {
            $null = Invoke-Step 'repository' "gh repo create $($cfg.repo) --private --source . --remote origin"
        }
        else {
            $info = ($view.Lines -join '') | ConvertFrom-Json
            if ($info.visibility -ne 'PRIVATE') { Stop-Build 'repository' "Репозиторий $($cfg.repo) не приватный — код туда не отправляю." }
            $null = Invoke-Step 'repository' "git remote add origin $($info.url).git"
        }
    }
    $vis = Invoke-Step 'repository' 'gh repo view --json visibility --jq .visibility'
    if (($vis.Lines -join '').Trim() -ne 'PRIVATE') { Stop-Build 'repository' 'Репозиторий origin не приватный — код туда не отправляю.' }

    # коммит и отправка
    $null = Invoke-Step 'git add' 'git add -A'
    $tracked = Invoke-Step 'secret check' 'git -c core.quotepath=false ls-files'
    $bad = @($tracked.Lines | Where-Object { $_ -match $Forbidden })
    if ($bad.Count) { Stop-Build 'secret check' ('В индексе git есть ключи/секреты, отправка отменена: ' + ($bad -join ', ')) }
    $dirty = Invoke-Logged 'git diff --cached --quiet'
    if ($dirty.Code -ne 0) {
        $text = if ($Message) { $Message -replace '[^\p{L}\p{N} .,_()-]', '' } else { "Сборка $($cfg.version) $stamp" }
        $null = Invoke-Step 'git commit' "git commit -m `"$text`""
    }
    $record.commit = Get-CommitId
    $null = Invoke-Step 'git push' 'git push -u origin HEAD'

    # запуск облачной сборки
    $head = ((Invoke-Step 'git head' 'git rev-parse HEAD').Lines -join '').Trim()
    $branch = ((Invoke-Step 'git branch' 'git rev-parse --abbrev-ref HEAD').Lines -join '').Trim()
    $before = (Get-Date).ToUniversalTime().AddMinutes(-2)
    $null = Invoke-Step 'gh workflow run' "gh workflow run `"$WorkflowName`" --ref $branch -f platform=ios"
    $record.step = 'find run'
    $runId = $null
    for ($i = 0; $i -lt 30 -and -not $runId; $i++) {
        Start-Sleep -Seconds 4
        $list = Invoke-Logged "gh run list --workflow `"$WorkflowName`" --event workflow_dispatch --limit 10 --json databaseId,headSha,createdAt"
        if ($list.Code -ne 0) { continue }
        $runs = @(($list.Lines -join '') | ConvertFrom-Json)
        $mine = @($runs | ForEach-Object { $_ } | Where-Object { $_.headSha -eq $head -and ([datetime]$_.createdAt).ToUniversalTime() -ge $before } |
                Sort-Object databaseId -Descending)
        if ($mine.Count) { $runId = [string]$mine[0].databaseId }
    }
    if (-not $runId) { Stop-Build 'find run' 'Запущенная сборка не появилась в списке GitHub Actions.' }
    Write-Log "Облачная сборка: run $runId"
    $record.step = 'gh run watch'
    $watch = Invoke-Logged "gh run watch $runId --exit-status --interval 30"

    # настоящий вывод тестов из облачной задачи check
    $logs = Invoke-Logged "gh run view $runId --log"
    $summary = Get-TestSummary @($logs.Lines | ForEach-Object { ($_ -replace "^.*?\d{4}-\d\d-\d\dT[\d:.]+Z\s?", '') -replace "\x1b\[[0-9;]*m", '' })
    $jobs = Invoke-Logged "gh run view $runId --json jobs"
    $check = $null
    if ($jobs.Code -eq 0) {
        $check = @((($jobs.Lines -join '') | ConvertFrom-Json).jobs | Where-Object { $_.name -match 'Проверка' })[0]
    }
    if ($check -and $check.conclusion -eq 'success') { $record.checks.typecheck = 'ok (облако)' }
    elseif ($check -and $check.conclusion -eq 'failure') { $record.checks.typecheck = 'failed (облако: задача check)' }
    if ($summary) { $record.checks.tests = $summary }
    if ($watch.Code -ne 0) { Stop-Build 'gh run watch' "Облачная сборка завершилась неудачно (run $runId). Подробности: gh run view $runId --log-failed" }

    # артефакт: только читаем, ничего из архива не запускаем
    $record.step = 'download artifact'
    $download = Join-Path $script:BuildsDir "_download\$runId-$stamp"
    New-Item -ItemType Directory -Force -Path $download | Out-Null
    $null = Invoke-Step 'download artifact' "gh run download $runId --name $ArtifactName --dir `"$download`""
    $ipa = @(Get-ChildItem $download -Recurse -Filter '*.ipa')[0]
    if (-not $ipa) { Stop-Build 'download artifact' 'В артефакте нет файла .ipa.' }
    $target = Get-FreePath (Join-Path $script:BuildsDir 'ios') "$($cfg.prefix)-$($cfg.version)-$stamp-$($record.commit)-unsigned" '.ipa'
    Copy-Item -LiteralPath $ipa.FullName -Destination $target
    $record.file = Get-RelativePath $target

    $record.step = 'verify ipa'
    $record.size_bytes = (Get-Item -LiteralPath $target).Length
    if ($record.size_bytes -le 1MB) { $record.checks.package = 'failed: меньше 1 МБ'; Stop-Build 'verify ipa' "IPA меньше 1 МБ." }
    Add-Type -AssemblyName System.IO.Compression.FileSystem
    $zip = [IO.Compression.ZipFile]::OpenRead($target)
    try {
        $plist = @($zip.Entries | Where-Object { $_.FullName -match '^Payload/[^/]+\.app/Info\.plist$' })[0]
        if (-not $plist) { $record.checks.package = 'failed: нет Payload/*.app/Info.plist'; Stop-Build 'verify ipa' 'IPA без Payload/*.app/Info.plist.' }
        $buffer = New-Object IO.MemoryStream
        $stream = $plist.Open(); $stream.CopyTo($buffer); $stream.Close()
        $bytes = [Text.Encoding]::GetEncoding(28591).GetString($buffer.ToArray())
        if ($cfg.package -and -not $bytes.Contains($cfg.package)) {
            $record.checks.package = "failed: в Info.plist нет $($cfg.package)"; Stop-Build 'verify ipa' "В Info.plist нет идентификатора $($cfg.package)."
        }
        $record.checks.package = "ok: $($plist.FullName), $($cfg.package)"
    }
    finally { $zip.Dispose() }
    $record.checks.signature = 'not_applicable: IPA без подписи'
    $record.sha256 = Get-Sha256 $target
    $record.status = if ($record.checks.typecheck -like 'ok*' -and $record.checks.tests -ne 'not_run') { 'ok' } else { 'partial' }
    $record.note = $Limitation
    $record.step = 'done'
}
catch {
    if (-not $record) { Write-Host "ОШИБКА: $($_.Exception.Message)"; if ($lock) { $lock.Close() }; exit 2 }
    if ($_.Exception.Message -ne 'BUILD-STOP') { $record.error = $_.Exception.Message }
    $record.status = 'failed'
    if ($record.file -and -not $record.sha256) {
        $p = Join-Path $script:ProjectRoot $record.file
        if (Test-Path -LiteralPath $p) { $record.sha256 = Get-Sha256 $p }
    }
    Write-Log "СБОЙ на шаге «$($record.step)»: $($record.error)"
}

try { Add-ManifestRecord $record }
catch { Write-Log "Не удалось записать manifest.json: $($_.Exception.Message)"; if ($lock) { $lock.Close() }; exit 2 }

Write-Log "ИТОГ: статус $($record.status); файл $($record.file); sha256 $($record.sha256); журнал $($record.log)"
Write-Log $Limitation
if ($lock) { $lock.Close() }
if ($record.status -eq 'failed') { exit 1 }
exit 0
