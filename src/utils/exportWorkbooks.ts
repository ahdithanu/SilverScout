import { Lead } from '../types';
import { calculateLBOMetrics, LBOInputs } from './lboMath';

function escapeCsvCell(value: unknown): string {
  const str = value === null || value === undefined ? '' : String(value);
  if (str.includes(',') || str.includes('"') || str.includes('\n')) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

function escapeXml(value: unknown): string {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

/**
 * Exports a filtered M&A lead pipeline to RFC-4180 compliant CSV ready for Excel / Google Sheets.
 */
export function exportPipelineToCsv(leads: Lead[]): string {
  const headers = [
    'Lead ID',
    'Company Name',
    'Industry',
    'Location',
    'Pipeline Stage',
    'Exit Propensity (1-10)',
    'Permit Drop (%)',
    'Revenue ($)',
    'EBITDA ($)',
    'Profit Margin (%)',
    'Valuation Estimate ($)',
    'Owner / Agent',
    'Email',
    'Phone',
    'Financial Verification',
    'Deal Source'
  ];

  const rows = leads.map((l) => [
    l.id,
    l.name,
    l.industry,
    l.location,
    l.status,
    l.exitPropensityScore ?? '',
    l.permitDrop ?? '',
    l.revenue ?? '',
    l.ebitda ?? '',
    l.profitMargin ?? '',
    l.valuationEstimate ?? '',
    l.agentName ?? '',
    l.email ?? l.businessProfile?.email ?? '',
    l.phone ?? l.businessProfile?.phone ?? '',
    (l as any).documentVerified ? 'VERIFIED_PNL' : 'BENCHMARK_ESTIMATE',
    l.dealSourceChannel ?? 'OFF_MARKET_SCOUT'
  ]);

  return [headers.map(escapeCsvCell).join(','), ...rows.map((r) => r.map(escapeCsvCell).join(','))].join('\n');
}

function buildXmlRow(cells: Array<{ value: string | number; type?: 'String' | 'Number'; styleId?: string }>): string {
  const rendered = cells
    .map((c) => {
      const type = c.type || (typeof c.value === 'number' ? 'Number' : 'String');
      const styleAttr = c.styleId ? ` ss:StyleID="${c.styleId}"` : '';
      return `<Cell${styleAttr}><Data ss:Type="${type}">${escapeXml(c.value)}</Data></Cell>`;
    })
    .join('');
  return `<Row>${rendered}</Row>`;
}

/**
 * Generates a multi-worksheet Excel SpreadsheetML (.xls) workbook containing:
 * 1. Executive Summary
 * 2. Sources & Uses
 * 3. 5-Year Debt & Cash Flow Schedule
 * Opens natively in Microsoft Excel, Google Sheets, and Apple Numbers with zero external packages.
 */
export function exportLboModelToExcelXml(lead: Lead, inputs: LBOInputs): string {
  const metrics = calculateLBOMetrics(inputs);
  const purchasePrice = inputs.purchasePrice;
  const seniorDebt = metrics.seniorDebtAmount;
  const sponsorEquity = metrics.sponsorEquity;
  const annualDebtService = Math.round(seniorDebt * (inputs.interestRate / 100) + seniorDebt * 0.05);
  const year1Fcf = Math.round(metrics.adjustedEbitda - annualDebtService);
  const annualRevenue = lead.revenue || metrics.adjustedEbitda * 4.5;
  const annualGrowth = (inputs.revenueGrowth || 6) / 100;

  const summaryRows = [
    buildXmlRow([{ value: `SilverScout SBA 7(a) LBO Model — ${lead.name}`, styleId: 'Header' }]),
    buildXmlRow([{ value: 'Target Industry' }, { value: lead.industry }]),
    buildXmlRow([{ value: 'Location' }, { value: lead.location }]),
    buildXmlRow([{ value: 'Purchase Price ($)' }, { value: Math.round(purchasePrice), type: 'Number', styleId: 'Currency' }]),
    buildXmlRow([{ value: 'Adjusted EBITDA ($)' }, { value: Math.round(metrics.adjustedEbitda), type: 'Number', styleId: 'Currency' }]),
    buildXmlRow([{ value: 'Entry Multiple (x)' }, { value: Number((purchasePrice / Math.max(metrics.adjustedEbitda, 1)).toFixed(2)), type: 'Number' }]),
    buildXmlRow([{ value: 'Year 1 DSCR (x)' }, { value: metrics.dscrYear1, type: 'Number' }]),
    buildXmlRow([{ value: 'Annual Debt Service ($)' }, { value: annualDebtService, type: 'Number', styleId: 'Currency' }]),
    buildXmlRow([{ value: 'Year 1 Free Cash Flow ($)' }, { value: year1Fcf, type: 'Number', styleId: 'Currency' }]),
    buildXmlRow([{ value: 'Projected IRR (%)' }, { value: metrics.irr, type: 'Number' }]),
    buildXmlRow([{ value: 'Projected MOIC (x)' }, { value: metrics.moic, type: 'Number' }])
  ].join('\n');

  const sourcesUsesRows = [
    buildXmlRow([
      { value: 'Capital Structure Component', styleId: 'Header' },
      { value: 'Amount ($)', styleId: 'Header' },
      { value: '% of Purchase Price', styleId: 'Header' },
      { value: 'Terms', styleId: 'Header' }
    ]),
    buildXmlRow([
      { value: 'SBA 7(a) Senior Debt' },
      { value: seniorDebt, type: 'Number', styleId: 'Currency' },
      { value: inputs.seniorDebtPercent, type: 'Number' },
      { value: `${inputs.interestRate}% / ${inputs.holdYears} yr hold` }
    ]),
    buildXmlRow([
      { value: 'Sponsor & LP Equity Injection' },
      { value: sponsorEquity, type: 'Number', styleId: 'Currency' },
      { value: Number(((sponsorEquity / Math.max(purchasePrice, 1)) * 100).toFixed(1)), type: 'Number' },
      { value: `Exit Multiple: ${inputs.exitMultiple}x` }
    ]),
    buildXmlRow([
      { value: 'Total Sources (= Purchase Price)', styleId: 'Header' },
      { value: Math.round(purchasePrice), type: 'Number', styleId: 'Currency' },
      { value: 100, type: 'Number' },
      { value: '100% Funded' }
    ])
  ].join('\n');

  const scheduleRows = [
    buildXmlRow([
      { value: 'Projection Year', styleId: 'Header' },
      { value: 'Projected Revenue ($)', styleId: 'Header' },
      { value: 'Projected EBITDA ($)', styleId: 'Header' },
      { value: 'Total Debt Service ($)', styleId: 'Header' },
      { value: 'Net Free Cash Flow ($)', styleId: 'Header' },
      { value: 'DSCR (x)', styleId: 'Header' }
    ]),
    ...Array.from({ length: Math.max(1, inputs.holdYears || 5) }, (_, i) => i + 1).map((yr) => {
      const rev = Math.round(annualRevenue * Math.pow(1 + annualGrowth, yr - 1));
      const ebitdaYr = Math.round(metrics.adjustedEbitda * Math.pow(1 + annualGrowth, yr - 1));
      const fcf = ebitdaYr - annualDebtService;
      const dscrYr = Number((ebitdaYr / Math.max(annualDebtService, 1)).toFixed(2));
      return buildXmlRow([
        { value: `Year ${yr}` },
        { value: rev, type: 'Number', styleId: 'Currency' },
        { value: ebitdaYr, type: 'Number', styleId: 'Currency' },
        { value: annualDebtService, type: 'Number', styleId: 'Currency' },
        { value: fcf, type: 'Number', styleId: 'Currency' },
        { value: dscrYr, type: 'Number' }
      ]);
    })
  ].join('\n');

  return `<?xml version="1.0"?>
<?mso-application progid="Excel.Sheet"?>
<Workbook xmlns="urn:schemas-microsoft-com:office:spreadsheet"
  xmlns:ss="urn:schemas-microsoft-com:office:spreadsheet">
  <Styles>
    <Style ss:ID="Header"><Font ss:Bold="1"/><Interior ss:Color="#ECFDF5" ss:Pattern="Solid"/></Style>
    <Style ss:ID="Currency"><NumberFormat ss:Format="$#,##0"/></Style>
  </Styles>
  <Worksheet ss:Name="Executive Summary"><Table>${summaryRows}</Table></Worksheet>
  <Worksheet ss:Name="Sources and Uses"><Table>${sourcesUsesRows}</Table></Worksheet>
  <Worksheet ss:Name="5-Year Debt Schedule"><Table>${scheduleRows}</Table></Worksheet>
</Workbook>`;
}

export function triggerBrowserDownload(filename: string, content: string, mimeType: string): void {
  if (typeof window === 'undefined' || typeof document === 'undefined') return;
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}
