# GitHub Pages

The repository Pages setting is configured for `main` / root (`build_type:
legacy`). GitHub's managed `pages-build-deployment` workflow builds the branch
root. The root `index.html` loads the maintained app assets from `public/`.
This setting was verified through the repository Pages API; no settings change
was necessary.

`npm run build:pages` is also available for a future GitHub Actions artifact
deployment. It copies the root entrypoint and public assets to `dist/`, writes
a configurable API base URL to `dist/config.js`, and adds `.nojekyll`. Do not
enable that workflow as a competing publisher without switching the Pages
source deliberately.

The committed `config.js` intentionally leaves `apiBaseUrl` blank. On
GitHub Pages, account and storage actions stay unavailable until a separately
hosted HTTPS API is configured. Set `PAGES_API_BASE_URL` only when building an
artifact. Set `APP_ALLOWED_ORIGINS` on the API and configure
`COOKIE_SAME_SITE=none` only when cross-site cookies are required; browsers can
still block third-party cookies. A same-site reverse proxy is safer and
preferred.

No API secrets, session tokens, Runtime Host credentials, Node.js server,
SQLite database, Docker daemon, or Android container are placed in Pages.
