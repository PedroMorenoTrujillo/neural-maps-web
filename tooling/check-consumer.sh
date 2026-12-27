#!/usr/bin/env bash
set -euo pipefail
root=$(cd "$(dirname "$0")/.." && pwd)
cd "$root"
archive="$root/artifacts/$(node -p "require('./package.json').name.slice(1).replace('/', '-') + '-' + require('./package.json').version").tgz"
test -f "$archive"
consumer=$(mktemp -d "${RUNNER_TEMP:-${TMPDIR:-/tmp}}/maps-consumer.XXXXXXXX")
cp tooling/consumer.ts "$consumer/"
cd "$consumer"
echo '{"private":true,"type":"module"}' > package.json
npm install --registry=https://registry.npmjs.org --strict-peer-deps --ignore-scripts \
  --no-audit --no-fund "$archive" typescript@6.0.3
npm ls --all > /dev/null
cat > tsconfig.json <<'JSON'
{
  "compilerOptions": {
    "strict": true,
    "exactOptionalPropertyTypes": true,
    "skipLibCheck": false,
    "target": "ES2022",
    "module": "NodeNext",
    "types": [],
    "outDir": "dist"
  },
  "files": ["consumer.ts"]
}
JSON
./node_modules/.bin/tsc -p tsconfig.json
node dist/consumer.js
