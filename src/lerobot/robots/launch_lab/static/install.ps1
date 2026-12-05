# LeRobot Launch Lab -- native Windows installer (no WSL).
#
# Run in PowerShell with:
#   irm https://pearllelab.web.app/install.ps1 | iex
#
# What this does:
#   1. Installs `uv` (Python package/version manager) if it's not already present.
#   2. Clones (or updates) the app into $HOME\lerobot-launch-lab.
#   3. Installs dependencies (pulling in pywinpty, the Windows PTY backend, instead
#      of the POSIX-only ptyprocess).
#   4. Adds the `PearllerobotApp` command, which opens Launch Lab from any terminal
#      without reinstalling anything, and starts it.
#
# Runs everything as your normal user -- no elevation needed for install/run.
# Individual quest steps (git-lfs, ffmpeg) use winget, which may show its own
# UAC prompt if a machine-wide install needs it; that's winget's prompt, not this
# script's.
#
# Uses a function + `return` instead of top-level `exit`: this script runs via `iex`
# inside your own PowerShell session, so a bare `exit` would close that whole window
# instead of just stopping the install.

# Puts `$Dir` at the front of the user's PATH (for new terminals) and of this session's.
function Add-LaunchLabToPath([string]$Dir, [string]$KeyPath = "HKCU:\Environment") {
    $key = Get-Item -Path $KeyPath
    # Read the raw value: entries like %USERPROFILE%\bin must stay unexpanded.
    $raw = $key.GetValue("Path", "", "DoNotExpandEnvironmentNames")
    $entries = @($raw -split ";" | Where-Object { $_ })
    $expanded = @($entries | ForEach-Object { [Environment]::ExpandEnvironmentVariables($_).TrimEnd("\") })
    if ($expanded -notcontains $Dir.TrimEnd("\")) {
        Set-ItemProperty -Path $KeyPath -Name "Path" -Value ((@($Dir) + $entries) -join ";") -Type ExpandString
        # Writing the registry doesn't tell Explorer; setting a user variable through
        # .NET does, so terminals opened from now on see the new PATH.
        $probe = "LaunchLabPathRefresh"
        [Environment]::SetEnvironmentVariable($probe, "1", "User")
        [Environment]::SetEnvironmentVariable($probe, [NullString]::Value, "User")
    }
    if ((($env:Path -split ";") | ForEach-Object { $_.TrimEnd("\") }) -notcontains $Dir.TrimEnd("\")) {
        $env:Path = "$Dir;$env:Path"
    }
}

# Writes the `PearllerobotApp` command (a .cmd, so PowerShell's script execution
# policy doesn't block it, and cmd.exe runs it too) and returns its path.
function Install-LaunchLabCommand([string]$InstallDir) {
    $binDir = "$env:USERPROFILE\.local\bin"
    New-Item -ItemType Directory -Force -Path $binDir | Out-Null
    # The default location is written as %USERPROFILE%\... so the file stays plain
    # ASCII whatever the user's name is.
    $labDir = if ($InstallDir.TrimEnd("\") -eq "$env:USERPROFILE\lerobot-launch-lab") { "%USERPROFILE%\lerobot-launch-lab" } else { $InstallDir.TrimEnd("\") }
    $lines = @(
        "@echo off"
        "rem PearllerobotApp: opens Launch Lab. Written by https://pearllelab.web.app/install.ps1,"
        "rem which is also how to update it."
        "setlocal"
        "set `"LAB_DIR=$labDir`""
        "if exist `"%LAB_DIR%\.venv\Scripts\python.exe`" goto installed"
        "echo Launch Lab is not installed in `"%LAB_DIR%`". Install it from PowerShell with:"
        "echo   irm https://pearllelab.web.app/install.ps1 ^| iex"
        "exit /b 1"
        ":installed"
        "set `"PATH=%USERPROFILE%\.local\bin;%PATH%`""
        "where uv >nul 2>nul || (echo uv is missing. Reinstall from PowerShell with: irm https://pearllelab.web.app/install.ps1 ^| iex & exit /b 1)"
        "cd /d `"%LAB_DIR%`""
        "set LAUNCH_LAB_OPEN_BROWSER=1"
        # --no-sync: open what's installed, offline and without touching the venv.
        # `python -m` rather than the generated lerobot-launch-lab.exe: Windows locks a
        # running .exe, and the in-app Install step regenerates that wrapper.
        "uv run --no-sync python -m lerobot.robots.launch_lab.main %*"
    )
    $launcher = Join-Path $binDir "PearllerobotApp.cmd"
    # cmd.exe reads .cmd files in the OEM code page.
    Set-Content -Path $launcher -Value $lines -Encoding Oem
    Add-LaunchLabToPath $binDir
    return $launcher
}

# Clones the app into $InstallDir, or updates the install already there, from $RepoUrl.
# Returns $false, after saying why, when git fails.
function Sync-LaunchLabSource([string]$InstallDir, [string]$RepoUrl) {
    # The repo's only Git LFS files are test fixtures the app never reads. Skipping them
    # keeps the download small, and a clone doesn't fail when their storage can't be reached.
    $lfsBefore = $env:GIT_LFS_SKIP_SMUDGE
    $env:GIT_LFS_SKIP_SMUDGE = "1"
    try {
        if (Test-Path "$InstallDir\.git") {
            Write-Host "-- Updating existing install at $InstallDir..."
            # Installs made before the app moved to this repository still point at the old one.
            git -C $InstallDir remote set-url origin $RepoUrl
            # `uv sync` may rewrite uv.lock in place; that local copy must not block the update.
            git -C $InstallDir diff --quiet -- uv.lock
            if ($LASTEXITCODE -ne 0) { git -C $InstallDir checkout -- uv.lock }
            git -C $InstallDir pull --ff-only | Out-Host
            if ($LASTEXITCODE -ne 0) {
                Write-Host "Couldn't update $InstallDir (git's message is above). Nothing was changed."
                return $false
            }
        } else {
            Write-Host "-- Cloning into $InstallDir..."
            git clone --depth 1 $RepoUrl $InstallDir | Out-Host
            if ($LASTEXITCODE -ne 0) {
                Write-Host "Couldn't download Launch Lab (git's message is above). Check your internet connection and run this again."
                return $false
            }
        }
        return $true
    } finally {
        $env:GIT_LFS_SKIP_SMUDGE = $lfsBefore
    }
}

function Install-LaunchLab {
    $ErrorActionPreference = "Stop"

    # The stock "Windows PowerShell" 5.1 that ships on every Windows 10/11 install
    # sometimes defaults to TLS 1.0/1.1 for outbound HTTPS, which Firebase Hosting and
    # astral.sh (both TLS 1.2+ only) reject -- this shows up as a confusing
    # "Could not create SSL/TLS secure channel" error that has nothing to do with the
    # actual PowerShell *version* despite how it's commonly described online. Force
    # TLS 1.2 explicitly rather than relying on the OS default.
    try {
        [Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12
    } catch {
        Write-Host "Couldn't enable TLS 1.2 ($_). If downloads below fail with an SSL/TLS error, install PowerShell 7+ (https://aka.ms/powershell) and re-run this from there."
    }

    $repoUrl = "https://github.com/Pearl-Labs-Uganda/PearllerobotApp.git"
    $installDir = if ($env:LAUNCH_LAB_INSTALL_DIR) { $env:LAUNCH_LAB_INSTALL_DIR } else { "$HOME\lerobot-launch-lab" }

    Write-Host "== LeRobot Launch Lab installer (Windows) =="

    if (-not (Get-Command git -ErrorAction SilentlyContinue)) {
        Write-Host "git is required but wasn't found. Install it from https://git-scm.com/download/win, then re-run this command."
        return
    }

    # Windows locks the files of a running program, so updating under a running
    # Launch Lab fails partway through `uv sync` and leaves a half-updated install.
    $venv = "$installDir\.venv\"
    $running = @(Get-CimInstance Win32_Process -ErrorAction SilentlyContinue | Where-Object {
        ($_.ExecutablePath -and $_.ExecutablePath.StartsWith($venv, [StringComparison]::OrdinalIgnoreCase)) -or
        ($_.CommandLine -match "lerobot\.robots\.launch_lab\.main")
    })
    if ($running.Count -gt 0) {
        Write-Host "Launch Lab is running (process $($running.ProcessId -join ', ')), so it can't be updated right now."
        Write-Host "Close the window it runs in (or press Ctrl+C there), then run this command again."
        return
    }

    if (-not (Get-Command uv -ErrorAction SilentlyContinue)) {
        Write-Host "-- Installing uv (Python package manager)..."
        irm https://astral.sh/uv/install.ps1 | iex
        # The installer updates PATH for new sessions, but this one needs it now too.
        $uvBin = "$HOME\.local\bin"
        if (Test-Path $uvBin) { $env:Path = "$uvBin;$env:Path" }
    }

    if (-not (Sync-LaunchLabSource $installDir $repoUrl)) { return }

    Set-Location $installDir

    Write-Host "-- Installing dependencies (first run downloads a few GB -- torch, opencv, etc. Grab a coffee.)"
    # feetech: the SO-101 motor SDK. core_scripts: datasets, cameras, recording.
    # training: accelerate + wandb for the Train page.
    uv sync --quiet --extra feetech --extra core_scripts --extra training
    if ($LASTEXITCODE -ne 0) {
        Write-Host "Installing dependencies failed (uv's message is above). Run this command again to retry."
        return
    }

    $launcher = Install-LaunchLabCommand $installDir

    Write-Host ""
    Write-Host "Installed. From now on, open Launch Lab by typing  PearllerobotApp  in any terminal."
    Write-Host ""
    Write-Host "-- Starting Launch Lab..."
    & $launcher
}

Install-LaunchLab
