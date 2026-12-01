#!/usr/bin/env bash
set -euo pipefail

# Run only on the hosted CI runner. No real credentials, exposed ports or host DB.
[[ "${GITHUB_ACTIONS:-}" == true ]] || { echo "Run this script in GitHub Actions."; exit 1; }
prefix="nstp-ci-${GITHUB_RUN_ID:?}-${GITHUB_RUN_ATTEMPT:?}"
network="$prefix-net"
db="$prefix-db"
redis="$prefix-redis"
backend="$prefix-backend"
frontend="$prefix-frontend"
database_url='postgresql://ci:synthetic-ci-password@postgres:5432/nstp_ci_test'

cleanup() {
  status=$?
  if [[ "$status" != 0 ]]; then
    for name in "$db" "$redis" "$backend" "$frontend"; do
      docker logs --tail 80 "$name" 2>/dev/null || true
    done
  fi
  docker rm -fv "$frontend" "$backend" "$redis" "$db" >/dev/null 2>&1 || true
  docker network rm "$network" >/dev/null 2>&1 || true
  exit "$status"
}
trap cleanup EXIT

wait_for() {
  for attempt in {1..30}; do
    if "$@" >/dev/null 2>&1; then return 0; fi
    sleep 2
  done
  echo "Timed out: $*" >&2
  return 1
}

docker network create --internal "$network"
docker run -d --name "$db" --network "$network" --network-alias postgres \
  -e POSTGRES_USER=ci -e POSTGRES_PASSWORD=synthetic-ci-password \
  -e POSTGRES_DB=nstp_ci_test postgres:16-alpine
wait_for docker exec "$db" pg_isready -h 127.0.0.1 -U ci -d nstp_ci_test

# Exercise the same gated migration command used for deployment, on test data only.
docker run --rm --network "$network" \
  -e DATABASE_URL="$database_url" -e DIRECT_URL="$database_url" \
  nstp-backend:ci npm run migrate:deploy

# Test-only REST stand-in. It exercises the adapter contract, not real Upstash.
docker run -d --name "$redis" --network "$network" --network-alias redis \
  --entrypoint node nstp-backend:ci -e '
    require("node:http").createServer(async (req, res) => {
      res.setHeader("Content-Type", "application/json");
      if (req.headers.authorization !== "Bearer synthetic-ci-token") {
        res.writeHead(401).end(JSON.stringify({error:"Unauthorized"})); return;
      }
      if (req.method === "GET" && req.url === "/ping") {
        res.end(JSON.stringify({result:"PONG"})); return;
      }
      if (req.method === "POST" && req.url === "/pipeline") {
        try {
          const chunks = [];
          for await (const chunk of req) chunks.push(chunk);
          const commands = JSON.parse(Buffer.concat(chunks).toString());
          const [inc, expire, ttl] = commands;
          if (commands.length !== 3 || inc[0] !== "INCR" || expire[0] !== "PEXPIRE" ||
              ttl[0] !== "PTTL" || expire[3] !== "NX" || inc[1] !== expire[1] ||
              inc[1] !== ttl[1] || !Number.isSafeInteger(Number(expire[2]))) throw Error("Invalid pipeline");
          res.end(JSON.stringify([{result:1},{result:1},{result:Number(expire[2])}]));
        } catch {
          res.writeHead(400).end(JSON.stringify({error:"Invalid pipeline"}));
        }
        return;
      }
      res.writeHead(404).end(JSON.stringify({error:"Not found"}));
    }).listen(80,"0.0.0.0");
  '

docker run -d --name "$backend" --network "$network" --network-alias backend \
  -e NODE_ENV=production -e PORT=5000 \
  -e DATABASE_URL="$database_url" -e DIRECT_URL="$database_url" \
  -e JWT_SECRET=synthetic-ci-only-secret-not-for-production \
  -e CORS_ORIGIN=https://app.example.test -e COOKIE_SAME_SITE=lax \
  -e TRUST_PROXY_HOPS=1 -e UPSTASH_REDIS_REST_URL=http://redis \
  -e UPSTASH_REDIS_REST_TOKEN=synthetic-ci-token nstp-backend:ci

ready='fetch("http://127.0.0.1:5000/health").then(async r => { const b=await r.json(); require("node:assert/strict").ok(r.status===200 && b.ok===true && b.database.ready===true && b.rateLimit.ready===true); }).catch(e=>{console.error(e);process.exitCode=1;})'
wait_for docker exec "$backend" node -e "$ready"
echo "PASS backend readiness with disposable PostgreSQL and REST fixture"

docker run -d --name "$frontend" --network "$network" --network-alias frontend nstp-frontend:ci
wait_for docker exec "$backend" node -e '
  fetch("http://frontend/").then(async r=>{
    require("node:assert/strict").ok(r.ok && (await r.text()).includes("id=\"root\""));
  }).catch(e=>{console.error(e);process.exitCode=1;})'
docker exec "$backend" node -e '
  const assert=require("node:assert/strict");
  (async()=>{
    const spa=await fetch("http://frontend/ci-smoke-route");
    assert.ok(spa.ok && (await spa.text()).includes("id=\"root\""));
    const auth=await fetch("http://frontend/api/auth/status");
    assert.equal(auth.status,200);
    assert.equal((await auth.json()).success,true);
    const protectedRoute=await fetch("http://frontend/api/auth/me");
    assert.equal(protectedRoute.status,401);
    const limited=await fetch("http://frontend/api/nstp/ci-smoke-probe");
    assert.equal(limited.status,404);
    assert.equal(limited.headers.get("x-ratelimit-limit"),"300");
  })().catch(e=>{console.error(e);process.exitCode=1;})'
echo "PASS frontend SPA, reverse proxy, authentication guard and limiter contract"

# A dependency outage must not look healthy or bypass protection.
docker stop "$redis" >/dev/null
docker exec "$backend" node -e '
  const assert=require("node:assert/strict");
  (async()=>{
    const readiness=await fetch("http://127.0.0.1:5000/health");
    assert.equal(readiness.status,503);
    assert.equal((await readiness.json()).rateLimit.ready,false);
    assert.equal((await fetch("http://127.0.0.1:5000/live")).status,200);
    assert.equal((await fetch("http://frontend/api/nstp/ci-smoke-probe")).status,503);
  })().catch(e=>{console.error(e);process.exitCode=1;})'
docker start "$redis" >/dev/null
wait_for docker exec "$backend" node -e "$ready"
echo "PASS fail-closed Redis outage and recovery"
