/**
 * Sync Quote Validation Results to TestRail and JIRA
 *
 * 1. Aligns the TestRail cases (section TESTRAIL_SECTION_ID) with quote-validation-testcases.csv
 *    (updates the newest existing case per Test ID, creates missing ones).
 * 2. Creates a TestRail run with the results of salesforce-lead-to-quote-validation.spec.js
 *    read from test-results/quote-validation-results.json. Produce it with:
 *      $env:PLAYWRIGHT_JSON_OUTPUT_NAME='test-results/quote-validation-results.json'
 *      npx playwright test src/web/salesforce/tests/salesforce-lead-to-quote-validation.spec.js --reporter=list,json
 * 3. Posts a summary comment on the JIRA story.
 *
 * Why not the Playwright TestRail reporter: it reads "[C005]" as TestRail case id 5, but here
 * "C005" is a data-driven test id, so results are mapped by title here instead.
 *
 * Usage:
 *   node scripts/sync-quote-validation-results.js            # sync for real
 *   node scripts/sync-quote-validation-results.js --dry-run  # print what would be sent
 *   Optional: JIRA story override via --jira=DZ-2
 */

require('dotenv').config();
const fs = require('fs');
const path = require('path');
const axios = require('axios');

const DRY_RUN = process.argv.includes('--dry-run');
const JIRA_KEY = (process.argv.find(a => a.startsWith('--jira=')) || '--jira=DZ-2').split('=')[1];
const RESULTS_FILE = path.join(__dirname, '../test-results/quote-validation-results.json');
const CSV_FILE = path.join(__dirname, '../src/shared/data/quote-validation-testcases.csv');
const SPEC_MARKER = 'salesforce-lead-to-quote-validation.spec.js';

const { TESTRAIL_HOST, TESTRAIL_USER, TESTRAIL_API_KEY, TESTRAIL_PROJECT_ID, TESTRAIL_SUITE_ID, TESTRAIL_SECTION_ID } = process.env;

const testrail = axios.create({
  baseURL: `${TESTRAIL_HOST}/index.php?/api/v2`,
  auth: { username: TESTRAIL_USER, password: TESTRAIL_API_KEY },
  headers: { 'Content-Type': 'application/json' },
});

