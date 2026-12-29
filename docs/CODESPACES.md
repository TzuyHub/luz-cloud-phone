# GitHub Codespaces

The repository includes a Node.js 20 LTS devcontainer and forwards port 3000.
The `/api/health` endpoint checks that the app process is serving requests; it
does not report Android virtualization health.

From the repository root:

```bash
npm install
cp .env.example .env
npm start
npm test
```

After Codespaces finishes installing dependencies, run `npm run dev`.
Forwarded port 3000 opens the app. Use a persistent,
private location for any development database that must survive container
rebuilds. Codespaces must not be assumed to provide Binder, Binderfs, KVM, or
Android container support. Runtime capability detection and Android testing
remain blocked until a separate supported Runtime Host is available.
