# www

Static landing page for https://www.flowebb.com/. Plain HTML and CSS, no build
step, no JavaScript. It explains FlowEbb and links to the app at
https://app.flowebb.com/.

```bash
npm ci
npm run lint   # html-validate on site/*.html
npm test       # node:test checks of site/ (SEO tags, links, JSON-LD, robots, sitemap), then scripts/deploy.test.sh
```

`site/` is exactly what gets uploaded to S3. See `CLAUDE.md` for rules.

The apex `flowebb.com` redirects to `www` through a CloudFront function in
`infra/terraform/modules/www_site/`. Merging a PR that touches `www/**` deploys
the site via `.github/workflows/deploy-www.yml` (S3 sync + CloudFront
invalidation). See [0035](../docs/decisions/0035-www-landing-site.md).
