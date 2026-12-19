import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT = path.resolve(__dirname, '..');
const OUT_DIR = path.join(ROOT, 'personal_records');
const OUT_PATH = path.join(OUT_DIR, 'latest_phd_archive.json');

function main() {
  let gists;
  try {
    const raw = execFileSync('gh', ['api', '/gists?per_page=100'], { encoding: 'utf8' });
    gists = JSON.parse(raw);
  } catch (err) {
    console.error('Failed to list GitHub Gists via gh CLI:', err.message);
    process.exit(1);
  }

  const target = gists.find(
    (g) =>
      g.files &&
      Object.keys(g.files).some((name) => name.startsWith('human_benchmark_phd_archive'))
  );

  if (!target) {
    console.error('No private Gist starting with "human_benchmark_phd_archive" found.');
    process.exit(1);
  }

  const detailRaw = execFileSync('gh', ['api', `/gists/${target.id}`], { encoding: 'utf8' });
  const detail = JSON.parse(detailRaw);
  const fileKey = Object.keys(detail.files).find((n) =>
    n.startsWith('human_benchmark_phd_archive')
  );
  const fileObj = detail.files[fileKey];
  if (!fileObj || !fileObj.content) {
    console.error(`Gist ${target.id} missing inline content for ${fileKey}.`);
    process.exit(1);
  }

  fs.mkdirSync(OUT_DIR, { recursive: true });
  fs.writeFileSync(OUT_PATH, fileObj.content, 'utf8');

  const archive = JSON.parse(fileObj.content);
  const answered = archive.totalAnswered ?? archive.history?.length ?? 0;
  const critiquesCount = Object.keys(archive.critiques ?? {}).length;
  const milestonesCount = (archive.milestones ?? []).length;

  console.log(`Saved latest archive from Gist ${target.id} (${fileKey})`);
  console.log(`  -> ${OUT_PATH}`);
  console.log(`  -> User: ${archive.displayName} | Answered: ${answered} | Critiques: ${critiquesCount} | Milestones: ${milestonesCount}`);
}

main();
