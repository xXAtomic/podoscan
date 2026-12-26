# Publica / actualiza PodoScan en el servidor "crisadones".
#  - podoscan     : nginx (app + proxy de la API) en 127.0.0.1:8791 -> Cloudflare Tunnel
#  - podoscan-pb  : PocketBase (cuentas y fichas), solo accesible dentro de la red docker "podoscan-net"
# Uso: clic derecho > Ejecutar con PowerShell, o:  powershell -File deploy\publicar.ps1
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$files = @('index.html','app.js','kb.js','styles.css','sw.js','manifest.webmanifest')
ssh crisadones 'mkdir -p ~/podoscan/site/icons ~/podoscan/conf ~/podoscan/pb/pb_migrations ~/podoscan/pb/pb_data'
# Cloudflare guarda .js/.css 4 h en el navegador: se marca cada publicación con una versión nueva.
$ver = Get-Date -Format 'yyyyMMddHHmmss'
$tmp = Join-Path $env:TEMP 'podoscan-index.html'
[IO.File]::WriteAllText($tmp, ([IO.File]::ReadAllText((Join-Path $root 'index.html')) -replace '\?v=[0-9a-z]+', "?v=$ver"), (New-Object Text.UTF8Encoding $false))
scp ($files | Where-Object { $_ -ne 'index.html' } | ForEach-Object { Join-Path $root $_ }) crisadones:podoscan/site/
scp $tmp crisadones:podoscan/site/index.html
scp (Get-ChildItem (Join-Path $root 'icons') -Filter *.png).FullName crisadones:podoscan/site/icons/
scp (Join-Path $PSScriptRoot 'nginx.conf') crisadones:podoscan/conf/default.conf
scp (Get-ChildItem (Join-Path $root 'backend\pb_migrations') -Filter *.js).FullName crisadones:podoscan/pb/pb_migrations/
$remote = @'
set -e
PBV=0.40.6
cd ~/podoscan
docker network inspect podoscan-net >/dev/null 2>&1 || docker network create podoscan-net >/dev/null

# 1) PocketBase: descargar y verificar el binario oficial la primera vez (o al cambiar de versión)
if [ ! -x pb/pocketbase ] || [ "$(cat pb/.version 2>/dev/null)" != "$PBV" ]; then
  rm -rf pb/dl && mkdir -p pb/dl && cd pb/dl
  curl -fsSLO "https://github.com/pocketbase/pocketbase/releases/download/v${PBV}/pocketbase_${PBV}_linux_amd64.zip"
  curl -fsSLO "https://github.com/pocketbase/pocketbase/releases/download/v${PBV}/checksums.txt"
  grep " pocketbase_${PBV}_linux_amd64.zip$" checksums.txt | sha256sum -c -
  unzip -oq "pocketbase_${PBV}_linux_amd64.zip" pocketbase && mv -f pocketbase ../pocketbase && chmod +x ../pocketbase
  cd ~/podoscan && rm -rf pb/dl && echo "$PBV" > pb/.version
  docker rm -f podoscan-pb >/dev/null 2>&1 || true
fi
# Las copias automáticas de PocketBase quedan en /DATA (carpeta que respalda Duplicati), solo legibles por el usuario 1000
BK=/DATA/AppData/podoscan/backups
mkdir -p "$BK" && chmod 700 /DATA/AppData/podoscan "$BK"
if [ -n "$(docker ps -aq -f name=^podoscan-pb$)" ] && ! docker inspect podoscan-pb -f '{{range .Mounts}}{{.Destination}} {{end}}' | grep -q '/pb/pb_data/backups'; then
  docker rm -f podoscan-pb >/dev/null   # se recrea con la carpeta de copias
fi
if [ -z "$(docker ps -aq -f name=^podoscan-pb$)" ]; then
  docker run -d --name podoscan-pb --restart unless-stopped --network podoscan-net --user "$(id -u):$(id -g)" \
    -v ~/podoscan/pb:/pb -v "$BK":/pb/pb_data/backups alpine:3 /pb/pocketbase serve --http=0.0.0.0:8090 --dir=/pb/pb_data --migrationsDir=/pb/pb_migrations >/dev/null
else
  docker restart podoscan-pb >/dev/null   # aplica migraciones nuevas
fi

# 2) nginx en la misma red
if [ -z "$(docker ps -aq -f name=^podoscan$)" ]; then
  docker run -d --name podoscan --restart unless-stopped --network podoscan-net -p 127.0.0.1:8791:80 \
    -v ~/podoscan/site:/usr/share/nginx/html:ro -v ~/podoscan/conf/default.conf:/etc/nginx/conf.d/default.conf:ro nginx:alpine >/dev/null
else
  docker inspect podoscan -f '{{json .NetworkSettings.Networks}}' | grep -q '"podoscan-net"' || docker network connect podoscan-net podoscan
  docker exec podoscan nginx -t -q && docker exec podoscan nginx -s reload
fi
sleep 3
curl -s -o /dev/null -w "App:        HTTP %{http_code}\n" http://127.0.0.1:8791/
curl -s -o /dev/null -w "API:        HTTP %{http_code}\n" http://127.0.0.1:8791/api/health
'@
# El script va por la entrada estándar para que PowerShell no altere las comillas.
$remote | ssh crisadones "tr -d '\r' | bash -s"
if ($LASTEXITCODE -ne 0) { throw "El despliegue falló en el servidor (código $LASTEXITCODE)" }
Write-Host 'Listo. App: https://podoscan.crisadones.com  ·  Administración: https://podoscan.crisadones.com/_/'
