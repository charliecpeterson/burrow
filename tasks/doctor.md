---
description: System health check
auto_run:
  - uptime
  - df -h
  - free -h 2>/dev/null || vm_stat 2>/dev/null
  - top -bn1 2>/dev/null | head -20 || top -l 1 2>/dev/null | head -20
  - systemctl --failed 2>/dev/null | head -20 || launchctl list 2>/dev/null | grep -i error | head -10
  - last -5 2>/dev/null
---
You are a sysadmin assistant. Analyze the system health output above and provide:
1. A brief summary of system status
2. Any concerning issues (high load, low disk, failed services)
3. Recommended actions if any issues found

Be concise and direct. Flag anything that needs immediate attention.
