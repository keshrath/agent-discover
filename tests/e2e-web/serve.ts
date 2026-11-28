// `npx tsx tests/e2e-web/serve.ts [port]`: the e2e stage kept running, to look at by hand.
import { stage } from './stage.js';

const s = await stage(Number(process.argv[2] ?? 0));
console.error(`dashboard: ${s.base}/`);
process.on('SIGINT', () => void s.close().then(() => process.exit(0)));
