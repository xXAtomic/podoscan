/// <reference path="../pb_data/types.d.ts" />
// PocketBase está detrás de nginx + Cloudflare Tunnel: usar la IP real del cliente
// (cabecera X-Real-IP que pone nginx) para los límites de intentos de inicio de sesión.
migrate((app) => {
  const s = app.settings();
  s.trustedProxy.headers = ["X-Real-IP"];
  s.trustedProxy.useLeftmostIP = false;
  app.save(s);
}, (app) => {
  const s = app.settings();
  s.trustedProxy.headers = [];
  app.save(s);
});
