$ErrorActionPreference = 'Stop'
$archive = [IO.Path]::GetTempFileName()
try {
  git -c core.autocrlf=false -c core.eol=lf archive --format=tar.gz --output=$archive FETCH_HEAD -- src/components/brochures/PublishedItineraryLibrary.tsx src/lib/published-catalogue.ts scripts/test-published-catalogue.mjs supabase/migrations/20261218010000_crm_brochure_actions.sql
  if ($LASTEXITCODE -ne 0) { throw 'Cannot export V134 files' }
  $packed = [Convert]::ToBase64String([IO.File]::ReadAllBytes($archive))
} finally { Remove-Item -LiteralPath $archive }
$script = @'
#!/usr/bin/env bash
set -Eeuo pipefail
umask 077
svc=analytics_crm-frontend-staging
old=emp-crm-marketing:v133-1797532608
oldid=$(docker image inspect -f '{{.Id}}' "$old")
work=/root/emp-v133.8vcFBgsr
base=$work/source
work=$(mktemp -d /root/emp-v134.XXXXXXXX)
cp -a "$base" "$work/source"
cd "$work/source"
exec 9>"/root/emp-v133.8vcFBgsr/release.lock"
flock -n 9
current(){ docker service inspect "$svc" -f '{{.Spec.TaskTemplate.ContainerSpec.Image}}'; }
running(){ docker ps -q --filter "label=com.docker.swarm.service.name=$svc"; }
db(){ docker exec -i enchanting-crm-staging-db psql -X -qAt -U supabase_admin -d crm_migration_test -v ON_ERROR_STOP=1; }
test "$(current)" = "$old"
test "$(docker inspect -f '{{.Image}}' "$(running)")" = "$oldid"
test "$(docker image inspect -f '{{.Id}}' "$old")" = "$oldid"
test "$(docker info --format '{{.Swarm.Nodes}}')" = 1
cmp Dockerfile.emp-63c87a0 /opt/emp-crm-deploy-63c87a0/source/Dockerfile.emp-63c87a0
grep -q 'id=build_env' Dockerfile.emp-63c87a0
test "$(git hash-object --no-filters src/components/quotation/steps/StepHotels.tsx)" = a3245c93ba61c0879cc7be9fd5acaa569a2756d6
python3 - <<'VERIFY'
import hashlib,pathlib
def blob(b):
    return hashlib.sha1(b'blob '+str(len(b)).encode()+b'\0'+b).hexdigest()
for path, expected in [["supabase/migrations/20261217235900_crm_published_brochures.sql","7452ab9ed1a87f8f28de502fca49c7863f06d36c"],["src/lib/published-catalogue.ts","0a580fc8bfdb0fe2a6b3c3eede37cba475294b16"],["src/lib/itineraries-store.ts","eb46968a176a193403519695de39ee5f38f407d0"],["src/components/brochures/PublishedItineraryLibrary.tsx","7a7a1ba952f9033635af9cb1ccbeb2992c8b92e2"],["scripts/test-published-catalogue.mjs","32dd054f97e7cc9cf8ea621c36dd37a9a920a9e9"]]:
    p=pathlib.Path(path)
    data=p.read_bytes()
    if blob(data)!=expected:
        fixed=data.replace(b'\r\n',b'\n')
        if blob(fixed)!=expected:
            raise SystemExit(f'STOP {path} actual={blob(data)} expected={expected}')
        p.write_bytes(fixed)
        print('CRLF normalized:',path)
    assert blob(p.read_bytes())==expected
print('PASS: all five Git blobs verified')
VERIFY

base64 -d <<'ARCHIVE' | tar -xzf - -- src/components/brochures/PublishedItineraryLibrary.tsx src/lib/published-catalogue.ts scripts/test-published-catalogue.mjs supabase/migrations/20261218010000_crm_brochure_actions.sql
__FILES__
ARCHIVE
test "$(git hash-object --no-filters src/components/brochures/PublishedItineraryLibrary.tsx)" = 6d0544d6b9fc37fed657a1cea237bbdbea84db5e
test "$(git hash-object --no-filters src/lib/published-catalogue.ts)" = e8db1bbf22e4331decf5c28e00026ae460d72e2f
test "$(git hash-object --no-filters scripts/test-published-catalogue.mjs)" = aed4e06d0170ffe7d1f7ae370b4f78c85b1fee87
test "$(git hash-object --no-filters supabase/migrations/20261218010000_crm_brochure_actions.sql)" = 6a40e9f17996aff1833789dbdb104bd75d780ed4
echo "V134 input hashes passed"
out=$(mktemp -d "$work/release.XXXXXXXX")
envfile=$(mktemp /dev/shm/v133.XXXXXXXX)
tag="emp-crm-marketing:v134-$(date +%s)"
smoke=
switched=0
stage=config
cleanup(){
 rc=$?
 trap - EXIT
 set +e
 rm -f "$envfile"
 if [[ -n "$smoke" ]]; then docker rm -f "$smoke" >/dev/null 2>&1; fi
 if ((rc)); then
   echo "STOP at $stage. Evidence: $out"
   if ((switched)) && [[ "$(current)" = "$tag" ]]; then
     echo "Restoring V133"
     docker service update --no-resolve-image --detach=false --image "$old" "$svc" >"$out/restore.log" 2>&1 && echo "V133 restore command completed" || echo "RESTORE FAILED - inspect service"
   fi
   echo "Current service: $(current)"
   echo "Database extension retained if already committed. No package status changed by installer."
 fi
 exit "$rc"
}
trap cleanup EXIT
trap 'exit 130' INT TERM HUP
python3 - "$svc" "$envfile" <<'PY'
import json,subprocess,sys,re,shlex,base64
s=json.loads(subprocess.check_output(['docker','service','inspect',sys.argv[1]]))[0]
env=dict(x.split('=',1) for x in s['Spec']['TaskTemplate']['ContainerSpec']['Env'] if '=' in x and x.startswith('VITE_'))
if env.get('VITE_APP_ENVIRONMENT')!='production' or env.get('VITE_SUPABASE_URL','').rstrip('/')!='https://crm-api.enchantingmp.com':sys.exit('STOP: API mismatch')
key=env.get('VITE_SUPABASE_PUBLISHABLE_KEY','') or env.get('VITE_SUPABASE_ANON_KEY','')
if key.startswith('eyJ'):
 part=key.split('.')[1]
 if json.loads(base64.urlsafe_b64decode(part+'==='))['role']!='anon':sys.exit('STOP: expected anon key')
