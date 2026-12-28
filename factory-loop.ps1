# factory-loop.ps1
# A PowerShell port of factory-loop.mjs, which is the main version. This port must behave
# the same; change both together. Both read factory.config.json.
#
# Runs one task through: implement -> test -> check -> (retry) -> review.
# The script runs the tests itself, so an agent cannot report a test run that did not happen.
# It never commits, pushes or merges. You review the result and merge.
#
# Example (from the repo root, in Windows PowerShell 5.1 or PowerShell 7):
#   .\factory-loop.ps1 -PromptFile .\prompts\readme-test.md `
#       -ExpectedPassed 1 -ExpectedFailed 0 -AllowedPaths 'README.md'
#
# In -AllowedPaths patterns, * matches any characters, including /.

param(
    [Parameter(Mandatory = $true)][string]$PromptFile,
    [Parameter(Mandatory = $true)][int]$ExpectedPassed,
    [Parameter(Mandatory = $true)][int]$ExpectedFailed,
    [Parameter(Mandatory = $true)][string[]]$AllowedPaths,
    [switch]$AllowProtected,
    [int]$MaxTries = 0,
    [string]$ConfigFile = 'factory.config.json'
)

$ErrorActionPreference = 'Stop'
# Send and show UTF-8. Windows PowerShell 5.1 otherwise pipes ASCII to the agents
# and shows characters such as an ellipsis as garbage.
$OutputEncoding = New-Object System.Text.UTF8Encoding $false
[Console]::OutputEncoding = $OutputEncoding

$config = Get-Content $ConfigFile -Raw | ConvertFrom-Json
if ($MaxTries -le 0) { $MaxTries = if ($config.maxTries) { [int]$config.maxTries } else { 3 } }
$ignoredPaths = @($config.ignoredPaths)
$protectedPaths = @($config.protectedPaths)

$outDir = Join-Path $PWD '.factory'
New-Item -ItemType Directory -Force -Path $outDir | Out-Null

function Test-MatchesAny([string]$file, [string[]]$patterns) {
    foreach ($p in $patterns) { if ($p -and $file -like $p) { return $true } }
    return $false
}

function Invoke-Implementer([string]$promptText) {
    # The agent edits files only. This script runs the tests, not the agent.
    Invoke-Expression "`$promptText | $($config.implementerCommand)"
    if ($LASTEXITCODE -ne 0) { Write-Host "(The implementer exited with code $LASTEXITCODE. The checks below still decide.)" }
}

function Get-TestCounts {
    $log = Join-Path $outDir 'test.log'
    # Windows PowerShell 5.1 turns redirected stderr lines into errors, and 'Stop' would end the script.
    $saved = $ErrorActionPreference
    $ErrorActionPreference = 'Continue'
    Invoke-Expression "$($config.testCommand) 2>&1" | Out-File -FilePath $log -Encoding utf8
    $ErrorActionPreference = $saved
    $text = Get-Content $log -Raw
    # The same rule as factory-counts.mjs, which the Node scripts share; change both together.
    # The pattern names a 'passed' group and either a 'failed' or a 'total' group.
    # A group that did not match counts as 0. With 'total', every test that did not pass counts as failed.
    $m = [regex]::Match($text, $config.countPattern)
    if (-not $m.Success) { throw "Could not read the test summary. See $log" }
    $passed = if ($m.Groups['passed'].Success) { [int]$m.Groups['passed'].Value } else { 0 }
    if ($m.Groups['failed'].Success) { $failed = [int]$m.Groups['failed'].Value }
    elseif ($m.Groups['total'].Success) { $failed = [int]$m.Groups['total'].Value - $passed }
    else { $failed = 0 }
    return @{ Failed = $failed; Passed = $passed }
}

