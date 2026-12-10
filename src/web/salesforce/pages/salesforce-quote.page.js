/**
 * Salesforce Quote Page Object
 * 
 * Handles interactions with Salesforce Quote records and Quote Line Items.
 */

const SalesforceRecordBasePage = require('./salesforce-record-base.page');

class SalesforceQuotePage extends SalesforceRecordBasePage {
  constructor(page) {
    super(page);
  }

  /**
   * Navigate to Quote detail page
   * @param {string} baseUrl - Salesforce base URL
   * @param {string} quoteId - Quote record ID
   */
  async navigateTo(baseUrl, quoteId) {
    await this.page.goto(`${baseUrl}/lightning/r/Quote/${quoteId}/view`);
    await this.waitForPageLoad();
  }

  /**
   * Navigate to Quotes list view
   * @param {string} baseUrl - Salesforce base URL
   */
  async navigateToListView(baseUrl) {
    await this.page.goto(`${baseUrl}/lightning/o/Quote/list`);
    await this.waitForPageLoad();
  }

  /**
   * Fill Quote form fields
   * @param {object} quoteData - Quote data object
   */
  async fillQuoteForm(quoteData) {
    if (quoteData.name) {
      await this.fillLightningInput('Name', quoteData.name);
    }
    if (quoteData.expirationDate) {
      await this.fillLightningInput('ExpirationDate', quoteData.expirationDate);
    }
    if (quoteData.status) {
      await this.selectComboboxOption('Status', quoteData.status);
    }
  }

