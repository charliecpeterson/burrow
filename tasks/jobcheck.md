---
description: SLURM job status and health check
auto_run:
  - squeue -u $USER 2>/dev/null || echo "squeue not available"
  - sacct -u $USER --format=JobID,JobName,State,ExitCode,Elapsed -S $(date -d '24 hours ago' +%Y-%m-%dT%H:%M 2>/dev/null || date -v-24H +%Y-%m-%dT%H:%M 2>/dev/null) 2>/dev/null | head -30
  - sinfo 2>/dev/null | head -20
  - quota 2>/dev/null || df -h $HOME 2>/dev/null | tail -1
---
You are an HPC sysadmin assistant. Analyze the SLURM job data above and provide:
1. Summary of current job status (running, pending, recently completed)
2. Any failed jobs with exit codes — what might have caused them
3. Queue wait times or cluster congestion issues
4. Storage/quota warnings if applicable

Be concise. Flag anything that needs attention.
