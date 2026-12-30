# PATTY — Personal Agent Tracking for Treasure and Yield

![PATTY — Habla con tu dinero](assets/banner-es.png)

[English](../README.md) | [Português](README.pt-BR.md) | **Español**

**Habla con tu dinero.** PATTY es un gestor de finanzas personales cuya interfaz principal es una conversación: conéctalo a tu asistente de IA (Claude, Copilot, Codex…) mediante el [Model Context Protocol (MCP)](https://modelcontextprotocol.io/), un protocolo abierto, y simplemente pregunta — *"¿cuánto gasté en restaurantes el mes pasado?"*, *"¿estoy dentro del presupuesto?"*, *"¿qué sigue pendiente este mes?"* — en español, inglés o portugués.

La complejidad es problema del agente, no tuyo. Meter datos puede ser tan simple como mandar una **captura de pantalla** del estado de cuenta a tu IA, soltar un **archivo CSV**, decir *"pagué 82,50 de DiDi ayer"* en conversación pura — o dejar que el agente busque las transacciones por el **servidor MCP del propio banco**, a medida que los bancos empiezan a ofrecerlos ([Nubank](https://nu.com/pt/sala-de-imprensa/companhia/clientes-do-nubank-ja-podem-usar-agentes-de-ia-para-consultar-a-conta-e-preparar-pagamentos-online) 💜 y [BTG Pactual](https://tecnoblog.net/noticias/depois-do-nubank-btg-pactual-tambem-libera-acesso-de-agentes-de-ia/) anunciaron los suyos). Clasificación, deduplicación, meses sin intereses, recurrencias: el agente absorbe todo. Lo que vuelve a ti es una visión clara de tu dinero, en dashboards hechos para personas — y todo queda **en tu máquina**, en un único archivo de base de datos cifrado cuya clave vive en el llavero de tu sistema operativo. Sin formularios, sin hojas de cálculo, sin subir tu vida financiera a la nube de nadie.

PATTY aprovecha lo que la IA ya hace bien en la integración humano-máquina: la conversación es la interfaz de entrada, y cuando no basta, la transición hacia dashboards visuales es suave — incluyendo vistas personalizadas que la propia IA crea para ti. Es la combinación de dos mundos: la naturalidad de hablar con un agente y la claridad de una buena UI, sin tener que elegir uno solo.

![Dashboard de vista general de PATTY — ingresos, gastos, saldo y facturas del mes de un vistazo](assets/es/overview.png)

*El dashboard de vista general con datos de demostración (conjunto mexicano; la interfaz habla español, inglés y portugués — [English version](../README.md) · [versão em português](README.pt-BR.md)). Todas las pantallas de abajo son de la demo integrada. Para empezar, [instala el plugin desde el marketplace](#empieza-ahora--instala-desde-el-marketplace), justo abajo.*

## Ve tu dinero con claridad

Once dashboards integrados convierten la conversación en imágenes. Los que usarás todos los días:

- 📅 **Tu mes en un calendario** — ingresos, gastos y transferencias día a día, para ver *cuándo* se mueve el dinero, no solo cuánto. Haz clic en un día para ver los movimientos.
- ⏳ **Lo que sigue pendiente** — ingresos y cuentas esperadas que aún no caen, con el neto proyectado del mes. Cuando uno se confirma, confírmalo con un toque (o solo avísale a tu IA).
- ⚖️ **Ingresos × gastos, por categoría** — el comparativo mensual: efectuado × pendiente, gráficos de dona por categoría y el saldo resultante, para que "¿a dónde fue?" tome cinco segundos.
- 🎯 **Presupuesto × realidad** — límites mensuales por categoría que ya cuentan lo comprometido y pendiente, más una previsión de ingresos planeados contra gastos presupuestados. "¿Me pasé del presupuesto?" sigue siendo honesto a mitad de mes.
- 🔮 **Seis meses por delante** — cuentas recurrentes y meses sin intereses proyectados en los próximos seis meses: un mapa de calor por categoría y curvas de ingreso/gasto/neto, para comprobar si los meses que vienen quedan en azul antes de que lleguen.
- 🏦 **Todo lo que tienes, en un solo número** — cuentas corrientes y de ahorro, cuentas de inversión con posiciones valuadas por cotización, cripto (BTC, USDC…) y saldos en varias monedas, consolidados en un patrimonio neto en tu moneda principal — con cada cuenta mostrando su propia moneda, nunca convertida a tus espaldas.
- 🧾 **Qué cambió y quién lo cambió** — cada registro añadido, editado o eliminado, por ti o por una IA, con los valores anteriores y nuevos, para detectar enseguida un cambio equivocado.

| Calendario del mes | Transacciones pendientes |
|---|---|
| ![Calendario de flujo diario con ingresos y gastos por día](assets/es/calendar.png) | ![Transacciones pendientes con acciones de confirmación](assets/es/pending.png) |

| Ingresos × gastos por categoría | Previsión de presupuesto |
|---|---|
| ![Comparativo mensual de ingresos y gastos por categoría](assets/es/comparative.png) | ![Presupuesto mensual: ingresos planeados × gastos presupuestados](assets/es/budget.png) |

| Proyección de seis meses: mapa de calor y curvas | Cuentas y patrimonio |
|---|---|
| ![Curvas de flujo proyectado y mapa de calor de recurrencias/meses](assets/es/projections.png) | ![Cuentas con patrimonio consolidado entre monedas](assets/es/accounts.png) |

Las tarjetas de crédito también tienen su propia vista: facturas abiertas, cerradas y pagadas, meses sin intereses, y "¿qué trae mi factura?" respondido antes del vencimiento, no después.

## Crea tu propio dashboard

Las vistas integradas son solo el comienzo. PATTY trae una **skill `patty-dashboard`** (instalada junto con el plugin) que le enseña a tu IA a crear un dashboard para *tu* pregunta — tú describes en conversación, el agente etiqueta los datos, construye la vista, y aparece en la misma interfaz, actualizándose en vivo:

> *"Etiqueta todo lo de mi viaje como travel y ármame un dashboard de gastos del viaje."*

![Un dashboard personalizado de gastos de viaje, creado pidiéndolo a la IA — total del viaje, desglose por categoría y movimientos](assets/es/travel.png)

*Un dashboard personalizado creado exactamente así sobre los datos de la demo: el agente etiquetó los movimientos del viaje a Oaxaca y creó esta vista. El mismo truco funciona para el presupuesto de una boda, un negocio paralelo, una remodelación — lo que merezca su propia pantalla.*

Por debajo, un dashboard personalizado es un pequeño fragmento HTML que tu IA escribe con la herramienta `save_dashboard`, guiada por la skill y por una guía de diseño integrada. Nunca contiene tus datos — busca todo en vivo en la API local de PATTY cada vez que se abre, así que siempre está actualizado.

## Tus datos siguen siendo tuyos

PATTY es **local-first por diseño**: sin servidor de base de datos, sin contenedores obligatorios, sin cuenta en la nube. Todo vive en un único archivo libSQL (SQLite) cifrado en tu máquina; la clave de cifrado queda en el llavero de tu sistema operativo, así que un archivo copiado por sí solo no sirve de nada. Tu asistente de IA accede a PATTY vía MCP con un inicio de sesión que tú controlas — solo lectura o lectura y escritura, con la expiración que elijas, revocable en cualquier momento. A medida que los bancos exponen datos de la cuenta a agentes de IA vía MCP, PATTY es la capa privada y de largo plazo de tu lado que organiza todo — entre bancos y monedas, bajo tus reglas.

## Empieza ahora — instala desde el marketplace

El camino fácil es el que tu cliente de IA ya usa para instalar plugins: agrega el
[marketplace de PATTY](https://github.com/RafaelFCarneiro/patty-marketplace) e instala `patty` — el servidor y sus
dos skills vienen juntos, y el cliente levanta todo por ti. Sin editar archivos de configuración, sin gestionar puertos.

> **Un requisito:** PATTY corre en **Node.js 26** (con npm 11+), desde [nodejs.org](https://nodejs.org/) o tu
> gestor de versiones (`node -v` lo comprueba), hasta que exista un build standalone. Por debajo, es un **servidor MCP** — la
> interfaz principal — con REST como superficie secundaria. Stack: TypeScript · Fastify · zod · neverthrow ·
> remeda · libSQL + Drizzle ORM.

### Claude Code

```bash
claude plugin marketplace add RafaelFCarneiro/patty-marketplace
claude plugin install patty@patty
```

Dentro de una sesión, los mismos dos pasos son `/plugin marketplace add RafaelFCarneiro/patty-marketplace` y `/plugin install patty@patty`.

### Claude Desktop

#### Cowork

1. Abre **Customize → Plugins → Add marketplace**.
2. Ingresa `RafaelFCarneiro/patty-marketplace`.
3. Selecciona **Install** en `patty`.

#### Code

Los plugins instalados desde **Customize** (los pasos de Cowork de arriba) también llegan a Code. O, en una sesión Code:

```text
/plugin marketplace add RafaelFCarneiro/patty-marketplace
/plugin install patty@patty
```

> [!NOTE]
> El **Chat** no corre el servidor MCP local de un plugin. Conéctalo con `setup`: mira [Otras formas de conectar](#otras-formas-de-conectar).

### Copilot CLI

```bash
copilot plugin marketplace add RafaelFCarneiro/patty-marketplace
copilot plugin install patty@patty
```

### VS Code

1. Agrega a tu configuración:

   ```json
   "chat.plugins.enabled": true,
   "chat.plugins.marketplaces": ["RafaelFCarneiro/patty-marketplace"]
   ```

2. Abre **Agent Customizations → Browse**, elige `patty` y selecciona **Install**.

### Codex

1. Agrega el marketplace:

   ```bash
   codex plugin marketplace add RafaelFCarneiro/patty-marketplace
   ```

2. En `codex`, escribe `/plugins`, abre la pestaña **PATTY**, elige `patty` e instálalo.

> [!NOTE]
> **¿Ya configuraste PATTY con `setup`?** Quita esa configuración antes, o el cliente corre dos servidores PATTY y lista cada herramienta dos veces. Esto quita solo la entrada de configuración y las skills del propio PATTY:
>
> ```bash
> npx @rfc0/patty@latest setup <client> --remove-config
> ```

## Primer uso

Reinicia el cliente y pregunta cualquier cosa sobre tu dinero. La primera vez, PATTY abre una página en tu navegador y la respuesta dice: *"PATTY: vamos a crear tu inicio de sesión. Se abrió una página en tu navegador: elige un usuario y una contraseña ahí, y vuelve a preguntar."* En esa página, elige usuario y contraseña (12+ caracteres, dos veces), mantén "Connect" marcado (nombra a tu cliente), elige solo lectura o lectura y escritura y por cuánto tiempo (solo esta sesión, 24 horas, 7 días o 30 días), y haz clic en **Create login and connect**. Después pregunta de nuevo: la llamada pasa. Entra al dashboard (`/ui`) con el mismo usuario y contraseña.

Reiniciar el cliente inicia sesión en silencio hasta que venza el plazo elegido (un inicio "solo esta sesión" termina con la sesión); lista y revoca inicios en `/ui/access/tokens`. Cuando un inicio expira, la respuesta trae un enlace y un código: ábrelo, inicia sesión, comprueba el código y aprueba. Detalles: [`docs/auth.md`](auth.md#signing-in-claude-stdio). Después, habla con tus finanzas con naturalidad: mira [Habla con tus finanzas](#habla-con-tus-finanzas) abajo.

> **Actualizaciones:** el plugin y las entradas de configuración corren `@rfc0/patty@latest`, así que reiniciar el cliente busca la versión publicada más nueva.

---

## Habla con tus finanzas

Una vez conectado, el lenguaje natural es la interfaz — sea como sea que los datos lleguen al agente:

- **Solo hablar** — "Pagué 82,50 de DiDi ayer"
- **Mandar una captura o archivo** — "Aquí está una captura de la factura de la tarjeta / el CSV de mi banco — impórtalo"
- **Usar el MCP de tu banco** — "Busca las transacciones de esta semana en mi banco y organízalas"
- **Resumen mensual** — "¿Cuánto gasté en junio? Desglósalo por categoría."
- **Lo que viene** — "¿Qué sigue pendiente este mes, y los próximos seis meses quedan en positivo?"
- **Factura de la tarjeta** — "¿Qué trae la factura de mi Nu México de junio? Márcala como pagada."
- **Crear un dashboard** — "Etiqueta todo lo de mi viaje como travel y ármame un dashboard del viaje."

---

## ¿Solo quieres mirar? Prueba la demo

¿Prefieres mirar antes de instalar? Si ya tienes Node, un comando sirve PATTY con cuatro meses de finanzas de ejemplo, sin inicio de sesión — nada toca tus datos reales:

```bash
npx @rfc0/patty@latest demo --country mx
```

Sirve los dashboards en `http://127.0.0.1:51738` sin inicio de sesión (elige el conjunto de datos con `--country mx|co|br|us`). Para también hablar con la demo desde tu cliente de IA, corre `npx @rfc0/patty@latest setup <client> --demo` y pide el prompt **`tour`**: un recorrido guiado por saldos, gastos, presupuesto y creación de un dashboard. Detalles en [`docs/demo.md`](demo.md).

## Otras formas de conectar

El chat de Claude Desktop, Google Antigravity y OpenCode — o un cliente de plugin con los plugins apagados — se conectan por un archivo de configuración que escribe `setup` (la primera vez también crea al dueño y ofrece conectar el cliente; seguro de correr de nuevo):

```bash
npx @rfc0/patty@latest setup claude-desktop   # chat de Claude Desktop
npx @rfc0/patty@latest setup antigravity      # Google Antigravity
npx @rfc0/patty@latest setup opencode         # OpenCode (seguro con JSONC)
npx @rfc0/patty@latest setup <claude-code|copilot|vscode|codex> --config   # plugins apagados
npx @rfc0/patty@latest setup                  # todas las opciones
```

**Por terminal** (sin navegador en la máquina, o por preferencia): `npx @rfc0/patty@latest auth setup` crea el inicio de sesión del dueño (la contraseña dos veces, nunca se muestra); en una actualización desde una versión anterior, reclama al dueño de tus datos existentes, y nada se copia ni se pierde. `npx @rfc0/patty@latest login` / `logout` conectan y desconectan un cliente; para clientes headless, define `PATTY_TOKEN`. ¿Olvidaste la contraseña?: `npx @rfc0/patty@latest auth reset-password`. Detalles: [`docs/auth.md`](auth.md#first-setup). Instalaciones con script, rutas por cliente y detalles: [`docs/mcp-clients.md`](mcp-clients.md#config-files).

---

## Transportes

| Modo | Cuándo | Cómo |
|---|---|---|
| **stdio** (predeterminado) | Un cliente inicia PATTY directo — sin puerto, sin conflictos. | La configuración del cliente apunta a `npx @rfc0/patty@latest` |
| **http** (`MCP_TRANSPORT=http`) | API REST, varios clientes, o depurar con el Inspector. | `http://127.0.0.1:51737` (`/mcp`, `/api`) — `:3001` vía `npm run dev` |

---

## Configuración manual y modo HTTP

Prefiere el plugin o el comando `setup` de arriba. Si necesitas configurar manualmente o usar el modo HTTP, mira [`docs/mcp-clients.md`](mcp-clients.md) para snippets JSON por cliente, ChatGPT, Ollama, detalles de puertos y depuración. En resumen: levanta el servidor con `MCP_TRANSPORT=http npx @rfc0/patty@latest` (paquete publicado → `:51737`), reclama al dueño primero (`setup`/`auth setup`), entra en `/ui` y envía un [token de acceso personal](auth.md#personal-access-tokens) (`Authorization: Bearer ptk_…`) desde tu cliente — o, solo para desarrollo, `PATTY_AUTH=disabled` (solo loopback) apaga el inicio de sesión. Usa `127.0.0.1`, no `localhost` — VS Code resuelve `localhost` a IPv6 `::1`.

---

## Docker

Corre PATTY como contenedor en vez de vía npm: dashboards (`/ui`), REST (`/api`) y el endpoint MCP (`/mcp`) servidos en un solo puerto, con los datos en un volumen Docker. La imagen publicada `ghcr.io/rafaelfcarneiro/patty` es pública. El primer uso imprime un **código de setup** de un solo uso en el log del contenedor; reclama la instancia en <http://127.0.0.1:51737/ui/setup>. Conecta clientes MCP o scripts con un **token de acceso personal** creado en `/ui/access/tokens`. Mantén la publicación en loopback (`127.0.0.1:51737:51737`) — el contenedor habla HTTP plano. Respaldo = el volumen **y** la clave; sin la clave, los datos son irrecuperables. Paso a paso completo, compartir con otras personas y migración desde una instalación npm: [README en inglés](../README.md#docker) y [`docs/auth.md`](auth.md).

---

## Desarrollo (desde el código fuente)

```bash
npm install
npm run dev          # servidor MCP stdio (lee stdin)
```

```bash
MCP_TRANSPORT=http npm run dev   # REST + MCP en http://127.0.0.1:3001
npm run mcp:inspect              # MCP Inspector → http://127.0.0.1:3001/mcp
```

Corre `npx ntl` para una lista interactiva y descrita de todos los scripts. En la primera ejecución (cualquier modo), PATTY crea `~/.patty/patty.db` y genera la clave de cifrado en el llavero de tu sistema operativo.

---

## Pruebas

```bash
npm test                  # pruebas unitarias (vitest)
npm run test:integration  # pruebas de integración MCP — base libSQL en proceso, sin Docker
npm run test:all          # ambas
```

Las pruebas de integración corren contra una base libSQL efímera en proceso, ejercitan toda la suite de herramientas MCP y nunca tocan tu `~/.patty/patty.db` real.

---

## Documentación

La documentación técnica completa (en inglés) vive en [`docs/`](./): arquitectura, setup, demo, contrato de las herramientas MCP, clientes MCP, releases, principios canónicos, [ADRs](adr/), convenciones para agentes en [`CLAUDE.md`](../CLAUDE.md), cómo contribuir en [`CONTRIBUTING.md`](../CONTRIBUTING.md) y el loop de desarrollo en [`docs/process/workflow.md`](process/workflow.md). La tabla detallada está en el [README en inglés](../README.md#docs).

---

## Contribuir

Los issues y las ideas son bienvenidos. Todavía no se puede incorporar código de fuera mientras no haya un acuerdo de
contribución; el motivo y cómo se hace un cambio están en [`CONTRIBUTING.md`](../CONTRIBUTING.md) (en inglés). Los
problemas de seguridad se reportan como indica [`SECURITY.md`](../SECURITY.md), nunca en un issue público.

---

## Licencia

[AGPL-3.0](../LICENSE). Hay una licencia de pago para versiones cerradas, y las versiones publicadas antes del cambio a la AGPL siguen bajo Apache-2.0. Qué significa, en palabras sencillas (en inglés): [`LICENSING.md`](../LICENSING.md).