  /**
   * Add a Quote Line Item
   * @param {object} lineItemData - Line item data
   */
  async addQuoteLineItem(lineItemData) {
    // Click "Add Products" or "New" button in Related List
    console.log('Looking for Add Products button...');
    const addProductsButton = this.page.locator('a[title="Add Products"], button:has-text("Add Products")').first();
    await addProductsButton.waitFor({ state: 'visible', timeout: 15000 });
    await addProductsButton.click();
    console.log('Clicked Add Products button');
    
    // Wait for "Choose Price Book" modal to appear
    await this.page.waitForTimeout(3000);
    console.log('Looking for Price Book modal...');
    
    // The Price Book modal always appears - wait for it and click Save
    const saveButton = this.page.locator('div.slds-modal__footer button:has-text("Save"), button:has-text("Save")').last();
    const saveVisible = await saveButton.isVisible({ timeout: 10000 });
    
    if (saveVisible) {
      console.log('Found Save button in modal, clicking...');
      await saveButton.click();
      console.log('Clicked Save button for Price Book');
      await this.page.waitForTimeout(5000); // Wait for product selection page to load
    } else {
      console.log('Save button not found, modal may not have appeared');
    }
    
    console.log('Waiting for product search interface...');

    // Search for product
    if (lineItemData.product) {
      console.log(`Searching for product: ${lineItemData.product}`);
      const searchInput = this.page.locator('div.slds-modal__container input[placeholder*="Search Products"]').first();
      await searchInput.waitFor({ state: 'visible', timeout: 15000 });
      await searchInput.click(); // Click to focus
      await searchInput.fill(lineItemData.product);
      await this.page.keyboard.press('Enter');
      await this.page.waitForTimeout(3000); // Wait for search results to load in table
      
      // Select product from table using checkbox (use JavaScript like Lead conversion)
      console.log(`Selecting product from table: ${lineItemData.product}`);
      
      // Try force click first as it might trigger the UI properly
      const checkboxLocator = this.page.locator(`tr:has-text("${lineItemData.product}") input[type="checkbox"]`).first();
      const checkboxVisible = await checkboxLocator.isVisible({ timeout: 5000 }).catch(() => false);
      
      if (checkboxVisible) {
        try {
          await checkboxLocator.check({ force: true });
          console.log('Product checkbox checked with force');
        } catch (e) {
          // Fallback to JavaScript if force doesn't work
          console.log('Force click failed, using JavaScript...');
          await this.page.evaluate((productName) => {
            const xpath = `//tr[contains(., "${productName}")]//input[@type="checkbox"]`;
            const checkbox = document.evaluate(xpath, document, null, XPathResult.FIRST_ORDERED_NODE_TYPE, null).singleNodeValue;
            if (checkbox) {
              checkbox.checked = true;
              checkbox.dispatchEvent(new Event('change', { bubbles: true }));
              checkbox.dispatchEvent(new Event('input', { bubbles: true }));
              checkbox.dispatchEvent(new Event('click', { bubbles: true }));
            }
          }, lineItemData.product);
          console.log('Product checkbox checked via JavaScript');
        }
      } else {
        console.log('Checkbox not visible, using JavaScript...');
        await this.page.evaluate((productName) => {
          const xpath = `//tr[contains(., "${productName}")]//input[@type="checkbox"]`;
          const checkbox = document.evaluate(xpath, document, null, XPathResult.FIRST_ORDERED_NODE_TYPE, null).singleNodeValue;
          if (checkbox) {
            checkbox.checked = true;
            checkbox.dispatchEvent(new Event('change', { bubbles: true }));
            checkbox.dispatchEvent(new Event('input', { bubbles: true }));
            checkbox.dispatchEvent(new Event('click', { bubbles: true }));
          }
        }, lineItemData.product);
        console.log('Product checkbox checked via JavaScript');
      }
      
      console.log('Product checkbox checked');
      await this.page.waitForTimeout(2000); // Wait for UI to react to checkbox change
      
      // Click Next button (wait for it to become enabled after checkbox selection)
      console.log('Waiting for Next button to become enabled...');
      const nextButton = this.page.locator('button:has-text("Next"):not([disabled])').last();
      await nextButton.waitFor({ state: 'visible', timeout: 15000 });
      console.log('Next button is now enabled, clicking...');
      await nextButton.click();
      console.log('Clicked Next button');
      
      // Wait for quantity/discount form to load
      await this.page.waitForTimeout(5000); // Increased wait
      
      // Wait for the edit form to load after Next button
      await this.page.waitForTimeout(3000);
      
      // Take screenshot for debugging
      await this.page.screenshot({ path: 'quote-line-item-form.png', fullPage: true });
      console.log('Screenshot saved: quote-line-item-form.png');
    }

    // The "Edit Selected Quote Line Items" grid uses inline-edit cells
    if (lineItemData.quantity !== undefined) {
      await this.setLineItemCell('Quantity', lineItemData.quantity);
    }
    if (lineItemData.discount !== undefined) {
      await this.setLineItemCell('Discount (Percentage)', lineItemData.discount);
    }

    // Click Save button in modal footer
    console.log('\n💾 Saving quote line item...');
    await this.page.waitForTimeout(1000);
    const lineSaveButton = this.page.locator('div.slds-modal__footer button:has-text("Save"), div[role="dialog"] button:has-text("Save")').last();
    await lineSaveButton.click();
    console.log('✓ Clicked Save button');
    
    // Wait for modal to close
    await this.page.locator('div.slds-modal__container').waitFor({ state: 'hidden', timeout: 30000 });
  }

  /**
   * Verify the Quote Line Items related list shows the expected number of items
   * @param {number} expectedCount - Expected line item count
   */
  async verifyLineItemCount(expectedCount) {
    const header = this.page.getByRole('heading', { name: `Quote Line Items (${expectedCount})` }).first();
    await header.waitFor({ state: 'visible', timeout: 30000 });
  }

  /**
   * Set a value in the "Edit Selected Quote Line Items" inline-edit grid
   * @param {string} columnLabel - Column label (e.g. "Quantity", "Discount (Percentage)")
   * @param {string|number} value - Value to enter
   */
  async setLineItemCell(columnLabel, value) {
    await this.page.getByRole('gridcell').filter({ hasText: `Edit ${columnLabel}` }).first().click();
    // Only the cell being edited exposes a text input; the range inputs are column resizers
    const input = this.page.locator('div.slds-modal__container input:not([type="range"]):not([type="checkbox"]):not([type="file"]):visible').first();
    await input.waitFor({ state: 'visible', timeout: 10000 });
    await input.fill(String(value));
    await input.press('Enter');
  }

