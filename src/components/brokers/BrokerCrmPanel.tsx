import React, { useState, useEffect } from 'react';
import { Handshake, Plus, Phone, Mail, CheckCircle2, TrendingUp } from 'lucide-react';
import { getClientAuthToken } from '../../services/geminiService';

interface BrokerCrmPanelProps {
  fundId?: string;
}

export const BrokerCrmPanel: React.FC<BrokerCrmPanelProps> = ({ fundId = 'redwood-cap' }) => {
  const [data, setData] = useState<any>({
    totalBrokers: 0,
    totalDealsSent: 0,
    totalLois: 0,
    conversionRatePct: 0,
    brokers: []
  });
  const [showAddForm, setShowAddForm] = useState(false);
  const [name, setName] = useState('');
  const [firm, setFirm] = useState('');
  const [region, setRegion] = useState('');
  const [email, setEmail] = useState('');
  const [phone, setPhone] = useState('');

  const loadBrokers = async () => {
    try {
      const token = await getClientAuthToken(fundId);
      const res = await fetch(`/api/funds/${encodeURIComponent(fundId)}/brokers`, {
        headers: token ? { Authorization: `Bearer ${token}` } : {}
      });
      if (res.ok) {
        setData(await res.json());
      }
    } catch (err) {
      console.error('Failed to load brokers:', err);
    }
  };

  useEffect(() => {
    loadBrokers();
  }, [fundId]);

  const handleCreateBroker = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim() || !firm.trim()) return;
    try {
      const token = await getClientAuthToken(fundId);
      const res = await fetch(`/api/funds/${encodeURIComponent(fundId)}/brokers`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(token ? { Authorization: `Bearer ${token}` } : {})
        },
        body: JSON.stringify({ name: name.trim(), firm: firm.trim(), region, email, phone })
      });
      if (res.ok) {
        setName('');
        setFirm('');
        setRegion('');
        setEmail('');
        setPhone('');
        setShowAddForm(false);
        await loadBrokers();
      }
    } catch (err) {
      console.error('Failed to create broker:', err);
    }
  };

  const handleLogCheckIn = async (brokerId: string) => {
    try {
      const token = await getClientAuthToken(fundId);
      await fetch(`/api/funds/${encodeURIComponent(fundId)}/brokers/${encodeURIComponent(brokerId)}`, {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
          ...(token ? { Authorization: `Bearer ${token}` } : {})
        },
        body: JSON.stringify({ lastCheckInAt: new Date().toISOString() })
      });
      await loadBrokers();
    } catch (err) {
      console.error('Failed to log check-in:', err);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4 border-b border-zinc-200 pb-4">
        <div>
          <h2 className="text-2xl font-bold text-zinc-900 flex items-center gap-2">
            <Handshake className="h-6 w-6 text-emerald-600" />
            Broker & Intermediary CRM (Deal-Source Attribution)
          </h2>
          <p className="text-xs text-zinc-500 mt-0.5">
            Track regional M&A advisors, CIM volume, asking vs. audited EBITDA multiple spreads, and check-in cadence
          </p>
        </div>

        <button
          onClick={() => setShowAddForm(!showAddForm)}
          className="flex items-center gap-1.5 rounded-xl bg-emerald-600 px-4 py-2 text-xs font-bold text-white hover:bg-emerald-700"
        >
          <Plus className="h-4 w-4" />
          Add Broker / Advisor
        </button>
      </div>

      {/* Attribution KPI Strip */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-4 font-mono">
        <div className="rounded-xl border border-zinc-200 bg-white p-4">
          <span className="text-[10px] font-bold uppercase text-zinc-400">Active Brokers</span>
          <p className="text-2xl font-black text-zinc-900 mt-1">{data.totalBrokers}</p>
        </div>
        <div className="rounded-xl border border-zinc-200 bg-white p-4">
          <span className="text-[10px] font-bold uppercase text-zinc-400">CIMs / Deals Sent</span>
          <p className="text-2xl font-black text-blue-700 mt-1">{data.totalDealsSent}</p>
        </div>
        <div className="rounded-xl border border-zinc-200 bg-white p-4">
          <span className="text-[10px] font-bold uppercase text-zinc-400">LOIs Submitted</span>
          <p className="text-2xl font-black text-emerald-700 mt-1">{data.totalLois}</p>
        </div>
        <div className="rounded-xl border border-zinc-200 bg-white p-4">
          <span className="text-[10px] font-bold uppercase text-zinc-400">CIM-to-LOI Conversion</span>
          <p className="text-2xl font-black text-zinc-900 mt-1 flex items-center gap-1">
            {data.conversionRatePct}% <TrendingUp className="h-4 w-4 text-emerald-600" />
          </p>
        </div>
      </div>

      {showAddForm && (
        <form onSubmit={handleCreateBroker} className="rounded-2xl border border-emerald-200 bg-emerald-50/40 p-5 space-y-3">
          <h3 className="text-xs font-bold uppercase tracking-wider text-emerald-900">New Intermediary Profile</h3>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
            <input
              type="text"
              required
              placeholder="Broker Full Name *"
              value={name}
              onChange={(e) => setName(e.target.value)}
              className="rounded-lg border border-zinc-200 bg-white px-3 py-2"
            />
            <input
              type="text"
              required
              placeholder="Advisory Firm *"
              value={firm}
              onChange={(e) => setFirm(e.target.value)}
              className="rounded-lg border border-zinc-200 bg-white px-3 py-2"
            />
            <input
              type="text"
              placeholder="Region (e.g., Northern CA)"
              value={region}
              onChange={(e) => setRegion(e.target.value)}
              className="rounded-lg border border-zinc-200 bg-white px-3 py-2"
            />
            <input
              type="email"
              placeholder="Email Address"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              className="rounded-lg border border-zinc-200 bg-white px-3 py-2"
            />
            <input
              type="text"
              placeholder="Direct Phone"
              value={phone}
              onChange={(e) => setPhone(e.target.value)}
              className="rounded-lg border border-zinc-200 bg-white px-3 py-2"
            />
            <button
              type="submit"
              className="rounded-lg bg-zinc-900 px-4 py-2 font-bold text-white hover:bg-zinc-800"
            >
              Save Broker
            </button>
          </div>
        </form>
      )}

      {/* Brokers List */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        {(data.brokers || []).map((b: any) => (
          <div key={b.id} className="rounded-2xl border border-zinc-200 bg-white p-5 space-y-3 shadow-2xs">
            <div className="flex items-start justify-between gap-2">
              <div>
                <div className="flex items-center gap-2">
                  <h4 className="font-bold text-zinc-900 text-base">{b.name}</h4>
                  <span className="rounded bg-emerald-100 px-2 py-0.5 font-mono text-[10px] font-bold text-emerald-800">
                    {b.relationshipTier}
                  </span>
                </div>
                <p className="text-xs text-zinc-500 font-medium">
                  {b.firm} • {b.region}
                </p>
              </div>
              <button
                onClick={() => handleLogCheckIn(b.id)}
                className="flex items-center gap-1 rounded-lg border border-zinc-200 bg-zinc-50 px-2.5 py-1 text-[11px] font-bold text-zinc-700 hover:bg-emerald-50 hover:text-emerald-800"
              >
                <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600" />
                Log Check-In
              </button>
            </div>

            <div className="grid grid-cols-3 gap-2 rounded-xl bg-zinc-50 p-3 font-mono text-center text-xs border border-zinc-100">
              <div>
                <span className="block text-[9px] text-zinc-400">DEALS SENT</span>
                <span className="font-black text-zinc-900">{b.dealsSentCount}</span>
              </div>
              <div>
                <span className="block text-[9px] text-zinc-400">ASKING MULT</span>
                <span className="font-black text-amber-700">{b.avgAskingMultiple}x</span>
              </div>
              <div>
                <span className="block text-[9px] text-zinc-400">AUDITED MULT</span>
                <span className="font-black text-emerald-700">{b.avgAuditedMultiple}x</span>
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-zinc-600 pt-1">
              <div className="flex items-center gap-3">
                {b.email && (
                  <span className="flex items-center gap-1">
                    <Mail className="h-3.5 w-3.5 text-zinc-400" /> {b.email}
                  </span>
                )}
                {b.phone && (
                  <span className="flex items-center gap-1">
                    <Phone className="h-3.5 w-3.5 text-zinc-400" /> {b.phone}
                  </span>
                )}
              </div>
              <span className="text-[10px] font-mono text-zinc-400">
                Last check-in: {new Date(b.lastCheckInAt).toLocaleDateString()}
              </span>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
};
