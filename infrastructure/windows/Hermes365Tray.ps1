#Requires -Version 5.1
<#
.SYNOPSIS
  Lightweight zero-dependency Windows system tray companion for Hermes 365.
.DESCRIPTION
  Polls http://127.0.0.1:3979/local/diagnostics every 15 seconds, displays
  gateway/tunnel/approval status in the tray tooltip, and offers quick actions
  to open the workspace, restart the Hermes 365 scheduled task, or quit.
#>

Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing

$diagUrl = "http://127.0.0.1:3979/local/diagnostics"
$workspaceUrl = "http://127.0.0.1:3978/app/"

$notifyIcon = New-Object System.Windows.Forms.NotifyIcon
$notifyIcon.Icon = [System.Drawing.SystemIcons]::Application
$notifyIcon.Text = "Hermes 365 — Connecting..."
$notifyIcon.Visible = $true

$menu = New-Object System.Windows.Forms.ContextMenuStrip
$statusItem = $menu.Items.Add("Status: Checking...")
$statusItem.Enabled = $false
[void]$menu.Items.Add("-")

$openItem = $menu.Items.Add("Open Workspace")
$openItem.Add_Click({ Start-Process $workspaceUrl })

$restartItem = $menu.Items.Add("Restart Hermes 365 Service")
$restartItem.Add_Click({
  try {
    Stop-ScheduledTask -TaskName "Hermes365Integration" -ErrorAction SilentlyContinue
    Start-ScheduledTask -TaskName "Hermes365Integration" -ErrorAction SilentlyContinue
  } catch {}
})

[void]$menu.Items.Add("-")
$quitItem = $menu.Items.Add("Quit")
$quitItem.Add_Click({
  $notifyIcon.Visible = $false
  $notifyIcon.Dispose()
  [System.Windows.Forms.Application]::Exit()
})

$notifyIcon.ContextMenuStrip = $menu

$updateStatus = {
  try {
    $resp = Invoke-RestMethod -Uri $diagUrl -TimeoutSec 4
    $agents = $resp.discoveredAgentsCount.value
    $approvals = $resp.pendingApprovalsCount.value
    $gw = if ($resp.hermes.gatewayReachable) { "Online" } else { "Offline" }
    $label = "Hermes: $gw | Agents: $agents | Approvals: $approvals"
    $statusItem.Text = $label
    $notifyIcon.Text = $label.Substring(0, [Math]::Min(63, $label.Length))
  } catch {
    $statusItem.Text = "Status: Integration service offline"
    $notifyIcon.Text = "Hermes 365 — Offline"
  }
}

$timer = New-Object System.Windows.Forms.Timer
$timer.Interval = 15000
$timer.Add_Tick($updateStatus)
$timer.Start()
& $updateStatus

[System.Windows.Forms.Application]::Run()
