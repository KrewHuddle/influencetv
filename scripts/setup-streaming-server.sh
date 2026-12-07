#!/bin/bash
# One-time setup of the Influence TV streaming server (linear playout).
# Run on the Mac that holds the deploy key:  bash setup-streaming-server.sh
# Nothing secret is printed: settings are copied server to server.
set -euo pipefail

KEY="$HOME/.ssh/influencetv_deploy"
API="root@165.227.99.43"        # platform server (itvn-api)
STR="root@104.236.210.232"      # streaming server (itvn-streaming)
STR_PRIVATE="10.108.0.6"
SITE="https://app.influencetvnetwork.com"
SSH="ssh -i $KEY -o StrictHostKeyChecking=accept-new -o ConnectTimeout=20"

echo "1/6  Installing streaming software on the new server (about 3 minutes)"
NODE_MAJOR=$($SSH "$API" 'node -v' | sed -E 's/^v([0-9]+).*/\1/')
PNPM_V=$($SSH "$API" 'pnpm -v')
$SSH "$STR" "NODE_MAJOR=$NODE_MAJOR PNPM_V=$PNPM_V bash -s" <<'REMOTE'
set -e
export DEBIAN_FRONTEND=noninteractive
cloud-init status --wait >/dev/null 2>&1 || true
apt-get update -qq
apt-get install -y -qq nginx libnginx-mod-rtmp ffmpeg git curl fontconfig fonts-dejavu-core >/dev/null
if ! command -v node >/dev/null; then
  curl -fsSL "https://deb.nodesource.com/setup_${NODE_MAJOR}.x" | bash - >/dev/null 2>&1
  apt-get install -y -qq nodejs >/dev/null
fi
npm install -g "pnpm@${PNPM_V}" pm2 >/dev/null 2>&1
mkdir -p /var/www/hls && chown -R www-data:www-data /var/www/hls
echo "     ok: node $(node -v), pnpm $(pnpm -v)"
REMOTE

echo "2/6  Copying the code and settings from the platform server"
$SSH "$API" 'tar czf - -C /root --exclude=node_modules --exclude=.next --exclude=dist apex' | $SSH "$STR" 'tar xzf - -C /root'
if $SSH "$API" 'git -C /root/apex remote get-url origin' | grep -q '^git@'; then
  $SSH "$API" 'tar czf - -C /root/.ssh --exclude=authorized_keys .' | $SSH "$STR" 'mkdir -p /root/.ssh && tar xzf - -C /root/.ssh --skip-old-files && chmod 700 /root/.ssh'
fi
echo "     ok"

echo "3/6  Adding the stream address setting on both servers"
for H in "$API" "$STR"; do
  $SSH "$H" "grep -q '^LIVE_HLS_BASE=' /root/apex/.env || echo 'LIVE_HLS_BASE=$SITE' >> /root/apex/.env"
done
echo "     ok"

echo "4/6  Building and starting playout (about 3 minutes)"
$SSH "$STR" 'bash -s' <<'REMOTE'
set -e
cd /root/apex
git pull -q origin main
if ! grep -q LIVE_HLS_BASE packages/api/src/config/env.ts; then
  echo "STOP: the streaming changes are not merged yet. Tell Claude 'merge', then run this again."; exit 1
fi
pnpm install --frozen-lockfile >/dev/null 2>&1
pnpm --filter @apex/shared build >/dev/null
pnpm --filter @apex/api build >/dev/null
cp streaming/nginx.conf /etc/nginx/nginx.conf
cp streaming/apex-create-master.sh streaming/apex-hls-init.sh /usr/local/bin/
chmod +x /usr/local/bin/apex-create-master.sh /usr/local/bin/apex-hls-init.sh
nginx -t 2>&1 | tail -1
systemctl restart nginx
pm2 delete apex-playout >/dev/null 2>&1 || true
pm2 start bash --name apex-playout --cwd /root/apex -- -c "pnpm --filter @apex/api playout" >/dev/null
pm2 save >/dev/null
pm2 startup systemd -u root --hp /root >/dev/null 2>&1 || true
echo "     ok: playout started"
REMOTE

echo "5/6  Pointing the platform at the streaming server"
$SSH "$API" "STR_PRIVATE=$STR_PRIVATE bash -s" <<'REMOTE'
set -e
F=$(grep -RlE 'server_name[^;]*app\.influencetvnetwork\.com' /etc/nginx/sites-enabled /etc/nginx/conf.d 2>/dev/null | head -1)
[ -n "$F" ] || { echo "STOP: could not find the platform's nginx site file."; exit 1; }
F=$(readlink -f "$F"); cp "$F" "/root/nginx-site.before-streaming"
if grep -q 'location /hls' "$F"; then
  # An /hls block already exists: repoint just that block at the new server.
  awk -v ip="$STR_PRIVATE" '/location \/hls/{h=1} h&&/proxy_pass/{sub(/http:\/\/[0-9.]+(:[0-9]+)?/,"http://" ip)} h&&/}/{h=0} {print}' /root/nginx-site.before-streaming > "$F"
elif ! grep -q 'itvn-hls.conf' "$F"; then
  mkdir -p /etc/nginx/snippets
  printf 'location /hls/ {\n    proxy_pass http://%s;\n    proxy_buffering off;\n}\n' "$STR_PRIVATE" > /etc/nginx/snippets/itvn-hls.conf
  sed -i -E '/server_name[^;]*app\.influencetvnetwork\.com[^;]*;/a\    include /etc/nginx/snippets/itvn-hls.conf;' "$F"
fi
if nginx -t >/dev/null 2>&1; then systemctl reload nginx; echo "     ok: nginx updated"
else cp /root/nginx-site.before-streaming "$F"; echo "STOP: nginx rejected the change, so it was undone. Send Claude this message."; exit 1; fi
cd /root/apex && pm2 restart apex-api --update-env >/dev/null && echo "     ok: platform restarted"
REMOTE

echo "6/6  Checking the channels (waiting 40 seconds for them to start)"
sleep 40
$SSH "$STR" 'echo "     channels on air: $(ls /var/www/hls 2>/dev/null | tr "\n" " ")"; echo "     encoders running: $(pgrep -c ffmpeg || true)"; echo "     server load: $(cut -d" " -f1-3 /proc/loadavg) (4 CPUs)"; pm2 logs apex-playout --lines 6 --nostream 2>/dev/null | tail -6 | cut -c1-160'
FIRST=$($SSH "$STR" 'ls /var/www/hls | head -1')
if [ -n "$FIRST" ]; then
  echo "     stream check for $FIRST: HTTP $(curl -s -o /dev/null -w '%{http_code}' "$SITE/hls/$FIRST/master.m3u8")  (200 means it is live)"
fi

if command -v gh >/dev/null; then
  gh secret set DO_STREAMING_DROPLET_IP -R KrewHuddle/influencetv -b "${STR#root@}" >/dev/null && \
  gh variable set STREAMING_DEPLOY_ENABLED -R KrewHuddle/influencetv -b true >/dev/null && \
  echo "     ok: future updates will deploy to the streaming server automatically"
fi
echo "DONE"
