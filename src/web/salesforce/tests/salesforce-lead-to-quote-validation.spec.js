/**
 * Salesforce Lead to Quote Validation - Data-Driven Test Spec
 *
 * Flow:
 * 1. [SETUP] Create a Lead and convert it to an Opportunity through the UI (runs once)
 * 2. For every test case in the JSON data file:
 *    - create a fresh Quote on the Opportunity (Zoom price book) via API
 *    - add the Quote Line Item via API (bypasses Shadow DOM)
 *    - positive cases: compare actual Subtotal / Discount / Total from Salesforce with expected values
 *    - negative cases: verify Salesforce rejects the line item with the expected error
 *
 * Test Data Sources:
 * - JSON: src/shared/data/salesforce-quote-validation-data.json (drives the tests, 14 cases)
 * - CSV:  src/shared/data/quote-validation-testcases.csv (TestRail source, IDs cross-checked by the META test)
 *
 * Reporting: after a run, execute `node scripts/sync-quote-validation-results.js`
 * to update TestRail (section 9 cases + a new run) and comment on JIRA DZ-2.
 *
 * JIRA Story: DZ-2
 * TestRail Section ID: 9
 */

const { test, expect } = require('../../../shared/fixtures');
const SalesforceLoginPage = require('../pages/salesforce-login.page');
const SalesforceHomePage = require('../pages/salesforce-home.page');
const SalesforceLeadPage = require('../pages/salesforce-lead.page');
const SalesforceAPI = require('../../../shared/integrations/salesforce-api');
const QuoteValidationHelper = require('../../../shared/helpers/quote-validation-helper');
const fs = require('fs');
const path = require('path');

const validationHelper = new QuoteValidationHelper();
const testData = validationHelper.loadTestData();

console.log(`📊 Loaded ${testData.testCases.length} test cases from JSON`);

