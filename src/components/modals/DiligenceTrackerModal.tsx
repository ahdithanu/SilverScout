import React, { useState, useEffect } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import { ClipboardCheck, AlertTriangle, Plus, CheckCircle2, X, FileCheck2 } from 'lucide-react';
import { Lead } from '../../types';
import { getClientAuthToken } from '../../services/geminiService';

interface DiligenceTrackerModalProps {
  lead: Lead | null;
  fundId?: string;
  onClose: () => void;
}

const STATUS_STYLES: Record<string, string> = {
  REQUESTED: 'bg-zinc-100 text-zinc-700 border-zinc-200',
  RECEIVED: 'bg-blue-100 text-blue-800 border-blue-200',
  VERIFIED: 'bg-emerald-100 text-emerald-800 border-emerald-200',
  RED_FLAG: 'bg-red-100 text-red-800 border-red-200',
  N_A: 'bg-zinc-50 text-zinc-400 border-zinc-200'
};

export const DiligenceTrackerModal: React.FC<DiligenceTrackerModalProps> = ({
  lead,
  fundId = 'redwood-cap',
  onClose
}) => {
  const [summary, setSummary] = useState<any>(null);
  const [categoryFilter, setCategoryFilter] = useState<string>('ALL');
  const [newTitle, setNewTitle] = useState('');
  const [newCategory, setNewCategory] = useState('FINANCIAL_QOFE');
  const [loading, setLoading] = useState(false);

  const loadChecklist = async () => {
    if (!lead) return;
    setLoading(true);
    try {
      const token = await getClientAuthToken(fundId);
      const res = await fetch(`/api/funds/${encodeURIComponent(fundId)}/deals/${encodeURIComponent(lead.id)}/diligence`, {
        headers: token ? { Authorization: `Bearer ${token}` } : {}
      });
      if (res.ok) {
        setSummary(await res.json());
      }
    } catch (err) {
      console.error('Failed to load diligence checklist:', err);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (lead) {
      loadChecklist();
    } else {
      setSummary(null);
    }
  }, [lead?.id, fundId]);

  const handleStatusChange = async (itemId: string, status: string) => {
    if (!lead) return;
    try {
      const token = await getClientAuthToken(fundId);
      const res = await fetch(
        `/api/funds/${encodeURIComponent(fundId)}/deals/${encodeURIComponent(lead.id)}/diligence/${encodeURIComponent(itemId)}`,
        {
          method: 'PUT',
          headers: {
            'Content-Type': 'application/json',
            ...(token ? { Authorization: `Bearer ${token}` } : {})
          },
          body: JSON.stringify({ status })
        }
      );
      if (res.ok) {
        setSummary(await res.json());
      }
    } catch (err) {
      console.error('Failed to update diligence item:', err);
    }
  };

  const handleAddItem = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!lead || !newTitle.trim()) return;
    try {
      const token = await getClientAuthToken(fundId);
      const res = await fetch(`/api/funds/${encodeURIComponent(fundId)}/deals/${encodeURIComponent(lead.id)}/diligence`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(token ? { Authorization: `Bearer ${token}` } : {})
        },
        body: JSON.stringify({
          title: newTitle.trim(),
          category: newCategory,
          priority: 'HIGH'
        })
      });
      if (res.ok) {
        setSummary(await res.json());
        setNewTitle('');
      }
    } catch (err) {
      console.error('Failed to add custom diligence item:', err);
    }
  };

  const items = summary?.items || [];
  const filteredItems =
    categoryFilter === 'ALL' ? items : items.filter((i: any) => i.category === categoryFilter);

  return (
    <AnimatePresence>
      {lead && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm p-4 overflow-y-auto"
          role="dialog"
          aria-modal="true"
          aria-label="Post-LOI Due Diligence Request List"
        >
          <motion.div
            initial={{ scale: 0.96, opacity: 0 }}
            animate={{ scale: 1, opacity: 1 }}
            exit={{ scale: 0.96, opacity: 0 }}
            className="relative w-full max-w-4xl rounded-2xl bg-white p-6 shadow-2xl border border-zinc-200 my-8"
          >
            <div className="flex items-center justify-between border-b border-zinc-200 pb-4 mb-5">
              <div className="flex items-center gap-3">
                <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-emerald-100 text-emerald-700">
                  <ClipboardCheck className="h-5 w-5" />
                </span>
                <div>
                  <h3 className="text-lg font-extrabold text-zinc-900">
                    Post-LOI Due Diligence Request List (DRL) & Data Room
                  </h3>
                  <p className="text-xs text-zinc-500">
                    {lead.name} • {lead.industry} • {lead.location}
                  </p>
                </div>
              </div>
              <button onClick={onClose} className="rounded-lg p-1.5 text-zinc-400 hover:bg-zinc-100 hover:text-zinc-700">
                <X className="h-5 w-5" />
              </button>
            </div>

            {summary && (
              <div className="mb-5 grid grid-cols-2 sm:grid-cols-5 gap-2.5 text-center font-mono text-xs">
                <div className="rounded-xl border border-zinc-200 bg-zinc-50 p-3">
                  <span className="text-[10px] text-zinc-400 block">COMPLETION</span>
                  <span className="text-lg font-black text-emerald-700">{summary.completionPct}%</span>
                </div>
                <div className="rounded-xl border border-zinc-200 bg-zinc-50 p-3">
                  <span className="text-[10px] text-zinc-400 block">VERIFIED</span>
                  <span className="text-lg font-black text-emerald-600">{summary.verifiedCount}</span>
                </div>
                <div className="rounded-xl border border-zinc-200 bg-zinc-50 p-3">
                  <span className="text-[10px] text-zinc-400 block">RECEIVED</span>
                  <span className="text-lg font-black text-blue-600">{summary.receivedCount}</span>
                </div>
                <div className="rounded-xl border border-zinc-200 bg-zinc-50 p-3">
                  <span className="text-[10px] text-zinc-400 block">REQUESTED</span>
                  <span className="text-lg font-black text-zinc-700">{summary.requestedCount}</span>
                </div>
                <div className="rounded-xl border border-red-200 bg-red-50/50 p-3">
                  <span className="text-[10px] text-red-500 block">RED FLAGS</span>
                  <span className="text-lg font-black text-red-700">{summary.redFlagCount}</span>
                </div>
              </div>
            )}

            {summary?.redFlagCount > 0 && (
              <div className="mb-4 rounded-xl border border-red-200 bg-red-50 px-4 py-2.5 text-xs text-red-900 flex items-center gap-2">
                <AlertTriangle className="h-4 w-4 text-red-600 shrink-0" />
                <span>
                  <strong>{summary.redFlagCount} Diligence Red Flag(s)</strong> flagged for Investment Committee review:{' '}
                  {summary.redFlags.map((r: any) => r.title).join('; ')}
                </span>
              </div>
            )}

            {/* Category Filter Pills */}
            <div className="flex flex-wrap items-center gap-1.5 mb-4">
              {[
                { id: 'ALL', label: 'All Categories' },
                { id: 'FINANCIAL_QOFE', label: 'Financial / QofE' },
                { id: 'TAX', label: 'Tax' },
                { id: 'COMMERCIAL_CUSTOMERS', label: 'Commercial' },
                { id: 'OPERATIONS_FLEET', label: 'Ops & Fleet' },
                { id: 'LEGAL_CORPORATE', label: 'Legal' },
                { id: 'INSURANCE_HR', label: 'Insurance & HR' }
              ].map((cat) => (
                <button
                  key={cat.id}
                  onClick={() => setCategoryFilter(cat.id)}
                  className={`rounded-lg px-2.5 py-1 text-[11px] font-bold transition-colors ${
                    categoryFilter === cat.id
                      ? 'bg-zinc-900 text-white'
                      : 'bg-zinc-100 text-zinc-600 hover:bg-zinc-200'
                  }`}
                >
                  {cat.label}
                </button>
              ))}
            </div>

            {/* Add Custom Item Form */}
            <form onSubmit={handleAddItem} className="mb-4 flex flex-wrap gap-2">
              <input
                type="text"
                value={newTitle}
                onChange={(e) => setNewTitle(e.target.value)}
                placeholder="Add custom diligence request (e.g., Phase I Environmental Site Assessment)..."
                className="flex-1 min-w-[240px] rounded-xl border border-zinc-200 px-3 py-2 text-xs focus:border-emerald-500 focus:outline-none"
              />
              <select
                value={newCategory}
                onChange={(e) => setNewCategory(e.target.value)}
                className="rounded-xl border border-zinc-200 px-2.5 py-2 text-xs bg-zinc-50 font-medium"
              >
                <option value="FINANCIAL_QOFE">Financial / QofE</option>
                <option value="TAX">Tax</option>
                <option value="COMMERCIAL_CUSTOMERS">Commercial</option>
                <option value="OPERATIONS_FLEET">Ops & Fleet</option>
                <option value="LEGAL_CORPORATE">Legal</option>
                <option value="INSURANCE_HR">Insurance & HR</option>
              </select>
              <button
                type="submit"
                className="flex items-center gap-1 rounded-xl bg-emerald-600 px-3.5 py-2 text-xs font-bold text-white hover:bg-emerald-700"
              >
                <Plus className="h-3.5 w-3.5" /> Add Item
              </button>
            </form>

            {/* Checklist Table */}
            <div className="max-h-[380px] overflow-y-auto space-y-2 pr-1">
              {loading && !summary ? (
                <p className="text-center py-8 text-xs text-zinc-500">Loading diligence checklist...</p>
              ) : (
                filteredItems.map((item: any) => (
                  <div
                    key={item.id}
                    className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-zinc-200 bg-zinc-50/40 px-3.5 py-2.5 text-xs"
                  >
                    <div className="flex items-start gap-2.5 min-w-[260px] flex-1">
                      {item.status === 'VERIFIED' ? (
                        <CheckCircle2 className="h-4 w-4 text-emerald-600 mt-0.5 shrink-0" />
                      ) : item.status === 'RED_FLAG' ? (
                        <AlertTriangle className="h-4 w-4 text-red-600 mt-0.5 shrink-0" />
                      ) : (
                        <FileCheck2 className="h-4 w-4 text-zinc-400 mt-0.5 shrink-0" />
                      )}
                      <div>
                        <p className="font-bold text-zinc-900">{item.title}</p>
                        <p className="text-[10px] font-mono text-zinc-500">
                          {item.category.replace('_', ' ')} • Priority: {item.priority}
                        </p>
                      </div>
                    </div>

                    <select
                      value={item.status}
                      onChange={(e) => handleStatusChange(item.id, e.target.value)}
                      className={`rounded-lg border px-2.5 py-1 font-mono text-[11px] font-bold ${
                        STATUS_STYLES[item.status] || STATUS_STYLES.REQUESTED
                      }`}
                    >
                      <option value="REQUESTED">REQUESTED</option>
                      <option value="RECEIVED">RECEIVED</option>
                      <option value="VERIFIED">VERIFIED</option>
                      <option value="RED_FLAG">RED_FLAG</option>
                      <option value="N_A">N/A</option>
                    </select>
                  </div>
                ))
              )}
            </div>
          </motion.div>
        </div>
      )}
    </AnimatePresence>
  );
};
