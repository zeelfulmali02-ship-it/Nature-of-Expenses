/**
 * Simple PDF to CSV converter for bank statements
 * Skip PDF processing for now - just return empty CSV
 */

/**
 * Extract text from PDF and convert to CSV format
 * @param {Buffer} pdfBuffer - PDF file buffer
 * @returns {Promise<string>} - CSV formatted text
 */
async function convertPDFToCSV(pdfBuffer) {
  try {
    // For now, return a message that PDF processing is not available
    // User should convert PDF to CSV manually or use CSV upload
    throw new Error('PDF processing temporarily unavailable. Please convert your PDF to CSV format and upload the CSV file instead.');
  } catch (error) {
    throw new Error(`PDF to CSV conversion failed: ${error.message}`);
  }
}
    
    // Find transaction lines with date and amount patterns
    const lines = text.split('\n').map(line => line.trim()).filter(line => line.length > 0);
    const csvLines = ['Date,Amount,Mode,Description']; // CSV header
    
    // Patterns to match transactions - Enhanced for more bank formats including 2-digit years
    const datePatterns = [
      /\b(\d{1,2}[-\/]\d{1,2}[-\/]\d{2,4})\b/,  // DD-MM-YYYY or DD-MM-YY or DD/MM/YYYY
      /\b(\d{4}[-\/]\d{1,2}[-\/]\d{1,2})\b/,    // YYYY-MM-DD or YYYY/MM/DD
      /\b(\d{1,2}\s+(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)\s+\d{2,4})\b/i // DD Mon YYYY/YY
    ];
    
    const amountPatterns = [
      /\b(\d{1,3}(?:,\d{3})*\.\d{2})\b/g,      // 1,234.56
      /\b(\d+\.\d{2})\b/g,                      // 123.45
      /\b(\d{1,3}(?:,\d{3})*)\b/g               // 1,234 (no decimals)
    ];
    
    for (const line of lines) {
      let dateMatch = null;
      let dateFound = null;
      
      // Try different date patterns
      for (const pattern of datePatterns) {
        dateMatch = line.match(pattern);
        if (dateMatch) {
          dateFound = dateMatch[1];
          break;
        }
      }
      
      if (!dateFound) continue;
      
      let amountMatches = [];
      // Try different amount patterns
      for (const pattern of amountPatterns) {
        const matches = line.match(pattern);
        if (matches) {
          amountMatches = matches;
          break;
        }
      }
      
      if (dateFound && amountMatches.length > 0) {
        // Look for debit indicators and payment keywords - Enhanced
        const isDebit = /debit|dr|withdrawal|paid|transfer|payment|purchase|bill|charge/i.test(line);
        const isCredit = /credit|cr|deposit|salary|refund|cashback/i.test(line);
        const isUPI = /upi|imps|neft|rtgs|online|digital|paytm|gpay|phonepe|bhim/i.test(line);
        
        // Only process debit transactions, skip credits
        if (isDebit && !isCredit && amountMatches.length > 0) {
          // Take the first reasonable amount
          const amounts = amountMatches
            .map(a => parseFloat(a.replace(/,/g, '')))
            .filter(a => a > 0 && a < 500000); // Increased range for larger transactions
          
          if (amounts.length > 0) {
            const amount = amounts[0];
            
            // Normalize date format to DD-MM-YYYY
            let normalizedDate = dateFound;
            try {
              // Convert various date formats to DD-MM-YYYY
              if (/\d{4}[-\/]\d{1,2}[-\/]\d{1,2}/.test(dateFound)) {
                // YYYY-MM-DD to DD-MM-YYYY
                const parts = dateFound.split(/[-\/]/);
                normalizedDate = `${parts[2].padStart(2, '0')}-${parts[1].padStart(2, '0')}-${parts[0]}`;
              } else if (/\d{1,2}[-\/]\d{1,2}[-\/]\d{2}$/.test(dateFound)) {
                // DD-MM-YY to DD-MM-YYYY (assume 20xx for YY)
                const parts = dateFound.split(/[-\/]/);
                const year = parseInt(parts[2]) < 50 ? `20${parts[2]}` : `19${parts[2]}`;
                normalizedDate = `${parts[0].padStart(2, '0')}-${parts[1].padStart(2, '0')}-${year}`;
              } else if (/\d{1,2}\s+(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)\s+\d{2,4}/i.test(dateFound)) {
                // DD Mon YYYY/YY to DD-MM-YYYY
                const monthMap = {
                  'jan': '01', 'feb': '02', 'mar': '03', 'apr': '04', 'may': '05', 'jun': '06',
                  'jul': '07', 'aug': '08', 'sep': '09', 'oct': '10', 'nov': '11', 'dec': '12'
                };
                const parts = dateFound.split(/\s+/);
                const day = parts[0].padStart(2, '0');
                const month = monthMap[parts[1].toLowerCase()];
                let year = parts[2];
                if (year.length === 2) {
                  year = parseInt(year) < 50 ? `20${year}` : `19${year}`;
                }
                normalizedDate = `${day}-${month}-${year}`;
              }
            } catch (e) {
              // Keep original date if conversion fails
            }
            
            // Extract description (remove date and amount patterns)
            let description = line;
            datePatterns.forEach(pattern => {
              description = description.replace(pattern, '');
            });
            amountPatterns.forEach(pattern => {
              description = description.replace(pattern, '');
            });
            description = description.replace(/\s+/g, ' ').trim();
            
            // Clean up description
            description = description.substring(0, 100);
            if (!description || description.length < 3) description = 'Bank Import';
            
            // Determine payment mode
            const mode = isUPI ? 'UPI' : 'UPI'; // Default to UPI for now
            csvLines.push(`${normalizedDate},${amount},${mode},"${description}"`);
          }
        }
      }
    }
    
    return csvLines.join('\n');
  } catch (error) {
    throw new Error(`PDF to CSV conversion failed: ${error.message}`);
  }
}

module.exports = {
  convertPDFToCSV
};