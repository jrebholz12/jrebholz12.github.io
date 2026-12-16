// The Terms and Privacy versions recorded with each acceptance must be the pages' "Last updated" dates.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const source = fs.readFileSync(path.join(__dirname, '..', 'consents.js'), 'utf8');
const constant = (name) => source.match(new RegExp(`const ${name} = '([0-9-]+)'`))[1];
function pageDate(file) {
  const html = fs.readFileSync(path.join(__dirname, '..', '..', file), 'utf8');
  const [, month, day, year] = html.match(/[Ll]ast updated ([A-Za-z]+) (\d+), (\d{4})/);
  return `${year}-${String(MONTHS.indexOf(month) + 1).padStart(2, '0')}-${day.padStart(2, '0')}`;
}

test('Terms version matches terms.html', () => assert.equal(constant('TERMS_VERSION'), pageDate('terms.html')));
test('Privacy version matches privacy.html', () => assert.equal(constant('PRIVACY_VERSION'), pageDate('privacy.html')));
