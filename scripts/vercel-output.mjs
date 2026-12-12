// Turns the Vite build in dist/ into Vercel's Build Output API layout (.vercel/output),
// so the deploy doesn't depend on Vercel's framework or output-directory detection.
// https://vercel.com/docs/build-output-api
import { cpSync, existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'

if (!existsSync('dist/index.html')) {
  console.error('dist/index.html not found: run npm run build first')
  process.exit(1)
}

const out = '.vercel/output'
rmSync(out, { recursive: true, force: true })
mkdirSync(out, { recursive: true })
cpSync('dist', `${out}/static`, { recursive: true })
writeFileSync(`${out}/config.json`, JSON.stringify({
  version: 3,
  // Serve real files first, then send client-side routes to the SPA.
  routes: [{ handle: 'filesystem' }, { src: '/(.*)', dest: '/index.html' }],
}, null, 2) + '\n')
console.log(`wrote ${out} from dist`)
