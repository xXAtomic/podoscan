# PodoScan — fichas clínicas para podología

Aplicación web instalable (PWA) para una podóloga clínica en Chile. Reemplaza las fichas en papel: registra pacientes, evaluaciones, sesiones con fotos y derivaciones, muestra la evolución en gráficos y orienta el diagnóstico con un asistente basado en una base clínica con fuentes. Está **en uso real**: cada profesional entra con su cuenta y trabaja indistintamente desde el celular o el computador, con los datos sincronizados.

> Las capturas usan **pacientes ficticios**. El repositorio no contiene datos clínicos reales.

| Lista de pacientes | Evolución del paciente |
|---|---|
| ![Lista de pacientes](docs/capturas/01-pacientes.jpg) | ![Evolución con gráficos de dolor y área de lesión](docs/capturas/02-evolucion.jpg) |

| Asistente por signos | En el celular |
|---|---|
| ![Asistente por signos](docs/capturas/03-asistente.jpg) | <img src="docs/capturas/04-celular-fotos.jpg" alt="Galería de fotos en el celular" width="260"> |

## Funcionalidades
- **Ficha del paciente**: antecedentes mórbidos (diabetes, enfermedad arterial, anticoagulación, inmunosupresión…), hábitos, calzado y consentimiento informado (Ley 20.584 / 19.628).
- **Evaluación integral por pie**: dermatológica, ungueal, vascular (pulsos, ITB/TBI), neurológica (monofilamento, diapasón, Ipswich) y biomecánica (FPI-6, escala de Manchester, dorsiflexión, dismetría). Calcula el **riesgo IWGDF 2023** y la frecuencia de control.
- **Sesiones**: diagnósticos con **código CIE-10**, procedimientos, tratamiento, dolor (EVA), medidas de la lesión y próximo control.
- **Fotos**: cámara o galería, compresión en el navegador y comparación antes/después.
- **Evolución**: gráficos de dolor y área de lesión, línea de tiempo y diagnósticos.
- **Asistente por signos**: la profesional marca lo observado y la app ordena los diagnósticos compatibles, ponderados por los antecedentes del paciente, con signos de alarma. Funciona sin servicios externos ni costo por uso.
- **Base clínica**: unas 50 entidades (uñas, piel, pie diabético y vascular, neurología, biomecánica), con fuentes (IWGDF 2023, NICE, BAD, AAD, AAOS, JOSPT, ESVS, MINSAL). Marca la medicación sistémica como «requiere indicación médica», según la normativa chilena para podólogos.
- **Derivaciones e informes**: cartas de interconsulta e informes clínicos imprimibles o en PDF.
- **Agenda de controles**, respaldo descargable en JSON e importación de respaldos anteriores sin duplicar registros.

## Arquitectura

```
Celular / PC (PWA, HTML + JS sin frameworks)
        │ HTTPS
Cloudflare Tunnel ──► nginx (Docker)  ── sirve la app
                          │ /api/
                          ▼
                    PocketBase (Docker) ── cuentas + datos (SQLite)
                          │ copia diaria
                          ▼
                    Duplicati ── respaldo cifrado en la nube
```

- **Front end**: JavaScript puro (sin frameworks ni build), enrutamiento por hash, service worker y manifiesto para instalarla como app.
- **Back end**: [PocketBase](https://pocketbase.io) con migraciones en JavaScript (`backend/pb_migrations/`).
- **Infraestructura**: servidor propio con Docker; publicación por Cloudflare Tunnel, sin abrir puertos del router; despliegue con un script (`deploy/publicar.ps1`).

## Seguridad y privacidad
Son datos de salud, así que el diseño parte por ahí:
- **Aislamiento por profesional** con reglas de PocketBase: cada registro tiene dueño, y las reglas impiden leer, crear o reasignar registros de otra cuenta. Se probó con dos cuentas: una no ve ni puede abrir los datos de la otra.
- **Sin registro abierto**: las cuentas las crea el administrador.
- **Panel de administración** protegido además con Cloudflare Access.
- **Límite de intentos** de inicio de sesión usando la IP real del visitante detrás del proxy.
- **Ni el service worker ni Cloudflare guardan en caché los datos de pacientes**; solo se guarda la interfaz de la app.
- **Cabeceras de seguridad** en nginx y archivos internos del proyecto bloqueados.
- **Respaldos**: copia diaria automática de la base, retenida 14 días y enviada cifrada a la nube.

## Ejecutar en local
Requisitos: Python 3 y el binario de [PocketBase](https://github.com/pocketbase/pocketbase/releases) 0.40.x.

```bash
# 1. Base de datos (aplica las migraciones al iniciar)
pocketbase serve --http=127.0.0.1:8090 --dir=backend/pb_data --migrationsDir=backend/pb_migrations

# 2. Crear un superusuario y, desde http://127.0.0.1:8090/_/, una cuenta en la colección «users»
pocketbase superuser create admin@ejemplo.test "UnaClaveLarga123" --dir=backend/pb_data

# 3. La app
python -m http.server 8765 --bind 127.0.0.1
# abrir http://localhost:8765
```

En Windows, `Iniciar PodoScan.bat` hace los pasos 1 y 3 (espera el binario en `backend/pocketbase-win/`).

## Estructura
| Ruta | Contenido |
|---|---|
| `index.html`, `styles.css` | Interfaz y diseño adaptable a celular |
| `app.js` | Lógica: sesión, datos, vistas, asistente, informes |
| `kb.js` | Base clínica, códigos CIE-10 y signos del asistente |
| `sw.js`, `manifest.webmanifest`, `icons/` | PWA instalable |
| `backend/pb_migrations/` | Esquema, reglas de acceso, copias automáticas |
| `deploy/` | Configuración de nginx y script de despliegue |

## Aviso
Herramienta de **apoyo clínico**: no reemplaza el juicio profesional ni el examen físico. Las sugerencias de medicación sistémica requieren indicación médica.
