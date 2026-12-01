/**
 * Seed awal dari file Excel di folder ./data (tanpa perlu kredensial Google).
 *   npm run seed
 */
process.env.SHEETS_SOURCE = 'xlsx';
require('../src/cli/sync');