test.describe('Salesforce Lead to Quote Validation [JIRA: DZ-2]', () => {
  let api;
  let opportunityId;

  // ========================================================================
  // SETUP: Lead -> Opportunity via UI (once), then keep the API session
  // ========================================================================

  test.beforeAll(async ({ browser }) => {
    test.setTimeout(300000);

    const context = await browser.newContext(test.info().project.use);
    const page = await context.newPage();

    const baseUrl = process.env.SALESFORCE_ORG_URL;
    const loginPage = new SalesforceLoginPage(page);
    const homePage = new SalesforceHomePage(page);
    const leadPage = new SalesforceLeadPage(page);

    await loginPage.navigateTo(`${baseUrl}/login`);
    await loginPage.login(process.env.SALESFORCE_USERNAME, process.env.SALESFORCE_PASSWORD);
    await homePage.verifyHomePage();
    await page.keyboard.press('Escape');
    await page.keyboard.press('Escape');

    console.log('\n📝 Creating Lead...');
    const timestamp = Date.now();
    const suffix = Math.floor(Math.random() * 10000);
    const leadData = {
      firstName: `Test_${suffix}`,
      lastName: `Validation_Lead_${timestamp}`,
      company: `Validation_Co_${timestamp}_${suffix}`,
      email: `validation_${timestamp}_${suffix}@test.com`,
      phone: `555-${suffix.toString().padStart(4, '0')}`,
      status: 'Open - Not Contacted',
      leadSource: 'Web'
    };

    await homePage.navigateToObject('Leads');
    await leadPage.clickNew();
    await leadPage.fillLeadForm(leadData);
    await leadPage.clickSave();
    await page.waitForTimeout(2000);

    let leadId = null;
    const savedUrl = page.url();
    const directMatch = savedUrl.match(/\/Lead\/([^\/]+)\//);
    const backgroundMatch = savedUrl.match(/backgroundContext=%2Flightning%2Fr%2F(00Q[^%\/]+)/);
    leadId = directMatch ? directMatch[1] : (backgroundMatch ? backgroundMatch[1] : null);

    if (!leadId) {
      await homePage.navigateToObject('Leads');
      const leadLink = page.locator(`a:has-text("${leadData.lastName}")`).first();
      await leadLink.waitFor({ state: 'visible', timeout: 10000 });
      await leadLink.click();
      await page.waitForTimeout(2000);
      const recordMatch = page.url().match(/\/Lead\/([^\/]+)\//);
      leadId = recordMatch ? recordMatch[1] : null;
    }
    expect(leadId).not.toBeNull();
    console.log(`✅ Lead created: ${leadId}`);

    await page.goto(`${baseUrl}/lightning/r/Lead/${leadId}/view`);
    await page.waitForTimeout(3000);

    console.log('\n🔄 Converting Lead to Opportunity...');
    await leadPage.convertLead({
      createOpportunity: true,
      opportunityName: `Validation_Opportunity_${timestamp}`
    });

    const oppMatch = page.url().match(/\/Opportunity\/([^\/]+)\/view/);
    opportunityId = oppMatch ? oppMatch[1] : await leadPage.getConvertedOpportunityId();
    expect(opportunityId).toBeTruthy();
    console.log(`✅ Opportunity created: ${opportunityId}`);

    const sessionId = await SalesforceAPI.getSessionIdFromPage(page);
    api = new SalesforceAPI(baseUrl, sessionId);
    await context.close();
  });

  // ========================================================================
  // DATA-DRIVEN TESTS - one per test case in the JSON file
  // ========================================================================

  testData.testCases.forEach((testCase) => {
    test(`[${testCase.testId}] ${testCase.scenario}`, async () => {
      test.setTimeout(120000);

      const expected = validationHelper.calculateExpectedValues(testCase);
      const shouldPass = testCase.expectedResult.shouldPass;

      console.log(`\n${'='.repeat(70)}`);
      console.log(`🧪 [${testCase.testId}] ${testCase.scenario}`);
      console.log(`   Product: ${testCase.product} | Qty: ${testCase.quantity} | Discount: ${testCase.discount}% | Justification: "${testCase.justification || '(none)'}"`);
      console.log(`   Expected -> Subtotal: ${expected.subtotal}, Discount: ${expected.discountAmount}, Total: ${expected.totalPrice} | Should pass: ${shouldPass}`);
      console.log(`${'='.repeat(70)}`);

      // Fresh Quote per case so totals are not mixed between cases
      const quote = await api.createRecord('Quote', {
        Name: `Validation_${testCase.testId}_${Date.now()}`,
        OpportunityId: opportunityId,
        Status: 'Draft'
      });

      // Note: the org has no justification field on QuoteLineItem, so justification is not sent
      let apiResponse;
      try {
        const result = await api.addQuoteLineItem({
          quoteId: quote.id,
          productName: testCase.product,
          quantity: testCase.quantity,
          discount: testCase.discount,
          pricebookName: testData.pricebook
        });
        apiResponse = { success: true, id: result.id };
      } catch (error) {
        const sfError = [].concat(error.response?.data || [])[0] || {};
        apiResponse = {
          success: false,
          error: `${sfError.errorCode || ''}: ${sfError.message || error.message}`,
          errorCode: sfError.errorCode || 'UNKNOWN'
        };
        console.log(`   Salesforce response: ${apiResponse.error}`);
      }

      const verdict = validationHelper.validateApiResponse(apiResponse, testCase);
      console.log(`   ${verdict.message}`);
      expect(verdict.passed, `${verdict.message} ${JSON.stringify(verdict.details)}`).toBe(true);

      if (shouldPass) {
        const [item] = await api.query(
          `SELECT Quantity, UnitPrice, Discount, Subtotal, TotalPrice FROM QuoteLineItem WHERE Id = '${apiResponse.id}'`
        );
        const actual = {
          subtotal: item.Subtotal,
          discountAmount: item.Subtotal - item.TotalPrice,
          totalPrice: item.TotalPrice
        };
        console.log(`   Actual   -> Subtotal: ${actual.subtotal}, Discount: ${actual.discountAmount}, Total: ${actual.totalPrice}`);

        expect(item.UnitPrice).toBeCloseTo(testCase.calculations.unitPrice, 2);
        const calc = validationHelper.validateCalculations(actual, expected);
        expect(calc.isValid, calc.errors.join('; ')).toBe(true);
      }
    });
  });

  // ========================================================================
  // META: JSON / CSV test IDs stay aligned (no Salesforce access needed)
  // ========================================================================

  test('[META] Validate test data integrity between JSON and CSV', async () => {
    const csvPath = path.join(__dirname, '../../../shared/data/quote-validation-testcases.csv');
    const csvContent = fs.readFileSync(csvPath, 'utf-8');
    const csvLines = csvContent.split('\n').filter(line => line.trim());

    console.log(`\n📊 CSV contains ${csvLines.length - 1} test cases (excluding header)`);
    console.log(`📊 JSON contains ${testData.testCases.length} test cases`);

    testData.testCases.forEach(testCase => {
      expect(csvContent.includes(testCase.testId), `${testCase.testId} missing in CSV`).toBe(true);
    });
  });
});
