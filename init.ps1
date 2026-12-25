$ErrorActionPreference = 'Stop'
if (Test-Path .env) { throw "Existing .env preserved" }
$names = 'DB_ADMIN','APP_PASSWORD','WORKER_PASSWORD','PARTNER_KEY','WORKER_KEY','DEMO_PASSWORD'
$lines = foreach ($name in $names) {
    $name + '=' + [Convert]::ToHexString([Security.Cryptography.RandomNumberGenerator]::GetBytes(32))
}
[IO.File]::WriteAllLines((Join-Path $PWD '.env'), $lines)
