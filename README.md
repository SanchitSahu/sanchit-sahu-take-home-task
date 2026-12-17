# Service usage dashboard

An operations dashboard for reviewing daily service usage and data quality. This checkpoint includes the runnable foundation, dataset interpretation, issue reporting, and metric APIs. The browser currently shows the API connection status; the read-only dashboard and UI review actions are planned next.

## Requirements

- Node.js **>=24**, with npm.
- A modern browser.

## Run locally

Install the locked dependencies once:

```sh
npm ci
```

Start the application:

```sh
npm start
```

This command type-checks the project, builds the UI, and starts one Node process serving the page and API at **http://127.0.0.1:3000**. The page should report **API connected.** Stop the process with Ctrl+C. Restart it after making changes to rebuild the UI.

The Node server reads **PORT**, defaulting to **3000**. Set it to an available integer from 1 to 65535 before running either `npm start` or `npm run dev`. For example, in PowerShell:

```powershell
$env:PORT = '4317'
npm start
```

In macOS/Linux shells, use `PORT=4317 npm start`. The production page and API will then be at **http://127.0.0.1:4317**.

## Development

```sh
npm run dev
```

This command type-checks the project, starts the Node API on `PORT` (default 3000), and runs the Vite dev server. Open the Vite URL printed in the terminal, normally **http://127.0.0.1:5173**. Vite chooses the next available port if that port is occupied. UI changes update without rebuilding, and Node's watch mode restarts the development process when imported server code changes. Stop both servers with Ctrl+C.

Vite proxies `/api` requests to the Node server on the configured `PORT`, so the browser uses the same relative API URLs in development and production. `PORT` selects the API port; the Vite page has its own port. If port 3000 is occupied, set `PORT` before starting development just as shown above. `npm start` retains the build-and-serve workflow.

If PowerShell blocks `npm.ps1`, use `npm.cmd` for these commands instead; no execution-policy change is required.

## Checks

```sh
npm test
npm run build
```

Both commands run TypeScript checking before their tests or build. Tests exercise the HTTP server on temporary local ports and do not require a running application. Build output goes into the ignored `dist/` directory.

## Read-only API

| Route | Response |
| --- | --- |
| `GET /api/health` | `{"status":"ok"}`; independent of dataset validity. |
| `GET /api/data` | Source revision, original and effective records, calendar fields, metric eligibility, issue evidence, initial corrections, and pricing references. |
| `GET /api/metrics` | Totals, coverage, and chronological service/day measurements. Optional `service` selects a recognized service; `days` accepts `all`, `weekdays`, or `weekends`. |

For example, `/api/metrics?service=search&days=weekdays` returns search's weekday metrics. Error rates are fractions, not percentages. Costs are USD and latency is milliseconds. Daily p95 values remain separate observations; there is no combined p95. Display code should format monetary totals and percentages after calculation.

All API routes are in `server/routes.ts`. HEAD requests are supported; mutation methods return HTTP 405. Invalid or repeated metric query parameters return HTTP 400. An unreadable or invalid source returns HTTP 503 with inspectable source issues and blocks metrics. An empty but valid array returns unavailable totals and explicit coverage gaps, rather than fabricated zero usage.

The server loads and calibrates one baseline on the first data request and reuses it for that server instance. Restart the server after changing the source file. Filters do not alter the reference population or baseline. `GET /api/data` provides the full baseline for later UI-only decisions; no API mutation route exists. Only built UI assets are served as static files, not arbitrary repository or dataset paths.

## Data and review behavior

The original dataset remains unchanged. The agreed correction, reporting, and metric semantics are documented in [DATA_HANDLING.md](DATA_HANDLING.md).

For the supplied file, the baseline retains 241 source records, suppresses one duplicate contribution, applies the inferred sign and service-label fixes, and reports six issues. Pricing references use 238 eligible original observations with a ±10% tolerance and half-cent rounding allowance. After corrections, 240 observations contribute requests and spend; 238 have usable latency.

During initial calibration only, provisional positive-cost candidates are checked against their service median; candidates outside the tolerance are removed and the median is recomputed until membership is stable. The resulting references are then fixed for the server instance. This keeps detected price outliers out of the reference set, but cannot establish correct prices if the source population itself is systematically wrong.

Expected coverage is explicitly the eight service/region pairs over October 1–30, 2026, defined in `src/domain/types.ts`. Those dataset-specific expectations are separate from generic validation and reporting rules. Unknown services are not blindly lowercased or merged; ambiguous identity evidence stays unresolved. Price anomalies remain unchanged and are excluded from spend. Unknown regions, invalid requests, and zero requests prevent a cost comparison and are reported; independently valid non-cost metrics can still contribute. These dataset-derived prices are provisional consistency checks, not authoritative billing rules.

The planned app is local and has one reviewer, recorded as **local operator**. Review decisions and their history will live only in UI memory. Reloading will restore the source-derived initial state. The API will remain read-only.
