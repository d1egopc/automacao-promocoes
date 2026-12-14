param(
 [Parameter(Mandatory=$true)][ValidateSet('captures','events','jobs','reasons','imports','offers','work','queue','acks','trace','health','stats','service-logs','releases','config','auto-clean-receipts','operation-result')][string]$Action,
 [Parameter(Mandatory=$true)][ValidatePattern('^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,79}$')][string]$Workspace,
 [Parameter(Mandatory=$true)][DateTimeOffset]$From,
 [Parameter(Mandatory=$true)][DateTimeOffset]$To,
 [ValidateRange(1,200)][int]$Limit=50,
 [ValidatePattern('^[1-9][0-9]{0,18}$')][string]$Cursor
)
$ErrorActionPreference='Stop'
if($To -le $From -or ($To-$From).TotalHours -gt 24){throw 'invalid_read_interval'}
$auditKey=Join-Path $env:USERPROFILE 'Documents\Codex\2026-11-11\voce-me-entregou-a-auditoria-parceiro\maintenance-v1-activation-669c95a\private-identities\audit_ed25519'
$fp=& ssh-keygen.exe -lf ($auditKey+'.pub')
if($LASTEXITCODE -ne 0 -or !$fp.Contains('SHA256:Mjs+fqZu6wOf2biKpZ1pACB5Dg4+WvzUDvp1gRc32lw')){throw 'audit_key_fingerprint_mismatch'}
$fromUtc=$From.UtcDateTime.ToString('yyyy-MM-ddTHH:mm:ssZ')
$toUtc=$To.UtcDateTime.ToString('yyyy-MM-ddTHH:mm:ssZ')
$command="v2 $Action $Workspace $fromUtc $toUtc $Limit"
if($Cursor){$command+=' '+$Cursor}
& ssh.exe -T -i $auditKey -o IdentitiesOnly=yes -o BatchMode=yes -o StrictHostKeyChecking=yes -o ConnectTimeout=10 optimus-audit@2.25.124.96 $command
if($LASTEXITCODE -ne 0){throw "audit_v2_unavailable_exit_$LASTEXITCODE"}
