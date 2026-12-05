# 상담 도우미 PC 워크스페이스를 윈도우 프로그램처럼 쓰기
#  - 바탕화면·시작 메뉴에 「상담 도우미 워크스페이스」 아이콘을 만든다.
#  - 누르면 주소창·탭 없는 별도 창(크롬 앱 창)으로 PC 워크스페이스가 열린다.
#  - 확장프로그램 안의 화면을 그대로 쓰므로 금고·고객·일정·동기화가 지금과 똑같다(데이터 옮길 것 없음).
# 실행: 같은 폴더의 「윈도우프로그램_만들기.cmd」를 더블클릭
$ErrorActionPreference = 'Stop'
$extDir = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path.TrimEnd('\')
$ud = Join-Path $env:LOCALAPPDATA 'Google\Chrome\User Data'
if (-not (Test-Path $ud)) { throw "크롬 사용자 폴더를 찾지 못했습니다: $ud" }

function Get-ExtId([string]$p) {
  $sha = [System.Security.Cryptography.SHA256]::Create()
  $h = $sha.ComputeHash([System.Text.Encoding]::Unicode.GetBytes($p))
  -join ($h[0..15] | ForEach-Object { [char](97 + ($_ -shr 4)); [char](97 + ($_ -band 15)) })
}

# ① 이 폴더로 압축해제 로드한 확장의 id 찾기 (경로로 계산한 id 의 저장 폴더가 있는 프로필)
$cands = @(Get-ExtId $extDir)
if ($extDir.Length -gt 1) { $cands += Get-ExtId ($extDir.Substring(0, 1).ToLower() + $extDir.Substring(1)); $cands += Get-ExtId ($extDir.Substring(0, 1).ToUpper() + $extDir.Substring(1)) }
$cands = $cands | Select-Object -Unique
$profiles = Get-ChildItem $ud -Directory | Where-Object { $_.Name -eq 'Default' -or $_.Name -like 'Profile *' }
# 확장이 여러 프로필에 있으면: 크롬이 마지막에 쓴 프로필 → 확장 데이터가 가장 최근에 바뀐 프로필 (로그인·금고가 있는 쪽)
$lastUsed = ''
try { $ls = Get-Content (Join-Path $ud 'Local State') -Raw -Encoding UTF8 | ConvertFrom-Json; $lastUsed = [string]$ls.profile.last_used } catch {}
$hits = @()
foreach ($pr in $profiles) {
  foreach ($id in $cands) {
    $d = Join-Path $pr.FullName "Local Extension Settings\$id"
    if (Test-Path $d) { $hits += [pscustomobject]@{ id = $id; profile = $pr.Name; t = (Get-ChildItem $d -File | Sort-Object LastWriteTime -Descending | Select-Object -First 1).LastWriteTime } }
  }
}
$found = $null
if ($hits.Count) {
  $pick = ($hits | Where-Object { $_.profile -eq $lastUsed } | Select-Object -First 1)
  if (-not $pick) { $pick = $hits | Sort-Object t -Descending | Select-Object -First 1 }
  $found = @{ id = $pick.id; profile = $pick.profile }
  if ($hits.Count -gt 1) { Write-Host ("확장이 있는 크롬 프로필: " + (($hits | ForEach-Object { $_.profile }) -join ', ') + " → '" + $pick.profile + "' 사용") }
}
# ② 못 찾으면 프로필 설정 파일에서 이 폴더 경로가 적힌 확장 찾기
if (-not $found) {
  $esc = [regex]::Escape(($extDir -replace '\\', '\\'))
  foreach ($pr in $profiles) {
    foreach ($f in 'Secure Preferences', 'Preferences') {
      $fp = Join-Path $pr.FullName $f
      if (-not (Test-Path $fp)) { continue }
      $t = [IO.File]::ReadAllText($fp)
      $m = [regex]::Matches($t, '"([a-p]{32})":\{')
      $pos = [regex]::Match($t, '"path":"' + $esc + '"', 'IgnoreCase')
      if ($pos.Success) {
        $best = $null; foreach ($x in $m) { if ($x.Index -lt $pos.Index) { $best = $x } }
        if ($best) { $found = @{ id = $best.Groups[1].Value; profile = $pr.Name }; break }
      }
    }
    if ($found) { break }
  }
}
if (-not $found) { throw "이 폴더($extDir)로 로드한 상담 도우미 확장을 크롬에서 찾지 못했습니다. chrome://extensions 에서 이 폴더로 '압축해제된 확장 프로그램 로드'가 되어 있는지 확인하세요." }

# ③ 크롬 실행 파일
$chrome = @("$env:ProgramFiles\Google\Chrome\Application\chrome.exe", "${env:ProgramFiles(x86)}\Google\Chrome\Application\chrome.exe", "$env:LOCALAPPDATA\Google\Chrome\Application\chrome.exe") | Where-Object { Test-Path $_ } | Select-Object -First 1
if (-not $chrome) { throw '크롬(chrome.exe)을 찾지 못했습니다.' }

# ④ 아이콘(.ico) — 확장 아이콘(PNG)을 그대로 담은 ico
$png = Join-Path $extDir 'icons\icon128.png'
$icoDir = Join-Path $env:LOCALAPPDATA 'SangdamHelper'; New-Item -ItemType Directory -Force -Path $icoDir | Out-Null
$ico = Join-Path $icoDir 'workspace.ico'
if (Test-Path $png) {
  $b = [IO.File]::ReadAllBytes($png)
  $ms = New-Object IO.MemoryStream; $w = New-Object IO.BinaryWriter($ms)
  $w.Write([UInt16]0); $w.Write([UInt16]1); $w.Write([UInt16]1)
  $w.Write([byte]128); $w.Write([byte]128); $w.Write([byte]0); $w.Write([byte]0)
  $w.Write([UInt16]1); $w.Write([UInt16]32); $w.Write([UInt32]$b.Length); $w.Write([UInt32]22)
  $w.Write($b); $w.Flush(); [IO.File]::WriteAllBytes($ico, $ms.ToArray())
} else { $ico = "$chrome,0" }

# ⑤ 바로가기 만들기 (바탕화면 · 시작 메뉴)
$appArgs = "--profile-directory=`"$($found.profile)`" --app=chrome-extension://$($found.id)/workspace.html"
$ws = New-Object -ComObject WScript.Shell
$targets = @([Environment]::GetFolderPath('Desktop'), [Environment]::GetFolderPath('Programs'))
foreach ($d in $targets) {
  $lnk = $ws.CreateShortcut((Join-Path $d '상담 도우미 워크스페이스.lnk'))
  $lnk.TargetPath = $chrome
  $lnk.Arguments = $appArgs
  $lnk.WorkingDirectory = Split-Path $chrome
  $lnk.IconLocation = $ico
  $lnk.Description = '상담 도우미 PC 워크스페이스'
  $lnk.Save()
}
Write-Host ''
Write-Host '✅ 완료 — 바탕화면과 시작 메뉴에 「상담 도우미 워크스페이스」 아이콘을 만들었습니다.' -ForegroundColor Green
Write-Host "   (확장 id: $($found.id) · 크롬 프로필: $($found.profile))"
Write-Host '   작업 표시줄에 고정하려면: 아이콘으로 연 창의 작업 표시줄 아이콘을 오른쪽 클릭 → 작업 표시줄에 고정'
Start-Process -FilePath $chrome -ArgumentList $appArgs
