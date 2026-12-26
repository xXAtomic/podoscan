/// <reference path="../pb_data/types.d.ts" />
// Copia automática diaria de toda la base (zip consistente) en pb_data/backups.
// El servidor usa UTC: 06:30 UTC = 03:30 en Chile (verano) / 02:30 (invierno). Se guardan las últimas 14.
migrate((app) => {
  const s = app.settings();
  s.backups.cron = "30 6 * * *";
  s.backups.cronMaxKeep = 14;
  app.save(s);
}, (app) => {
  const s = app.settings();
  s.backups.cron = "";
  app.save(s);
});
