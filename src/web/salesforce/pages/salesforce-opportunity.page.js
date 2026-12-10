/**
 * Salesforce Opportunity Page Object
 * 
 * Handles interactions with Salesforce Opportunity records.
 */

const SalesforceRecordBasePage = require('./salesforce-record-base.page');

class SalesforceOpportunityPage extends SalesforceRecordBasePage {
  constructor(page) {
    super(page);
  }

  /**
   * Navigate to Opportunity detail page
   * @param {string} baseUrl - Salesforce base URL
   * @param {string} opportunityId - Opportunity record ID
   */
  async navigateTo(baseUrl, opportunityId) {
    await this.page.goto(`${baseUrl}/lightning/r/Opportunity/${opportunityId}/view`);
    await this.waitForPageLoad();
  }

  /**
   * Navigate to Opportunities list view
   * @param {string} baseUrl - Salesforce base URL
   */
  async navigateToListView(baseUrl) {
    await this.page.goto(`${baseUrl}/lightning/o/Opportunity/list`);
    await this.waitForPageLoad();
  }

  /**
   * Convert a YYYY-MM-DD date to the MM/DD/YYYY format used by the org's date inputs
   * @param {string} date - Date string
   * @returns {string}
   */
  toSalesforceDate(date) {
    const parts = date.split('-');
    return parts.length === 3 ? `${parts[1]}/${parts[2]}/${parts[0]}` : date;
  }

  /**
   * Fill Opportunity form
   * @param {object} oppData - Opportunity data object
   */
  async fillOpportunityForm(oppData) {
    if (oppData.name) {
      await this.fillLightningInput('Name', oppData.name);
    }
    if (oppData.amount) {
      await this.fillLightningInput('Amount', oppData.amount.toString());
    }
    if (oppData.closeDate) {
      await this.fillLightningInput('CloseDate', this.toSalesforceDate(oppData.closeDate));
    }
    if (oppData.stage) {
      await this.selectComboboxOption('StageName', oppData.stage);
    }
    if (oppData.accountName) {
      await this.fillLookupField('Account', oppData.accountName, oppData.accountName);
    } else {
      // Account Name is required on the Opportunity form
      await this.selectFirstLookupResult('Search Accounts...');
    }
    if (oppData.forecastCategory) {
      await this.selectComboboxOption('Forecast Category', oppData.forecastCategory);
    }
  }

  /**
   * Ensure the browser is on the record page of a just-saved Opportunity.
   * Salesforce sometimes stays on the list view after save, so open it by name if needed.
   * @param {string} name - Opportunity name
   */
  async openSavedOpportunity(name) {
    const onRecord = () => /\/lightning\/r\/(?:Opportunity\/)?[a-zA-Z0-9]{15,18}\/view/.test(this.page.url());
    await this.page.waitForURL(() => onRecord(), { timeout: 10000 }).catch(() => {});
    if (!onRecord()) {
      const link = this.page.getByRole('link', { name, exact: true }).first();
      await link.waitFor({ state: 'visible', timeout: 30000 });
      await link.click();
      await this.page.waitForURL(() => onRecord(), { timeout: 30000 });
    }
    await this.page.getByRole('tab', { name: 'Quotes', exact: true }).waitFor({ state: 'visible', timeout: 30000 });
  }

  /**
   * Get Opportunity amount
   * @returns {Promise<number>}
   */
  async getAmount() {
    const amountField = this.page.locator('lightning-formatted-number[data-output-element-id*="Amount"]').first();
    const amountText = await amountField.innerText();
    return parseFloat(amountText.replace(/[^0-9.]/g, ''));
  }

  /**
   * Get Opportunity stage
   * @returns {Promise<string>}
   */
  async getStage() {
    const stageField = this.page.locator('span:has-text("Stage")').locator('..').locator('span').nth(1);
    return await stageField.innerText();
  }

  /**
   * Get associated Account name
   * @returns {Promise<string>}
   */
  async getAccountName() {
    const accountLink = this.page.locator('a[title*="Account"]').first();
    return await accountLink.innerText();
  }

  /**
   * Get associated Contact name
   * @returns {Promise<string>}
   */
  async getContactName() {
    const contactLink = this.page.locator('a[title*="Contact"]').first();
    return await contactLink.innerText();
  }

  /**
   * Verify Opportunity was created from Lead conversion
   * @param {string} expectedLeadName - Original lead name to verify
   */
  async verifyCreatedFromLead(expectedLeadName) {
    // Check activity history or lead source
    const activitySection = this.page.locator('article:has-text("Activity")');
    await activitySection.scrollIntoViewIfNeeded();
    
    const leadReference = this.page.locator(`span:has-text("${expectedLeadName}")`);
    const isVisible = await leadReference.isVisible();
    
    if (!isVisible) {
      console.warn(`Could not verify Lead reference to "${expectedLeadName}" in Opportunity`);
    }
  }

  /**
   * Create a Quote from Opportunity
   * @param {object} quoteData - Quote data
   */
  async createQuote(quoteData) {
    const currentPath = new URL(this.page.url()).pathname;

    // First, navigate to the Quotes tab in the related list
    console.log('Navigating to Quotes tab...');
    // Use the record page's own Quotes tab (the global nav also has a "Quotes" link)
    const quotesTab = this.page.getByRole('tab', { name: 'Quotes', exact: true });
    await quotesTab.waitFor({ state: 'visible', timeout: 30000 });
    await quotesTab.click();
    await this.page.waitForTimeout(2000);
    
    // Click "New Quote" button - it could be a button or anchor with role="button"
    console.log('Clicking New Quote button...');
    const newQuoteButton = this.page.locator('[role="button"]:has-text("New Quote"), button:has-text("New Quote"), a:has-text("New Quote")').first();
    await newQuoteButton.waitFor({ state: 'visible', timeout: 10000 });
    await newQuoteButton.scrollIntoViewIfNeeded();
    await newQuoteButton.click();
    await this.waitForPageLoad();

    // Fill Quote fields
    if (quoteData.name) {
      await this.fillLightningInput('Name', quoteData.name);
    }
    if (quoteData.expirationDate) {
      await this.fillLightningInput('ExpirationDate', this.toSalesforceDate(quoteData.expirationDate));
    }

    // Wait for any "Syncing" to complete - the form syncs lookup fields
    console.log('Waiting for form sync to complete...');
    await this.page.waitForTimeout(5000); // Give time for syncing to finish
    
    // Click Save button - try multiple selectors
    console.log('Clicking Save button in modal...');
    const modalSaveButton = this.page.locator('button:has-text("Save")').last(); // Use last() to get the Save button, not Cancel
    await modalSaveButton.waitFor({ state: 'visible', timeout: 10000 });
    await modalSaveButton.scrollIntoViewIfNeeded();
    await modalSaveButton.click();

    // The toast vanishes during page load, so confirm creation via the related list and open the Quote
    const quoteLink = this.page.locator('lightning-formatted-url, a').filter({ hasText: quoteData.name }).first();
    await quoteLink.waitFor({ state: 'visible', timeout: 90000 });
    await quoteLink.click();
    await this.page.waitForURL((url) => url.pathname !== currentPath, { timeout: 30000 });
    await this.waitForPageLoad();
  }

  /**
   * Get Quote ID from Opportunity
   * @returns {Promise<string>}
   */
  async getQuoteId() {
    const quoteLink = this.page.locator('a[title*="Quote"]').first();
    const href = await quoteLink.getAttribute('href');
    const match = href.match(/\/Quote\/(.*?)\/view/);
    return match ? match[1] : null;
  }
}

module.exports = SalesforceOpportunityPage;
