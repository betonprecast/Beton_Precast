# Browser-to-GitHub catalog sync

The admin page is static GitHub Pages, so it cannot safely hold GitHub write credentials. The Cloudflare Worker in `worker/index.js` authenticates the admin, keeps the GitHub App private key server-side, and commits catalog edits to `index.html` on `main`.

## One-time setup

1. Create a GitHub App and install it on `betonprecast/Beton_Precast` only. Grant repository **Contents: Read and write** permission (Metadata: Read is required). Generate a private key and note the App ID and installation ID. Do not put the private key in `index.html`.
2. Install Wrangler, log in to the Cloudflare account, and set the App/installation IDs in `wrangler.toml`:

   ```powershell
   npx wrangler login
   npx wrangler secret put GH_APP_ID
   npx wrangler secret put GH_INSTALLATION_ID
   npx wrangler secret put GH_APP_PRIVATE_KEY
   npx wrangler secret put ADMIN_PASSWORD
   npx wrangler secret put SESSION_SECRET
   ```

   Enter the values at each prompt. Use a new, strong admin password (the old password was embedded in the public HTML) and a separate random session secret. Keep all secrets in Cloudflare Worker secrets. `ADMIN_USERNAME` is set in `wrangler.toml`.
3. Deploy the Worker:

   ```powershell
   npx wrangler deploy
   ```

4. Copy the deployed Worker URL (usually `https://betonprecast-sync.<account-subdomain>.workers.dev`) into `SYNC_API_URL` in `index.html`, replacing the placeholder.
5. Publish the updated `index.html` and Worker configuration to GitHub. Open the site, log in with the Worker admin credentials, and test a small catalog edit. A successful edit creates a GitHub commit; GitHub Pages then republishes the HTML. The Worker serves the latest committed catalog in the meantime.

The Worker accepts catalog reads only from `https://betonprecast.github.io`. If the Pages origin changes, update `ALLOWED_ORIGINS` and redeploy. Keep the GitHub App installation limited to this repository and do not enable broader permissions.

The former `autosync.bat` polling loop has been replaced with a one-shot local helper; browser edits are committed by the Worker and do not require that script.
