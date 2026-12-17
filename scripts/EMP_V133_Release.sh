#!/usr/bin/env bash
set -Eeuo pipefail
umask 077
svc=analytics_crm-frontend-staging
old=emp-crm-marketing:broreview-1797505570-v132-rate-visibility
oldid=sha256:2324a5b97c7b2c53ba5378fc8ed0be30fcf0ee0ddeb59b77274716d9cbce7add
work=/root/emp-v133.8vcFBgsr
cd "$work/source"
exec 9>"$work/release.lock"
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

out=$(mktemp -d "$work/release.XXXXXXXX")
envfile=$(mktemp /dev/shm/v133.XXXXXXXX)
tag="emp-crm-marketing:v133-$(date +%s)"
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
     echo "Restoring V132"
     docker service update --no-resolve-image --detach=false --image "$old" "$svc" >"$out/restore.log" 2>&1 && echo "V132 restore command completed" || echo "RESTORE FAILED - inspect service"
   fi
   echo "Current service: $(current)"
   if [[ -s "$out/oid" && "$(current)" = "$old" && "$(docker inspect -f '{{.Image}}' "$(running)")" = "$oldid" ]]; then
     oid=$(cat "$out/oid")
     if [[ "$oid" =~ ^[0-9]+$ ]]; then
       echo "BEGIN; SET LOCAL lock_timeout='3s'; DO \$\$ BEGIN IF to_regprocedure('public.crm_published_brochures(uuid)')::oid=$oid THEN DROP FUNCTION public.crm_published_brochures(uuid); END IF; END \$\$; NOTIFY pgrst,'reload schema'; COMMIT;" | db
     fi
   fi
   echo "Listing function present: $(echo "select to_regprocedure('public.crm_published_brochures(uuid)') is not null" | db)"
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
for(const m of ['crm_published_brochures','Published Itinerary Brochures','Saved Brochure Rate','unverified_pricing_basis','https://crm-api.enchantingmp.com']){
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
sql=supabase/migrations/20261217235900_crm_published_brochures.sql
{
 echo "SET lock_timeout='3s'; SET statement_timeout='25s';"
 sed -e 's/^create or replace function/create function/' -e '/^commit;/d' "$sql"
 cat <<'SQL'
DO $check$
BEGIN
 IF has_function_privilege('anon','public.crm_published_brochures(uuid)','execute')
 OR NOT has_function_privilege('authenticated','public.crm_published_brochures(uuid)','execute') THEN
 RAISE EXCEPTION 'Unexpected permissions';
 END IF;
 BEGIN
  PERFORM public.crm_published_brochures(NULL);
  RAISE EXCEPTION 'Unauthenticated call passed';
 EXCEPTION WHEN insufficient_privilege THEN
  IF SQLERRM <> 'Active employee required' THEN RAISE; END IF;
 END;
 IF (select count(*) from (select p.id from public.portal_packages p
 join public.portal_package_prices r on r.package_id=p.id and r.programme_id=p.programme_id and r.brochure_version_id=p.brochure_version_id
 where p.publication_state='published' and p.slug in ('exidr01','exidr02')
 group by p.id having count(*)=case when p.slug='exidr01' then 276 else 288 end) q)<>2 THEN
 RAISE EXCEPTION 'Package counts changed';
 END IF;
END
$check$;
commit;
SQL
} | db
echo "select to_regprocedure('public.crm_published_brochures(uuid)')::oid;" | db >"$out/oid"
echo "RPC installed. Package counts checked."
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
echo "V133 service HTTP passed. Verify employee login in Programme-wise Brochures. Backup $out"