# Extra checks from factory.config.json, such as the type check. Each must exit with 0.
function Test-Checks {
    $problems = @()
    $checkLog = Join-Path $outDir 'checks.log'
    foreach ($command in @($config.checkCommands)) {
        if (-not $command) { continue }
        $saved = $ErrorActionPreference
        $ErrorActionPreference = 'Continue'
        $output = (Invoke-Expression "$command 2>&1" | Out-String)
        $exit = $LASTEXITCODE
        $ErrorActionPreference = $saved
        Add-Content -Path $checkLog -Value "`$ $command`n$output"
        if ($exit -ne 0) {
            $tail = (($output.Trim() -split "`r?`n") | Select-Object -Last 15) -join "`n"
            $problems += "Check failed: $command`n$tail"
        }
    }
    return $problems
}

function Get-NewFiles {
    return @(git ls-files --others --exclude-standard) |
        Where-Object { $_ -and -not (Test-MatchesAny $_ $ignoredPaths) }
}

function Get-ChangedFiles {
    $tracked = git diff --name-only
    $untracked = git ls-files --others --exclude-standard
    return @($tracked) + @($untracked) |
        Where-Object { $_ -and -not (Test-MatchesAny $_ $ignoredPaths) } |
        Sort-Object -Unique
}

function Test-Scope {
    $problems = @()
    foreach ($f in Get-ChangedFiles) {
        if (-not (Test-MatchesAny $f $AllowedPaths)) { $problems += "Edited outside the task: $f" }
        if (-not $AllowProtected -and (Test-MatchesAny $f $protectedPaths)) {
            $problems += "Protected file changed: $f (AGENTS.md rule 3)"
        }
    }
    return $problems
}

$basePrompt = Get-Content $PromptFile -Raw
$prompt = $basePrompt
$passedAll = $false

for ($try = 1; $try -le $MaxTries; $try++) {
    Write-Host "=== Try $try of ${MaxTries}: implementer ==="
    Invoke-Implementer $prompt

    Write-Host '=== Tests (run by this script) ==='
    $counts = Get-TestCounts
    Set-Content -Path (Join-Path $outDir 'checks.log') -Value ''
    $problems = @(Test-Scope) + @(Test-Checks)
    if ($counts.Passed -ne $ExpectedPassed -or $counts.Failed -ne $ExpectedFailed) {
        $problems += "Expected $ExpectedPassed passed and $ExpectedFailed failed. Got $($counts.Passed) passed and $($counts.Failed) failed."
    }

    if ($problems.Count -eq 0) { $passedAll = $true; break }

    Write-Host 'Checks failed:'
    $problems | ForEach-Object { Write-Host "  - $_" }
    $prompt = $basePrompt + "`n`nYour last attempt failed these checks. Fix only these problems and stay inside the task:`n- " + ($problems -join "`n- ")
}

if (-not $passedAll) {
    Write-Host "Stopped after $MaxTries tries. Nothing was reviewed. Read $outDir\test.log and decide what to do."
    exit 1
}

Write-Host '=== Reviewer (read-only) ==='
git diff | Out-File -Encoding utf8 (Join-Path $outDir 'diff.patch')
# git diff leaves out new files, so the reviewer gets their names and reads them directly.
$newFiles = @(Get-NewFiles)
$newFilesText = if ($newFiles.Count -gt 0) { "New files, not in the diff (read each one): " + ($newFiles -join ', ') } else { 'No new files.' }
$reviewPrompt = @"
Review the change in .factory/diff.patch against the rules in AGENTS.md and the prompt in $PromptFile.
$newFilesText
Report only: scope creep, tests that would pass for the wrong reason, claims in the diff that the code does not support, rules in AGENTS.md that were broken, code that breaks a principle in docs/architecture.md or a decision record in docs/adr/, and operational concerns (metrics, alerts, performance, scalability) that the prompt says this task must deliver but the diff does not.
Do not edit any file.
End with one line on its own: VERDICT: CLEAN if you found nothing to report, or VERDICT: FINDINGS if you reported anything.
"@
Invoke-Expression "`$reviewPrompt | $($config.reviewerCommand)" | Tee-Object -FilePath (Join-Path $outDir 'review.md')

Write-Host ''
Write-Host "Done. Tests: $($counts.Passed) passed, $($counts.Failed) failed (as expected)."
Write-Host "Review saved to $outDir\review.md. Nothing was committed. You approve and merge."
