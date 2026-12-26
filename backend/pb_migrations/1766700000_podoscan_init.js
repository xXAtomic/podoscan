/// <reference path="../pb_data/types.d.ts" />
// PodoScan — esquema inicial.
// Una sola colección genérica "records": cada fila es un registro de la app (paciente, evaluación,
// sesión, foto, derivación o ajustes) y pertenece a UNA profesional (owner).
// Las reglas impiden que una profesional vea o modifique datos de otra.
migrate((app) => {
  const users = app.findCollectionByNameOrId("users");

  // Solo el administrador crea cuentas (no hay registro libre).
  users.createRule = null;
  // Cada profesional solo puede ver y editar su propia cuenta.
  users.listRule = "id = @request.auth.id";
  users.viewRule = "id = @request.auth.id";
  users.updateRule = "id = @request.auth.id";
  users.deleteRule = null;
  app.save(users);

  const own = "@request.auth.id != '' && owner = @request.auth.id";
  const records = new Collection({
    type: "base",
    name: "records",
    listRule: own,
    viewRule: own,
    createRule: "@request.auth.id != '' && @request.body.owner = @request.auth.id",
    updateRule: own + " && (@request.body.owner:isset = false || @request.body.owner = @request.auth.id)",
    deleteRule: own,
    fields: [
      { name: "owner", type: "relation", required: true, collectionId: users.id, maxSelect: 1, cascadeDelete: true },
      { name: "store", type: "text", required: true, max: 30 },
      { name: "patientId", type: "text", max: 30 },
      { name: "data", type: "json", maxSize: 20 * 1024 * 1024 },
      { name: "created", type: "autodate", onCreate: true },
      { name: "updated", type: "autodate", onCreate: true, onUpdate: true },
    ],
    indexes: [
      "CREATE INDEX idx_records_owner_store ON records (owner, store)",
      "CREATE INDEX idx_records_owner_patient ON records (owner, patientId)",
    ],
  });
  app.save(records);

  // Protección contra intentos masivos de contraseña y ajustes generales.
  const s = app.settings();
  s.meta.appName = "PodoScan";
  s.rateLimits.enabled = true;
  app.save(s);
}, (app) => {
  app.delete(app.findCollectionByNameOrId("records"));
});
