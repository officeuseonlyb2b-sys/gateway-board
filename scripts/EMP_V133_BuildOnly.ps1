$ErrorActionPreference = 'Stop'
$commit = '6abbae38f1e98ede3bda464f8e60cdc6badb2641'
$hotel = 'src/components/quotation/steps/StepHotels.tsx'
if ((git hash-object $hotel) -ne 'a3245c93ba61c0879cc7be9fd5acaa569a2756d6') { throw 'Local hotel file changed' }
$archive = [IO.Path]::GetTempFileName()
try {
  git -c core.autocrlf=false -c core.eol=lf archive --format=tar.gz --output=$archive $commit -- supabase/migrations/20261217235900_crm_published_brochures.sql src/lib/published-catalogue.ts src/lib/itineraries-store.ts src/components/brochures/PublishedItineraryLibrary.tsx scripts/test-published-catalogue.mjs
  if ($LASTEXITCODE -ne 0) { throw 'Cannot export reviewed files' }
  $packed = [Convert]::ToBase64String([IO.File]::ReadAllBytes($archive))
} finally { Remove-Item -LiteralPath $archive }
$bytes = [IO.File]::ReadAllBytes((Resolve-Path $hotel).Path)
$rawHash = git hash-object --no-filters $hotel
if ($rawHash -ne 'a3245c93ba61c0879cc7be9fd5acaa569a2756d6') {
  $bytes = [Text.Encoding]::UTF8.GetBytes([Text.Encoding]::UTF8.GetString($bytes).Replace("`r`n","`n"))
}
$script = @'
set -Eeuo pipefail
umask 077
trap 'echo "STOP at line $LINENO. Live service unchanged."' ERR
svc=analytics_crm-frontend-staging
cid=$(docker ps -q --filter "label=com.docker.swarm.service.name=$svc")
test "$(docker inspect -f '{{.Image}}' "$cid")" = 'sha256:2324a5b97c7b2c53ba5378fc8ed0be30fcf0ee0ddeb59b77274716d9cbce7add'
src=/opt/emp-crm-deploy-63c87a0/source
cd "$src"
test "$(git hash-object src/components/brochures/PublishedItineraryLibrary.tsx)" = 5c71daff6daab5bc65ded54d0d301e8b0b8b5316
test "$(git hash-object src/lib/itineraries-store.ts)" = 4d34e2eed65d984cd27b8cade683f232c2298a80
test "$(git hash-object src/components/quotation/steps/StepHotels.tsx)" = 2fcd19a4c30375d90e1133a4974a9dec62cd0a28
test -f Dockerfile.emp-63c87a0
test ! -e src/lib/published-catalogue.ts
test "$(df -Pk /var/lib/docker | awk 'END {print $4}')" -gt 4194304
work=$(mktemp -d /root/emp-v133.XXXXXXXX)
echo "Candidate directory $work"
mkdir "$work/source"
tar --exclude=./node_modules --exclude=./.git --exclude=./.output -cf - . | tar -xf - -C "$work/source"
cd "$work/source"
echo '__ARCHIVE__' | base64 -d | tar -xzf -
base64 -d <<'HOTELDATA' > src/components/quotation/steps/StepHotels.tsx
__HOTEL__
HOTELDATA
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
echo 'Build arguments (names only)'
awk '/^ARG /{split($2,a,"=");print a[1]}' Dockerfile.emp-63c87a0
echo 'Source hotel preview markers'
grep -oE 'Saved Brochure Rate|unverified_pricing_basis' src/components/quotation/steps/StepHotels.tsx | sort | uniq -c || true
echo 'Building isolated candidate. No service update.'
tag="emp-crm-marketing:v133-test-$(date +%s)"
if ! docker build -f Dockerfile.emp-63c87a0 -t "$tag" . </dev/null >"$work/build.log" 2>&1; then
 grep -Eo 'TS[0-9]{4}|ERR_[A-Z_]+|EAI_AGAIN|ENOENT|[A-Za-z0-9_-]+\.tsx?:[0-9]+:[0-9]+' "$work/build.log" | tail -12 || true
 echo "BUILD FAILED. Private log $work/build.log"; exit 1
fi
echo "Candidate $tag"
docker run --rm --network none --entrypoint node -i "$tag" <<'JS'
const fs=require("fs"),p="/app/.output/public/assets/";
const bundles=fs.readdirSync(p).filter(n=>n.endsWith(".js")).map(n=>fs.readFileSync(p+n,"utf8"));
for(const marker of ["crm_published_brochures","Published Itinerary Brochures","Saved Brochure Rate","unverified_pricing_basis","https://crm-api.enchantingmp.com"]){
 const found=bundles.some(s=>s.includes(marker)); console.log(marker,found); if(!found)process.exitCode=1;
}
JS
docker run --rm --network none -v "$work/source:/verify:ro" -w /verify --entrypoint node "$tag" --experimental-strip-types scripts/test-published-catalogue.mjs
echo "CANDIDATE BUILT ONLY. No service or database changes."

'@
$script = $script.Replace('__ARCHIVE__',$packed).Replace('__HOTEL__',[Convert]::ToBase64String($bytes))
$payload = [Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes($script.Replace("`r","")))
$payload | ssh -T root@82.112.234.99 "tr -d '\r\n' | base64 -d | bash"
if ($LASTEXITCODE -ne 0) { throw 'Candidate stopped. Production was not switched.' }
