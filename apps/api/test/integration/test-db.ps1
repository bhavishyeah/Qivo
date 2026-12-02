# Throwaway local Postgres cluster for the integration suite (port 54329).
# Usage: powershell -File test-db.ps1 start|stop
# Prints the TEST_DATABASE_URL to use. Data lives in the OS temp dir.
param([Parameter(Mandatory = $true)][ValidateSet("start", "stop")][string]$Action)
$ErrorActionPreference = "Stop"
$port = 54329
$dir = Join-Path $env:TEMP "qivo-test-pg"
$url = "postgresql://postgres@127.0.0.1:$port/postgres"
if ($Action -eq "stop") {
  if (Test-Path $dir) { pg_ctl -D $dir stop -m fast 2>&1 | Out-Null }
  Remove-Item $dir -Recurse -Force -ErrorAction SilentlyContinue
  Write-Output "stopped"
  exit 0
}
if (-not (Test-Path (Join-Path $dir "PG_VERSION"))) {
  initdb -D $dir -U postgres --auth=trust --encoding=UTF8 2>&1 | Out-Null
}
pg_ctl -D $dir -o "-p $port -c listen_addresses=127.0.0.1 -c fsync=off" -l (Join-Path $dir "log.txt") -w start 2>&1 | Out-Null
Write-Output "TEST_DATABASE_URL=$url"
