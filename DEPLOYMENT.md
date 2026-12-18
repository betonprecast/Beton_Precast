# Admin catalog auto-commit setup

The static page cannot safely write to GitHub by itself. The Cloudflare Worker in
`worker/index.mjs` verifies the admin login, then commits the product catalog
inside `index.html` to the `main` branch when an admin saves, deletes, resets, or
changes a product photo.

## Deploy and activate the site

1. Create a Cloudflare API token with **Workers Scripts: Edit** permission for
   the Cloudflare account that will host the Worker.

2. Create a GitHub fine-grained personal access token limited to
   `betonprecast/Beton_Precast` with **Contents: Read and write**. The Worker
   uses this token to commit catalog changes; do not put it in `index.html`.

3. In the repository, open **Settings → Secrets and variables → Actions** and
   add these repository secrets:

   | Secret | Value |
   | --- | --- |
   | `CLOUDFLARE_API_TOKEN` | The Cloudflare API token from step 1 |
   | `CLOUDFLARE_ACCOUNT_ID` | Cloudflare account ID that will host the Worker |
   | `CATALOG_GITHUB_TOKEN` | GitHub fine-grained token from step 2 |
   | `ADMIN_USERNAME` | New administrator username |
   | `ADMIN_PASSWORD` | New strong password (at least 12 characters) |
   | `SESSION_SECRET` | Random secret of at least 32 characters |

   The former admin password was embedded in the public HTML and should be
   considered exposed. Do not reuse it.

4. Open **Actions → Deploy admin catalog API → Run workflow** on the `main`
   branch. The workflow deploys the Worker, configures its secrets, inserts the
   deployed API URL into `index.html`, and pushes that update to `main`. GitHub
   Pages then publishes the updated site.

The admin login uses a one-hour session token in `sessionStorage`. Product
changes are committed to `main` only after the admin saves the relevant form;
unsubmitted field edits are not sent. Add a Cloudflare rate-limiting rule for
`/api/login` before using this publicly.
