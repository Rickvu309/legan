function Invoke-LeganSetup {
  $ErrorActionPreference = 'Stop'
  $ProgressPreference = 'SilentlyContinue'
  $RunnerVersion = '@@RUNNER_VERSION@@'
  $NodeVersion = '@@NODE_VERSION@@'
  $TaskName = 'Legan runner'
  $RunnerFiles = @'
@@RUNNER_FILES@@
'@
  $NodeSha = @{
@@NODE_HASHES@@
  }
  $Step = 'starting'
  $Tmp = $null
  $State = @{ Output = ''; Kind = 'task' }

  function Say([string]$Text) { Write-Host $Text }

  function Fail([string]$Text) {
    $problem = New-Object System.Exception $Text
    $problem.Data['legan'] = $true
    throw $problem
  }

  function Quote([string]$Arg) {
    if ($Arg -ne '' -and $Arg -notmatch '[\s"]') { return $Arg }
    '"' + (($Arg -replace '(\\*)"', '$1$1\"') -replace '(\\+)$', '$1$1') + '"'
  }

  function Exec([string]$File, [string[]]$Arguments, [switch]$Quiet, [hashtable]$Environment) {
    $info = New-Object System.Diagnostics.ProcessStartInfo
    $info.FileName = $File
    $info.Arguments = (@($Arguments | ForEach-Object { Quote $_ }) -join ' ')
    $info.UseShellExecute = $false
    $info.RedirectStandardInput = $true
    if ($Quiet) {
      $info.RedirectStandardOutput = $true
      $info.RedirectStandardError = $true
      $info.CreateNoWindow = $true
    }
    if ($Environment) { foreach ($name in $Environment.Keys) { $info.EnvironmentVariables[$name] = $Environment[$name] } }
    $process = [System.Diagnostics.Process]::Start($info)
    $process.StandardInput.Close()
    if ($Quiet) {
      $out = $process.StandardOutput.ReadToEndAsync()
      $err = $process.StandardError.ReadToEndAsync()
    }
    $process.WaitForExit()
    if ($Quiet) { $State.Output = $out.Result + $err.Result }
    $process.ExitCode
  }

  function System32([string]$Name) { Join-Path $env:SystemRoot "System32\$Name" }

  function CheckUrl([string]$Url) {
    if ($Url -notmatch '^(https://|http://127\.0\.0\.1:|http://localhost:)') {
      Fail "Legan only downloads over a secure (https) connection, and $Url is not one."
    }
  }

  function Fetch([string]$Url, [string]$Out) {
    $first = $Url
    for ($attempt = 1; $attempt -le 3; $attempt++) {
      $Url = $first
      try {
        for ($hop = 0; $hop -lt 5; $hop++) {
          CheckUrl $Url
          $request = [System.Net.HttpWebRequest]::Create($Url)
          $request.AllowAutoRedirect = $false
          $request.Timeout = 30000
          $request.ReadWriteTimeout = 300000
          $request.UserAgent = 'legan-install'
          try {
            $response = $request.GetResponse()
          } catch [System.Net.WebException] {
            $response = $_.Exception.Response
            if (-not $response) { throw }
          }
          $status = [int]$response.StatusCode
          if ($status -ge 300 -and $status -lt 400 -and $response.Headers['Location']) {
            $Url = (New-Object System.Uri ([System.Uri]$Url), $response.Headers['Location']).AbsoluteUri
            $response.Close()
            continue
          }
          if ($status -ne 200) {
            $response.Close()
            break
          }
          $stream = $response.GetResponseStream()
          $file = [System.IO.File]::Create($Out)
          try { $stream.CopyTo($file) } finally { $file.Dispose(); $stream.Dispose(); $response.Close() }
          return
        }
      } catch {
        if ($_.Exception.Data['legan']) { throw }
      }
      Start-Sleep -Seconds 2
    }
    Fail "Couldn't download $first. Check the internet connection, then run the command again."
  }

  function Sha256([string]$File) {
    $stream = [System.IO.File]::OpenRead($File)
    try {
      $hash = [System.Security.Cryptography.SHA256]::Create().ComputeHash($stream)
      -join ($hash | ForEach-Object { $_.ToString('x2') })
    } finally {
      $stream.Dispose()
    }
  }

  function Verify([string]$File, [string]$Want, [string]$What) {
    if ((Sha256 $File) -ne $Want) {
      Fail "The download of $What did not match what Legan expects, so nothing was installed. Run the command again in a minute."
    }
  }

  function IsLink([string]$Path) {
    (Test-Path -LiteralPath $Path) -and ([System.IO.File]::GetAttributes($Path) -band [System.IO.FileAttributes]::ReparsePoint)
  }

  function RemovePath([string]$Path) {
    if (-not (Test-Path -LiteralPath $Path)) { return }
    if (IsLink $Path) { [System.IO.Directory]::Delete($Path); return }
    if (Test-Path -LiteralPath $Path -PathType Container) {
      Get-ChildItem -LiteralPath $Path -Force | ForEach-Object { RemovePath $_.FullName }
      [System.IO.Directory]::Delete($Path)
      return
    }
    [System.IO.File]::Delete($Path)
  }

  function Junction([string]$Link, [string]$Target) {
    $next = "$Link.new"
    RemovePath $next
    $null = New-Item -ItemType Junction -Path $next -Value $Target
    RemovePath $Link
    [System.IO.Directory]::Move($next, $Link)
  }

  function OnlyMe([string]$Path) {
    $sid = [System.Security.Principal.WindowsIdentity]::GetCurrent().User.Value
    $reset = Exec (System32 'icacls.exe') @($Path, '/reset', '/T', '/C', '/Q') -Quiet
    if ($reset -ne 0 -or (Exec (System32 'icacls.exe') @($Path, '/inheritance:r', '/grant:r', "*${sid}:(OI)(CI)F", '/Q') -Quiet) -ne 0) {
      Fail "Couldn't make $Path readable only by you, so nothing was installed. $($State.Output.Trim())"
    }
  }

  function Platform {
    if ([System.Environment]::OSVersion.Platform -ne 'Win32NT') {
      Fail 'This command works on Windows. On macOS and Linux, copy the macOS and Linux command from Legan instead.'
    }
    $build = [System.Environment]::OSVersion.Version.Build
    if ($build -lt 17763) {
      Fail "This Windows is too old for Legan (build $build; Legan needs Windows 10 version 1809 or newer, or Windows 11)."
    }
    $machine = if ($env:PROCESSOR_ARCHITEW6432) { $env:PROCESSOR_ARCHITEW6432 } else { $env:PROCESSOR_ARCHITECTURE }
    if ($env:PROCESSOR_IDENTIFIER -match '^ARM' -or $machine -eq 'ARM64') { return 'arm64' }
    if ($machine -eq 'AMD64') { return 'x64' }
    Fail "Legan doesn't run on this kind of processor ($machine) yet."
  }

  function LivePid([string]$File) {
    $text = if (Test-Path -LiteralPath $File) { ([System.IO.File]::ReadAllText($File)).Trim() } else { '' }
    if ($text -notmatch '^\d+$') { return $null }
    $process = Get-Process -Id ([int]$text) -ErrorAction SilentlyContinue
    if (-not $process) { return $null }
    $path = try { $process.Path } catch { '' }
    if ($path -and -not $path.StartsWith($LeganHome, [System.StringComparison]::OrdinalIgnoreCase)) { return $null }
    $process.Id
  }

  function StopService {
    $null = Exec (System32 'schtasks.exe') @('/End', '/TN', $TaskName) -Quiet
    foreach ($name in @('background.pid', 'runner.lock')) {
      $id = LivePid (Join-Path $LeganHome $name)
      if ($id) { $null = Exec (System32 'taskkill.exe') @('/PID', "$id", '/T', '/F') -Quiet }
    }
    RemovePath (Join-Path $LeganHome 'background.pid')
    for ($i = 0; $i -lt 20 -and (LivePid (Join-Path $LeganHome 'runner.lock')); $i++) { Start-Sleep -Milliseconds 500 }
  }

  function Xml([string]$Text) { [System.Security.SecurityElement]::Escape($Text) }

  function RegisterTask([string]$Node, [string]$Cli) {
    $sid = [System.Security.Principal.WindowsIdentity]::GetCurrent().User.Value
    $conhost = System32 'conhost.exe'
    $arguments = "--headless $(Quote $Node) $(Quote $Cli) background"
    $definition = @"
<?xml version="1.0" encoding="UTF-16"?>
<Task version="1.2" xmlns="http://schemas.microsoft.com/windows/2004/02/mit/task">
  <RegistrationInfo>
    <Description>Does your Legan work on this computer. To remove it, run: $(Xml (Join-Path $LeganHome 'bin\legan.cmd')) uninstall</Description>
  </RegistrationInfo>
  <Triggers>
    <LogonTrigger>
      <Enabled>true</Enabled>
      <UserId>$sid</UserId>
    </LogonTrigger>
  </Triggers>
  <Principals>
    <Principal id="Author">
      <UserId>$sid</UserId>
      <LogonType>InteractiveToken</LogonType>
      <RunLevel>LeastPrivilege</RunLevel>
    </Principal>
  </Principals>
  <Settings>
    <MultipleInstancesPolicy>IgnoreNew</MultipleInstancesPolicy>
    <DisallowStartIfOnBatteries>false</DisallowStartIfOnBatteries>
    <StopIfGoingOnBatteries>false</StopIfGoingOnBatteries>
    <AllowHardTerminate>true</AllowHardTerminate>
    <StartWhenAvailable>true</StartWhenAvailable>
    <RunOnlyIfNetworkAvailable>false</RunOnlyIfNetworkAvailable>
    <IdleSettings>
      <StopOnIdleEnd>false</StopOnIdleEnd>
      <RestartOnIdle>false</RestartOnIdle>
    </IdleSettings>
    <AllowStartOnDemand>true</AllowStartOnDemand>
    <Enabled>true</Enabled>
    <Hidden>false</Hidden>
    <RunOnlyIfIdle>false</RunOnlyIfIdle>
    <ExecutionTimeLimit>PT0S</ExecutionTimeLimit>
    <Priority>7</Priority>
    <RestartOnFailure>
      <Interval>PT1M</Interval>
      <Count>999</Count>
    </RestartOnFailure>
  </Settings>
  <Actions Context="Author">
    <Exec>
      <Command>$(Xml $conhost)</Command>
      <Arguments>$(Xml $arguments)</Arguments>
      <WorkingDirectory>$(Xml $LeganHome)</WorkingDirectory>
    </Exec>
  </Actions>
</Task>
"@
    $file = Join-Path $Tmp 'task.xml'
    [System.IO.File]::WriteAllText($file, $definition, [System.Text.Encoding]::Unicode)
    (Exec (System32 'schtasks.exe') @('/Create', '/TN', $TaskName, '/XML', $file, '/F') -Quiet) -eq 0
  }

  function HasTask { (Exec (System32 'schtasks.exe') @('/Query', '/TN', $TaskName) -Quiet) -eq 0 }

  function StartBackground([string]$Node, [string]$Cli) {
    $info = New-Object System.Diagnostics.ProcessStartInfo
    $info.FileName = $Node
    $info.Arguments = "$(Quote $Cli) background"
    $info.UseShellExecute = $false
    $info.CreateNoWindow = $true
    $info.WorkingDirectory = $LeganHome
    $info.EnvironmentVariables['LEGAN_HOME'] = $LeganHome
    $null = [System.Diagnostics.Process]::Start($info)
  }

  function EntryPoint {
    $starter = Join-Path $LeganHome 'bin\start.mjs'
    if (Test-Path -LiteralPath $starter -PathType Leaf) { return $starter }
    Join-Path $LeganHome 'runner\current\cli.mjs'
  }

  function TaskUses([string]$Cli, [string]$Definition) {
    $suffix = if ($Cli.EndsWith('\bin\start.mjs')) { '\bin\start.mjs' } else { '\runner\current\cli.mjs' }
    $Definition -match ('<Arguments>[^<]*' + [regex]::Escape($suffix) + '(?:"|&quot;)? background</Arguments>')
  }

  function StartService {
    $node = Join-Path $LeganHome 'node\node.exe'
    $cli = EntryPoint
    if ($State.Kind -eq 'task') {
      $registered = (Exec (System32 'schtasks.exe') @('/Query', '/TN', $TaskName, '/XML') -Quiet) -eq 0
      if ($registered -and (TaskUses $cli $State.Output)) {
        if ((Exec (System32 'schtasks.exe') @('/Run', '/TN', $TaskName) -Quiet) -eq 0) { return }
      } elseif ($registered) {
        $State.Output = 'the task still uses an earlier command'
      }
    }
    $State.Kind = 'background'
    StartBackground $node $cli
  }

  function WaitRunning {
    for ($i = 0; $i -lt 40; $i++) {
      if (LivePid (Join-Path $LeganHome 'runner.lock')) { return $true }
      if (Test-Path -LiteralPath (Join-Path $LeganHome 'disconnected')) { return $false }
      Start-Sleep -Milliseconds 500
    }
    $false
  }

  function InstallNode([string]$Key) {
    $name = "node-v$NodeVersion-$Key"
    $dir = Join-Path $LeganHome "runtime\$name"
    $exe = Join-Path $dir 'node.exe'
    if ((Test-Path -LiteralPath $exe) -and (Exec $exe @('--version') -Quiet) -eq 0) { return }
    $sha = $NodeSha[$Key]
    if (-not $sha) { Fail "Legan doesn't have a runtime for this computer ($Key) yet." }
    Say "Downloading what Legan needs to run (about 90 MB, only the first time)…"
    $download = Join-Path $Tmp 'node.exe'
    Fetch "$NodeMirror/v$NodeVersion/$Key/node.exe" $download
    Verify $download $sha 'the runtime'
    if ((Exec $download @('--version') -Quiet) -ne 0) { Fail "The runtime Legan downloaded won't start on this computer ($Key)." }
    $null = New-Item -ItemType Directory -Force -Path (Join-Path $LeganHome 'runtime')
    RemovePath $dir
    $null = New-Item -ItemType Directory -Force -Path $dir
    [System.IO.File]::Move($download, $exe)
  }

  function RunnerList {
    $RunnerFiles -split "`n" | ForEach-Object { $_.Trim() } | Where-Object { $_ } | ForEach-Object {
      $sha, $name = $_ -split '\s+', 2
      [pscustomobject]@{ Sha = $sha; Name = $name }
    }
  }

  function RunnerOk([string]$Dir) {
    if (-not (Test-Path -LiteralPath $Dir -PathType Container)) { return $false }
    foreach ($file in RunnerList) {
      $path = Join-Path $Dir $file.Name
      if (-not (Test-Path -LiteralPath $path) -or (Sha256 $path) -ne $file.Sha) { return $false }
    }
    $true
  }

  function InstallRunner {
    $dir = Join-Path $LeganHome "runner\$RunnerVersion"
    if (RunnerOk $dir) { return }
    Say "Downloading the Legan runner ${RunnerVersion}…"
    $staging = Join-Path $Tmp 'runner'
    $null = New-Item -ItemType Directory -Force -Path $staging
    foreach ($file in RunnerList) {
      $path = Join-Path $staging $file.Name
      Fetch "$Downloads/runner/$RunnerVersion/$($file.Name)" $path
      Verify $path $file.Sha "the Legan runner ($($file.Name))"
    }
    $null = New-Item -ItemType Directory -Force -Path (Join-Path $LeganHome 'runner')
    RemovePath $dir
    [System.IO.Directory]::Move($staging, $dir)
  }

  function WriteLauncher {
    $bin = Join-Path $LeganHome 'bin'
    $null = New-Item -ItemType Directory -Force -Path $bin
    $utf8 = New-Object System.Text.UTF8Encoding $false
    $starter = @'
import { lstatSync, readFileSync, readlinkSync, realpathSync, symlinkSync } from 'node:fs'
import { runMain } from 'node:module'
import { basename, dirname, join, relative, resolve, toNamespacedPath } from 'node:path'

const root = resolve(import.meta.dirname, '../runner')
const current = join(root, 'current')
const last = join(root, 'last')

function versionFolder(version) {
  if (!/^\d+\.\d+\.\d+$/.test(version)) throw new Error()
  const folder = join(root, version)
  if (!lstatSync(folder).isDirectory() || !lstatSync(join(folder, 'cli.mjs')).isFile()) throw new Error()
  return folder
}

try {
  if (!lstatSync(root).isDirectory()) throw new Error()
  if (!lstatSync(current, { throwIfNoEntry: false })) {
    const marker = lstatSync(last)
    if (!marker.isFile() || marker.size > 128) throw new Error()
    const folder = versionFolder(readFileSync(last, 'utf8'))
    try {
      symlinkSync(folder, current, 'junction')
    } catch (error) {
      if (error.code !== 'EEXIST') throw error
    }
  }
  const target = resolve(root, readlinkSync(current))
  const version = basename(target)
  const canonical = path => toNamespacedPath(realpathSync.native(path))
  if (!lstatSync(dirname(target)).isDirectory() || !lstatSync(target).isDirectory()) throw new Error()
  if (relative(canonical(root), canonical(target)) !== version) throw new Error()
  versionFolder(version)
} catch {
  console.error("Legan couldn't start on this computer. Copy the install command from Legan (Router) and run it again.")
  process.exit(1)
}

process.argv[1] = join(current, 'cli.mjs')
runMain(process.argv[1])
'@
    [System.IO.File]::WriteAllText((Join-Path $Tmp 'start.mjs'), $starter, $utf8)
    $setup = "function Invoke-LeganSetup {`n" + ${function:Invoke-LeganSetup}.ToString() + "`n}`n" + '$result = Invoke-LeganSetup @args' + "`n" + 'exit [int]($result | Select-Object -Last 1)' + "`n"
    [System.IO.File]::WriteAllText((Join-Path $Tmp 'legan-setup.ps1'), $setup, $utf8)
    $escaped = $LeganHome.Replace('%', '%%')
    $powershell = System32 'WindowsPowerShell\v1.0\powershell.exe'
    $launcher = @(
      '@echo off',
      'setlocal',
      "set `"LEGAN_HOME=$escaped`"",
      'if /i "%~1"=="uninstall" goto setup',
      'if /i "%~1"=="restart" goto setup',
      '"%LEGAN_HOME%\node\node.exe" "%LEGAN_HOME%\bin\start.mjs" %*',
      'exit /b',
      ':setup',
      "`"$powershell`" -NoProfile -NonInteractive -Command `"& ([scriptblock]::Create([IO.File]::ReadAllText(`$env:LEGAN_HOME + '\bin\legan-setup.ps1'))) '--%~1'`" & exit /b"
    ) -join "`r`n"
    [System.IO.File]::WriteAllText((Join-Path $Tmp 'legan.cmd'), $launcher + "`r`n", $utf8)
    foreach ($name in @('start.mjs', 'legan-setup.ps1', 'legan.cmd')) {
      $target = Join-Path $bin $name
      $source = Join-Path $Tmp $name
      if (Test-Path -LiteralPath $target) {
        [System.IO.File]::Replace($source, $target, (Join-Path $Tmp "$name.old"))
      } else {
        [System.IO.File]::Move($source, $target)
      }
    }
  }

  function Prune([string]$KeepNode) {
    foreach ($entry in @(Get-ChildItem -LiteralPath (Join-Path $LeganHome 'runtime') -Force -ErrorAction SilentlyContinue)) {
      if ($entry.Name -ne $KeepNode) { RemovePath $entry.FullName }
    }
    foreach ($entry in @(Get-ChildItem -LiteralPath (Join-Path $LeganHome 'runner') -Force -ErrorAction SilentlyContinue)) {
      if ($entry.Name -ne $RunnerVersion -and $entry.Name -ne 'current') { RemovePath $entry.FullName }
    }
  }

  function Remaining($Name, $Title, $Contents) {
    $folder = Get-Item -LiteralPath (Join-Path $LeganHome $Name) -Force -ErrorAction SilentlyContinue
    if (!$folder.PSIsContainer -or ($folder.Attributes -band [IO.FileAttributes]::ReparsePoint)) { return }
    $size = ''
    try {
      $timer = [Diagnostics.Stopwatch]::StartNew()
      $pending = New-Object System.Collections.Stack
      $pending.Push($folder)
      $bytes = 0L
      $empty = $true
      while ($pending.Count) {
        foreach ($item in $pending.Pop().EnumerateFileSystemInfos()) {
          $empty = $false
          if ($timer.ElapsedMilliseconds -ge 2000) { throw 'Time limit' }
          if ($item.Attributes -band [IO.FileAttributes]::ReparsePoint) { continue }
          if ($item -is [IO.DirectoryInfo]) { $pending.Push($item) } else { $bytes += $item.Length }
        }
      }
      if ($empty) {
        if ($Name -ne 'work') { [IO.Directory]::Delete($folder.FullName) }
        return
      }
      $unit = 0
      while ($bytes -ge 1024 -and $unit -lt 4) { $bytes /= 1024; $unit++ }
      $label = @('bytes','KB','MB','GB','TB')[$unit]
      if ($timer.ElapsedMilliseconds -lt 2000) { $size = ' (about {0:0.#} {1})' -f $bytes, $label }
    } catch {}
    Say "$Title are still in $($folder.FullName)$size.$Contents Delete that folder yourself when you no longer need them."
  }

  function Uninstall {
    StopService
    if (HasTask) { $null = Exec (System32 'schtasks.exe') @('/Delete', '/TN', $TaskName, '/F') -Quiet }
    $node = Join-Path $LeganHome 'node\node.exe'
    $cli = EntryPoint
    if ((Test-Path -LiteralPath $node) -and (Test-Path -LiteralPath $cli) -and (Test-Path -LiteralPath (Join-Path $LeganHome 'runner.json'))) {
      $null = Exec $node @($cli, 'forget') -Environment @{ LEGAN_HOME = $LeganHome }
    }
    foreach ($name in @('node', 'runner\current')) { RemovePath (Join-Path $LeganHome $name) }
    foreach ($name in @('runtime', 'runner', 'runner-runs', 'sources', 'runner.json', 'runner-state.json', 'repos.json', 'accounts.json', 'accounts.key', 'accounts.shared-key', 'accounts.signed-in', 'runner.lock', 'runner.lock.started', 'runner.log', 'runner.log.1', 'runner-errors.log', 'downloads', 'disconnected', 'background.pid', 'hub', 'hub.log', 'hub.log.1', 'hub.log.lock', 'hub.log.next', 'hub.log.1.next', 'hub-use.json', 'hub-sessions', 'proxy.json', 'proxy-live.json', 'proxy-check', 'proxy-sessions')) {
      RemovePath (Join-Path $LeganHome $name)
    }
    Get-ChildItem -LiteralPath $LeganHome -Force -ErrorAction SilentlyContinue | Where-Object { $_.Name -like '.setup.*' -or $_.Name -like 'runner*.tmp' -or $_.Name -cmatch '^(accounts\.(shared-)?key|hub-use\.json)\.[0-9]+\.tmp$' } | ForEach-Object { RemovePath $_.FullName }
    Say 'Legan is removed from this computer. Its background task, the runner and the key that linked this computer are gone.'
    Remaining 'work' "Build folders" ' They hold copies of your code and installed packages. Legan no longer cleans them up. Finished builds also have a branch in your repository.'
    Remaining 'tasks' "Your task folders" " They hold the files from your Legan work. Legan doesn$([char]0x2019)t delete them."
    Remaining 'unsent' "Answers that Legan couldn$([char]0x2019)t store" ' Legan no longer cleans them up.'
    $bin = Join-Path $LeganHome 'bin'
    $info = New-Object System.Diagnostics.ProcessStartInfo
    $info.FileName = System32 'cmd.exe'
    $info.Arguments = "/d /c `"ping -n 3 127.0.0.1 >nul & rmdir /s /q `"$bin`" 2>nul & rmdir `"$LeganHome`" 2>nul`""
    $info.UseShellExecute = $false
    $info.CreateNoWindow = $true
    $info.WorkingDirectory = $env:SystemRoot
    $null = [System.Diagnostics.Process]::Start($info)
  }

  $mode = 'install'
  $code = $env:LEGAN_CODE
  Remove-Item Env:LEGAN_CODE -ErrorAction SilentlyContinue
  if ($ExecutionContext.SessionState.LanguageMode -ne 'FullLanguage') {
    Write-Host ''
    Write-Host "This computer's security settings only let PowerShell run in a limited mode, so the install can't run here. Ask whoever manages this computer to allow Legan, then run the command again."
    return 1
  }
  try {
    foreach ($arg in $args) {
      switch -regex ($arg) {
        '^--uninstall$' { $mode = 'uninstall' }
        '^--restart$' { $mode = 'restart' }
        default { Fail "The command has an option Legan doesn't know ($arg). Copy the command from Legan again." }
      }
    }
    $principal = New-Object System.Security.Principal.WindowsPrincipal ([System.Security.Principal.WindowsIdentity]::GetCurrent())
    if ($principal.IsInRole([System.Security.Principal.WindowsBuiltInRole]::Administrator)) {
      Fail 'Legan runs as you, not as the administrator, so it only reaches your own files and your own Claude Code or Codex. Run the command again in a PowerShell window that is not opened as administrator.'
    }
    if (-not $env:USERPROFILE -or -not (Test-Path -LiteralPath $env:USERPROFILE -PathType Container)) {
      Fail 'Your home folder could not be found, so Legan has nowhere to install. Open a normal PowerShell window and run the command again.'
    }
    [System.Net.ServicePointManager]::SecurityProtocol = [System.Net.ServicePointManager]::SecurityProtocol -bor [System.Net.SecurityProtocolType]::Tls12

    $LeganHome = Join-Path $env:USERPROFILE '.legan'
    $Server = if ($env:LEGAN_SERVER) { $env:LEGAN_SERVER.TrimEnd('/') } else { 'https://legan.app' }
    $Downloads = if ($env:LEGAN_DOWNLOADS) { $env:LEGAN_DOWNLOADS.TrimEnd('/') } else { $Server }
    $NodeMirror = if ($env:LEGAN_NODE_MIRROR) { $env:LEGAN_NODE_MIRROR.TrimEnd('/') } else { 'https://nodejs.org/dist' }

    $Step = 'checking this computer'
    $arch = Platform

    if ($mode -eq 'uninstall') {
      $Step = 'removing Legan'
      Uninstall
      $Step = 'done'
      return 0
    }
    if ($mode -eq 'restart') {
      StopService
      if (Test-Path -LiteralPath (Join-Path $LeganHome 'disconnected')) {
        Fail 'This computer was disconnected in Legan, so the runner has stopped and will not start again by itself. To connect it again, copy a fresh command from Legan (Router) and run it.'
      }
      $cold = -not (Test-Path -LiteralPath (Join-Path $LeganHome 'runner\current\cli.mjs'))
      StartService
      if ($cold -and -not (WaitRunning)) { Fail "Legan couldn't start on this computer. Copy the install command from Legan (Router) and run it again." }
      Say 'Legan is starting again in the background.'
      $Step = 'done'
      return 0
    }

    CheckUrl $Server
    CheckUrl $Downloads
    CheckUrl $NodeMirror
    if (-not $code -and -not (Test-Path -LiteralPath (Join-Path $LeganHome 'runner.json'))) {
      Fail 'This command is missing its connection code. Copy the whole command from Legan (Router) and run it again.'
    }

    $null = New-Item -ItemType Directory -Force -Path $LeganHome
    OnlyMe $LeganHome
    $Tmp = Join-Path $LeganHome ('.setup.' + [System.Guid]::NewGuid().ToString('N').Substring(0, 8))
    $null = New-Item -ItemType Directory -Force -Path $Tmp

    $Step = 'downloading the runtime'
    InstallNode "win-$arch"
    $Step = 'downloading the runner'
    InstallRunner

    $keepNode = "node-v$NodeVersion-win-$arch"
    $node = Join-Path $LeganHome "runtime\$keepNode\node.exe"
    $cli = Join-Path $LeganHome "runner\$RunnerVersion\cli.mjs"

    $Step = 'stopping the running copy'
    StopService

    if ($code) {
      $Step = 'connecting this computer'
      $paired = Exec $node @($cli, 'pair', '--server', $Server) -Environment @{ LEGAN_CODE = $code; LEGAN_HOME = $LeganHome }
      $code = $null
      if ($paired -ne 0) {
        if ((Test-Path -LiteralPath (Join-Path $LeganHome 'runner.json')) -and (Test-Path -LiteralPath (Join-Path $LeganHome 'node\node.exe')) -and (Test-Path -LiteralPath (EntryPoint))) {
          try { StartService } catch {}
        }
        $Step = 'done'
        return 1
      }
    }

    $Step = 'setting up the background task'
    Junction (Join-Path $LeganHome 'node') (Join-Path $LeganHome "runtime\$keepNode")
    Junction (Join-Path $LeganHome 'runner\current') (Join-Path $LeganHome "runner\$RunnerVersion")
    [System.IO.File]::WriteAllText((Join-Path $LeganHome 'downloads'), "$Downloads`n")
    WriteLauncher
    if (-not (RegisterTask (Join-Path $LeganHome 'node\node.exe') (EntryPoint))) {
      $State.Kind = 'background'
    }
    StartService
    Prune $keepNode

    $Step = 'checking the connection'
    $running = WaitRunning
    $launcher = Join-Path $LeganHome 'bin\legan.cmd'
    $run = if ($launcher -match '\s') { "& `"$launcher`"" } else { $launcher }

    Say ''
    if ($running) {
      if ($State.Kind -eq 'task') {
        Say "Legan runner $RunnerVersion is running in the background. It starts by itself when you log in, and again if it ever stops by accident."
      } else {
        Say "Legan runner $RunnerVersion is running in the background. This Windows didn't let Legan add a task that starts it when you log in ($($State.Output.Trim())), so after a restart, start it again with: $run restart"
      }
    } elseif (Test-Path -LiteralPath (Join-Path $LeganHome 'disconnected')) {
      Say "Legan runner $RunnerVersion is installed, but this computer was disconnected in Legan, so it stays off."
    } else {
      Say "Legan runner $RunnerVersion is installed, but it did not start. What went wrong is in $LeganHome\runner.log."
    }
    Say "Its log is $LeganHome\runner.log. To remove Legan from this computer, run: $run uninstall"
    Say ''
    $status = Exec $node @($cli, 'status') -Environment @{ LEGAN_HOME = $LeganHome }
    $Step = 'done'
    if (-not $running -or $status -eq 2) { return 1 }
    return 0
  } catch {
    if ($_.Exception.Data['legan']) {
      [Console]::Error.WriteLine('')
      [Console]::Error.WriteLine($_.Exception.Message)
    } elseif ($Step -ne 'done') {
      [Console]::Error.WriteLine('')
      [Console]::Error.WriteLine("Setup stopped while $Step ($($_.Exception.Message)). Run the same command again. If it stops at the same place, send this message to Legan support.")
    }
    return 1
  } finally {
    $code = $null
    if ($Tmp -and (Test-Path -LiteralPath $Tmp)) { RemovePath $Tmp }
  }
}

$global:LASTEXITCODE = [int](Invoke-LeganSetup @args | Select-Object -Last 1)
