import { collectUsageData, formatCsvReport, formatMarkdownReport } from './metrics.mjs';

function parseArgs(argv) {
  const opts = { days: 7, conversationId: null, projectId: 'all', dataDir: null, json: false, csv: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--days' && argv[i + 1] !== undefined) {
      opts.days = Number(argv[++i]);
    } else if (a === '--all') {
      opts.days = 0;
    } else if ((a === '--conversation' || a === '-c') && argv[i + 1]) {
      opts.conversationId = argv[++i];
    } else if ((a === '--project' || a === '-p') && argv[i + 1]) {
      opts.projectId = argv[++i];
    } else if (a === '--active-project') {
      opts.projectId = 'active';
    } else if (a === '--data-dir' && argv[i + 1]) {
      opts.dataDir = argv[++i];
    } else if (a === '--json') {
      opts.json = true;
    } else if (a === '--csv') {
      opts.csv = true;
    }
  }
  return opts;
}

const opts = parseArgs(process.argv.slice(2));
const data = collectUsageData({
  days: opts.days,
  conversationId: opts.conversationId,
  projectId: opts.projectId,
  dataDir: opts.dataDir,
});

if (opts.json) {
  process.stdout.write(JSON.stringify(data, null, 2) + '\n');
} else if (opts.csv) {
  process.stdout.write(
    formatCsvReport(data, { scope: opts.conversationId ? 'conversation' : 'global' }),
  );
} else {
  process.stdout.write(formatMarkdownReport(data) + '\n');
}