const stripAnsi = (s = '') => s.replace(/\x1b\[[0-9;]*m/g, '');

// ---------------------------------------------------------------- CSV
function splitCsvLine(line) {
  const out = [];
  let cur = '';
  let quoted = false;
  for (const ch of line) {
    if (ch === '"') quoted = !quoted;
    else if (ch === ',' && !quoted) { out.push(cur); cur = ''; }
    else cur += ch;
  }
  out.push(cur);
  return out;
}

function readCsvCases() {
  const lines = fs.readFileSync(CSV_FILE, 'utf-8').split(/\r?\n/).filter(l => l.trim());
  const headers = splitCsvLine(lines[0]).map(h => h.trim());
  return lines.slice(1).map(line => {
    const values = splitCsvLine(line);
    return Object.fromEntries(headers.map((h, i) => [h, (values[i] || '').trim()]));
  });
}

// ---------------------------------------------------------------- Playwright results
function collectResults(suites, out = []) {
  for (const suite of suites || []) {
    for (const spec of suite.specs || []) {
      const test = spec.tests && spec.tests[0];
      const result = test && test.results && test.results[test.results.length - 1];
      if (!result) continue;
      const stdout = (result.stdout || []).map(o => o.text || '').join('');
      const idMatch = spec.title.match(/^\[([A-Za-z0-9-]+)\]/);
      out.push({
        testId: idMatch ? idMatch[1] : null,
        title: spec.title,
        file: spec.file || '',
        status: result.status,
        duration: result.duration || 0,
        error: stripAnsi((result.error && result.error.message) || '').split('\n').slice(0, 4).join(' ').trim(),
        expectedLine: (stdout.match(/Expected ->.*$/m) || [''])[0].trim(),
        actualLine: (stdout.match(/Actual\s+->.*$/m) || [''])[0].trim(),
        salesforceLine: (stdout.match(/Salesforce response:.*$/m) || [''])[0].trim(),
      });
    }
    collectResults(suite.suites, out);
  }
  return out;
}

// ---------------------------------------------------------------- TestRail
function buildCaseBody(row) {
  const shouldPass = row['Should Pass'] === 'TRUE';
  const steps = [
    { content: 'Log in to Salesforce Lightning', expected: 'Home page is displayed' },
    { content: 'Create a Lead and convert it to an Opportunity', expected: 'Lead converted; Opportunity created' },
    { content: 'Create a Quote on the Opportunity using the "Zoom" price book', expected: 'Quote created with Zoom price book' },
    {
      content: `Add Quote Line Item:\n- Product: ${row.Product}\n- Quantity: ${row.Quantity}\n- Unit Price: ${row['Unit Price']}\n- Discount %: ${row['Discount %']}\n- Justification: ${row.Justification || '(empty)'}`,
      expected: shouldPass
        ? `Line item saved.\n- Subtotal: ${row['Expected Subtotal']}\n- Discount Amount: ${row['Expected Discount']}\n- Total Price: ${row['Expected Total']}`
        : `Line item rejected: ${row['Expected Error']}`,
    },
  ];
  return {
    title: `[${row['Test ID']}] ${row.Scenario}`,
    type_id: 1,
    priority_id: shouldPass ? 3 : 4,
    refs: JIRA_KEY,
    custom_preconds: 'User is logged in to Salesforce with appropriate permissions; "Zoom" price book contains Zoom Prod 1/2/3',
    custom_steps_separated: steps,
  };
}

async function getSectionCases() {
  const { data } = await testrail.get(`/get_cases/${TESTRAIL_PROJECT_ID}&suite_id=${TESTRAIL_SUITE_ID}&section_id=${TESTRAIL_SECTION_ID}`);
  return Array.isArray(data) ? data : data.cases || [];
}

async function syncCases(rows) {
  const existing = await getSectionCases();
  const caseIdByTestId = {};

  for (const row of rows) {
    const body = buildCaseBody(row);
    const prefix = `[${row['Test ID']}] `;
    // Duplicates exist from earlier imports - use the newest one
    const match = existing.filter(c => c.title.startsWith(prefix)).sort((a, b) => b.id - a.id)[0];

    if (DRY_RUN) {
      console.log(`  [dry-run] ${match ? 'update C' + match.id : 'create'}: ${body.title}`);
      caseIdByTestId[row['Test ID']] = match ? match.id : `new-${row['Test ID']}`;
      continue;
    }
    if (match) {
      await testrail.post(`/update_case/${match.id}`, body);
      caseIdByTestId[row['Test ID']] = match.id;
      console.log(`  ✏️  updated C${match.id}: ${body.title}`);
    } else {
      const { data } = await testrail.post(`/add_case/${TESTRAIL_SECTION_ID}`, body);
      caseIdByTestId[row['Test ID']] = data.id;
      console.log(`  ➕ created C${data.id}: ${body.title}`);
    }
  }
  return caseIdByTestId;
}

function statusId(status) {
  if (status === 'passed') return 1;
  if (status === 'skipped') return 4; // Retest
  return 5; // failed / timedOut / interrupted
}

function resultComment(r) {
  const lines = [`${r.status === 'passed' ? '✅ Passed' : '❌ Failed'} - Playwright (${SPEC_MARKER})`];
  if (r.expectedLine) lines.push(r.expectedLine);
  if (r.actualLine) lines.push(r.actualLine);
  if (r.salesforceLine) lines.push(r.salesforceLine);
  if (r.status !== 'passed' && r.error) lines.push(`Failure: ${r.error}`);
  return lines.join('\n');
}

async function createRunWithResults(results, caseIdByTestId, summary) {
  const mapped = results.filter(r => r.testId && caseIdByTestId[r.testId]);
  const caseIds = [...new Set(mapped.map(r => caseIdByTestId[r.testId]))];
  const runName = `Salesforce Quote Validation (Zoom price book) - ${new Date().toLocaleString('sv-SE').slice(0, 16)}`;
  const description =
    `Automated run of ${SPEC_MARKER}\nOrg: ${process.env.SALESFORCE_ORG_URL}\n` +
    `Result: ${summary.passed} passed, ${summary.failed} failed of ${summary.total}\nJIRA: ${JIRA_KEY}`;

  if (DRY_RUN) {
    console.log(`  [dry-run] create run "${runName}" with ${caseIds.length} case(s)`);
    mapped.forEach(r => console.log(`    ${r.testId} -> ${r.status}`));
    return null;
  }

  const { data: run } = await testrail.post(`/add_run/${TESTRAIL_PROJECT_ID}`, {
    suite_id: Number(TESTRAIL_SUITE_ID),
    name: runName,
    description,
    include_all: false,
    case_ids: caseIds,
  });

  await testrail.post(`/add_results_for_cases/${run.id}`, {
    results: mapped.map(r => ({
      case_id: caseIdByTestId[r.testId],
      status_id: statusId(r.status),
      comment: resultComment(r),
      elapsed: `${Math.max(1, Math.round(r.duration / 1000))}s`,
    })),
  });
  console.log(`  ✅ Run ${run.id} created with ${mapped.length} result(s)`);
  return run;
}

// ---------------------------------------------------------------- JIRA
function adfParagraph(text, strong = false) {
  return { type: 'paragraph', content: [{ type: 'text', text, ...(strong ? { marks: [{ type: 'strong' }] } : {}) }] };
}

function buildJiraComment(results, summary, runUrl, caseIdByTestId) {
  const items = results
    .filter(r => r.testId && r.testId !== 'META')
    .map(r => {
      const icon = r.status === 'passed' ? '✅' : '❌';
      const detail = r.status === 'passed' ? r.actualLine.replace(/^Actual\s+->\s*/, '') : r.salesforceLine || r.error.slice(0, 120);
      return `${icon} [${r.testId}] ${r.title.replace(/^\[[^\]]+\]\s*/, '')}${detail ? ' - ' + detail : ''}`;
    });

  const failed = results.filter(r => r.status !== 'passed' && r.testId);
  const notes = failed.length
    ? 'Failures: Salesforce accepted data the business rules say it must reject (discount >15% without justification, quantity 0 and negative quantity). ' +
      'No validation rules exist on Quote/QuoteLineItem in the org, so these rules still need to be implemented.'
    : 'All scenarios behaved as expected.';

  return {
    body: {
      type: 'doc',
      version: 1,
      content: [
        adfParagraph(`${failed.length ? '⚠️' : '✅'} Salesforce Quote Validation - Automated Test Execution ${new Date().toISOString().slice(0, 10)}`, true),
        adfParagraph(`Spec: ${SPEC_MARKER} | Price book: Zoom (Zoom Prod 1/2/3: 100/200/300)`),
        adfParagraph(`Results: ${summary.passed} passed / ${summary.failed} failed (of ${summary.total})`, true),
        { type: 'bulletList', content: items.map(t => ({ type: 'listItem', content: [adfParagraph(t)] })) },
        adfParagraph(notes),
        adfParagraph(runUrl ? `TestRail run: ${runUrl}` : 'TestRail run: (dry run)'),
      ],
    },
  };
}

async function postJira(payload) {
  const { JiraIntegration } = require('../src/shared/integrations/jira-integration');
  const jira = new JiraIntegration();
  await jira.client.post(`/issue/${JIRA_KEY}/comment`, payload);
  console.log(`  ✅ Comment posted on ${JIRA_KEY}`);
}

// ---------------------------------------------------------------- main
async function main() {
  console.log(`\n🔄 Syncing quote validation results ${DRY_RUN ? '(DRY RUN) ' : ''}-> TestRail + JIRA ${JIRA_KEY}\n`);

  if (!TESTRAIL_HOST || !TESTRAIL_USER || !TESTRAIL_API_KEY) throw new Error('TestRail credentials missing in .env');
  if (!fs.existsSync(RESULTS_FILE)) throw new Error(`Results file not found: ${RESULTS_FILE}`);

  const report = JSON.parse(fs.readFileSync(RESULTS_FILE, 'utf-8'));
  const results = collectResults(report.suites).filter(r => r.file.includes(SPEC_MARKER));
  if (results.length === 0) throw new Error(`No results for ${SPEC_MARKER} in results.json - run the spec first`);

  const scored = results.filter(r => r.testId && r.testId !== 'META');
  const summary = {
    total: scored.length,
    passed: scored.filter(r => r.status === 'passed').length,
    failed: scored.filter(r => r.status !== 'passed').length,
  };
  console.log(`📊 Results: ${summary.passed} passed, ${summary.failed} failed of ${summary.total} data-driven cases (+META)\n`);

  console.log('📋 TestRail cases:');
  const caseIdByTestId = await syncCases(readCsvCases());

  console.log('\n🏃 TestRail run:');
  const run = await createRunWithResults(scored, caseIdByTestId, summary);
  const runUrl = run ? `${TESTRAIL_HOST}/index.php?/runs/view/${run.id}` : null;

  console.log('\n🔗 JIRA:');
  const payload = buildJiraComment(results, summary, runUrl, caseIdByTestId);
  if (DRY_RUN) console.log(JSON.stringify(payload.body.content.map(c => c.content.map(x => x.text || '(list)').join('')), null, 1).slice(0, 1500));
  else await postJira(payload);

  console.log(`\n✅ Done${runUrl ? ` - TestRail run: ${runUrl}` : ''}\n`);
}

main().catch(err => {
  console.error('❌ Sync failed:', err.response?.data ? JSON.stringify(err.response.data) : err.message);
  process.exit(1);
});
