# site-tools

The shared publish step for every My Job System client website. Each site repo's
`.github/workflows/publish.yml` calls `.github/workflows/publish.yml` here, which builds the site (when it
has a `build` script) and uploads it to the site host with `publish.mjs`.

No secrets: the upload signs in with the workflow's own GitHub token (OIDC), and the site host accepts a
repository's files only for the site of the same name, only from the Alprosper-Site organization.
Optional organization variable `SITES_DEPLOY_URL` (default `https://deploy.myjobsystem.site`). This
repository is public so every site repo can read it; it holds no secrets.
