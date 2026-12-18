# Admin catalog auto-commit setup

The static page cannot safely write to GitHub by itself. The Cloudflare Worker in
`worker/index.mjs` verifies the admin login, then commits the product catalog
inside `index.html` to the `main` branch when an admin saves, deletes, resets, or
changes a product photo.

## Deploy the Worker

1. Install Node.js and Wrangler, then sign in to the Cloudflare account:

   ```sh
   npm install --global wrangler
   wrangler login
   ```

2. Create a GitHub fine-grained personal access token limited to the
   `betonprecast/Beton_Precast` repository with **Contents: Read and write**.
   Do not put this token in `index.html` or commit it to the repository.

3. Configure the Worker secrets. Use a new strong admin password; the previous
   password was embedded in the public HTML and should be considered exposed.

   ```sh
   wrangler secret put GITHUB_TOKEN
   wrangler secret put ADMIN_USERNAME
   wrangler secret put ADMIN_PASSWORD
   wrangler secret put SESSION_SECRET
   ```

   `SESSION_SECRET` should be a random value of at least 32 characters.

4. Set `ALLOWED_ORIGIN` in `wrangler.toml` to the exact origin serving the site
   (scheme and hostname only, with no path), then deploy:

   ```sh
   wrangler deploy
   ```

5. Copy the deployed Worker URL and replace `API_BASE_URL` in `index.html` with
   that URL, then publish the updated page.

The admin login uses a one-hour session token in `sessionStorage`. Product
changes are committed to `main` only after the admin saves the relevant form;
unsubmitted field edits are not sent. Add a Cloudflare rate-limiting rule for
`/api/login` before using this publicly.
