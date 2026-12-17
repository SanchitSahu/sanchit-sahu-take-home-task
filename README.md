# Service usage dashboard

An operations dashboard for reviewing daily service usage and data quality. This checkpoint provides the runnable foundation: a React page, a read-only health API, and build and test tooling. Dataset interpretation, dashboard metrics, and review actions are planned next.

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

The foundation exposes `GET /api/health`, which returns `{"status":"ok"}`. HEAD requests are also supported; mutation methods return HTTP 405. Only the built entry page and JavaScript/CSS assets are served, not repository or dataset files.

## Data and review behavior

The original dataset remains unchanged. The agreed correction, reporting, and metric semantics are documented in [DATA_HANDLING.md](DATA_HANDLING.md).

The planned app is local and has one reviewer, recorded as **local operator**. Review decisions and their history will live only in UI memory. Reloading will restore the source-derived initial state. The API will remain read-only.