  /**
   * Edit Quote Line Item
   * @param {string} productName - Product name to identify the line item
   * @param {object} updates - Fields to update
   */
  async editQuoteLineItem(productName, updates) {
    // Find the line item row and click Edit
    const rowLocator = this.page.locator(`tr:has-text("${productName}")`);
    await rowLocator.locator('a[title="Edit"]').click();
    await this.waitForPageLoad();

    // Update fields
    if (updates.quantity !== undefined) {
      await this.fillLightningInput('Quantity', updates.quantity.toString());
    }
    if (updates.discount !== undefined) {
      await this.fillLightningInput('Discount', updates.discount.toString());
    }
    if (updates.justification) {
      await this.fillLightningTextarea('Justification__c', updates.justification);
    }

    await this.clickSave();
  }

  /**
   * Submit Quote for Approval
   */
  async submitForApproval() {
    // Click "Submit for Approval" button
    await this.page.locator('button:has-text("Submit for Approval")').click();
    
    // Handle any confirmation modal
    const modal = this.page.locator('div.slds-modal');
    if (await modal.isVisible()) {
      await this.page.locator('div.slds-modal button:has-text("Submit")').click();
    }
    
    await this.waitForPageLoad();
    await this.verifySuccessToast('submitted for approval');
  }

  /**
   * Get Quote approval status
   * @returns {Promise<string>}
   */
  async getApprovalStatus() {
    const statusField = this.page.locator('lightning-formatted-text:has-text("Approval Status")').locator('..').locator('span').nth(1);
    return await statusField.innerText();
  }

  /**
   * Approve Quote (as approver)
   */
  async approveQuote() {
    await this.page.locator('button:has-text("Approve")').click();
    await this.waitForPageLoad();
    await this.verifySuccessToast('approved');
  }

  /**
   * Reject Quote (as approver)
   * @param {string} comments - Rejection comments
   */
  async rejectQuote(comments) {
    await this.page.locator('button:has-text("Reject")').click();
    
    // Fill rejection comments
    const commentsField = this.page.locator('textarea[placeholder*="Comments"]').first();
    await commentsField.fill(comments);
    
    await this.page.locator('button:has-text("Reject")').nth(1).click();
    await this.waitForPageLoad();
    await this.verifySuccessToast('rejected');
  }

  /**
   * Verify validation error message
   * @param {string} expectedError - Expected error message text
   */
  async verifyValidationError(expectedError) {
    const errorElement = this.page.locator('div.slds-form-element__help, ul.errorsList').first();
    await errorElement.waitFor({ state: 'visible', timeout: 5000 });
    const errorText = await errorElement.innerText();
    
    if (!errorText.includes(expectedError)) {
      throw new Error(`Expected validation error to include "${expectedError}", but got "${errorText}"`);
    }
  }

  /**
   * Get total discount percentage for Quote
   * @returns {Promise<number>}
   */
  async getTotalDiscount() {
    const discountField = this.page.locator('span:has-text("Total Discount")').locator('..').locator('span').nth(1);
    const discountText = await discountField.innerText();
    return parseFloat(discountText.replace('%', ''));
  }

  /**
   * Verify Quote is in approval process
   * @param {string} expectedStatus - Expected approval status
   */
  async verifyApprovalStatus(expectedStatus) {
    const actualStatus = await this.getApprovalStatus();
    if (!actualStatus.includes(expectedStatus)) {
      throw new Error(`Expected approval status to include "${expectedStatus}", but got "${actualStatus}"`);
    }
  }

  /**
   * View approval history
   * @returns {Promise<Array>} - Array of approval history entries
   */
  async getApprovalHistory() {
    // Navigate to approval history related list
    const approvalHistorySection = this.page.locator('article:has-text("Approval History")');
    await approvalHistorySection.scrollIntoViewIfNeeded();
    
    // Get all rows
    const rows = await this.page.locator('article:has-text("Approval History") table tbody tr').all();
    const history = [];
    
    for (const row of rows) {
      const cells = await row.locator('td').allInnerTexts();
      history.push({
        date: cells[0],
        status: cells[1],
        approver: cells[2],
        comments: cells[3] || ''
      });
    }
    
    return history;
  }
}

module.exports = SalesforceQuotePage;