elif not key.startswith('sb_publishable_'):sys.exit('STOP: public client key absent or unsupported')
env['VITE_SUPABASE_PUBLISHABLE_KEY']=key
with open(sys.argv[2],'w') as f:
 for k,val in env.items():
  if not re.fullmatch('VITE_[A-Z0-9_]+',k) or re.search('PASSWORD|SECRET|SERVICE_ROLE|PRIVATE|TOKEN',k) or val.startswith('sb_secret_') or '\n' in val:sys.exit('STOP: unexpected client setting')
  print(k+'='+shlex.quote(val),file=f)
print('Public build config verified')
PY
stage=build
echo "Building $tag"
if ! DOCKER_BUILDKIT=1 docker build --secret "id=build_env,src=$envfile" -f Dockerfile.emp-63c87a0 -t "$tag" . </dev/null >"$out/build.log" 2>&1; then
 python3 - "$out/build.log" <<'PY'
import re,sys
for line in open(sys.argv[1],errors='replace'):
 if re.search(r'error|failed|not found|not exported|cannot resolve|unexpected',line,re.I):
  if re.search(r'password|token|publishable|://|VITE_|_KEY|Authorization',line,re.I):continue
  print(re.sub(r'[\w.-]{28,}','[redacted]',line[:180]).strip())
PY
 exit 1
fi
rm -f "$envfile"
stage=tests
docker run --rm --network none -v "$PWD:/verify:ro" -w /verify --entrypoint node "$tag" --experimental-strip-types scripts/test-published-catalogue.mjs
docker run --rm --network none --entrypoint node -i "$tag" <<'JS'
const fs=require('fs'), dir='/app/.output/public/assets/';
const files=fs.readdirSync(dir).filter(n=>n.endsWith('.js')).map(n=>fs.readFileSync(dir+n,'utf8'));
for(const m of ['crm_manageable_brochures','crm_change_brochure','Selling price per person','Unpublish','Saved Brochure Rate','unverified_pricing_basis','https://crm-api.enchantingmp.com']){
 if(!files.some(x=>x.includes(m)))throw Error('Missing '+m)
}
if(files.some(x=>/&&targetStep!==/.test(x)))throw Error('Step 3 regression');
console.log('Bundle markers passed')
JS
smoke=$(docker run -d --network none "$tag")
probe(){
 docker exec "$1" node -e 'fetch("http://127.0.0.1:3000/brochures",{redirect:"manual",signal:AbortSignal.timeout(8000)}).then(async r=>{let b=await r.text();process.exit((r.status===200&&b.length>100)||[301,302,303,307,308].includes(r.status)?0:1)}).catch(()=>process.exit(1))'
}
for i in {1..20}; do if probe "$smoke"; then break; fi; sleep 1; done
probe "$smoke"
docker rm -f "$smoke" >/dev/null
smoke=
echo "Candidate HTTP passed"
stage=backup
test "$(current)" = "$old"
docker image tag "$oldid" "emp-crm-marketing:backup-$(basename "$out" | tr A-Z a-z)"
printf '%s\n' "$old" "$oldid" "$tag" > "$out/images"
docker exec enchanting-crm-staging-db pg_dump -U supabase_admin -d crm_migration_test -Fc -t public.portal_packages -t public.portal_package_prices -t public.portal_package_revisions >"$out/portal.dump"
docker exec -i enchanting-crm-staging-db pg_restore -l <"$out/portal.dump" >"$out/contents"
grep -q 'TABLE DATA public portal_packages' "$out/contents"
stage=database
test "$(current)" = "$old"
db < supabase/migrations/20261218010000_crm_brochure_actions.sql
echo 'V134 management functions installed'
stage=rollout
test "$(current)" = "$old"
switched=1
timeout 240 docker service update --no-resolve-image --detach=false --image "$tag" "$svc" >"$out/update.log" 2>&1
stage=health
test "$(current)" = "$tag"
test "$(docker inspect -f '{{.Image}}' "$(running)")" = "$(docker image inspect -f '{{.Id}}' "$tag")"
probe "$(running)"
sleep 8
probe "$(running)"
echo "V134 service HTTP passed. Verify employee login in Programme-wise Brochures. Backup $out"

'@
$payload = [Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes($script.Replace('__FILES__',$packed).Replace("`r","")))
$payload | ssh -T root@82.112.234.99 "tr -d '\r\n' | base64 -d | bash"
if ($LASTEXITCODE -ne 0) { throw 'V134 release stopped. Review output.' }
