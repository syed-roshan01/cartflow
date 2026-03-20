import { useState, useEffect, useRef } from 'react';
import { useApp } from '../contexts/AppContext.jsx';
import { api } from '../api.js';
import Modal from '../components/Modal.jsx';

const STATUS_COLOR = {
    draft: 'var(--txt3)',
    running: 'var(--orange)',
    completed: 'var(--green)',
    failed: 'var(--red)',
    paused: 'var(--orange)',
};

const EMPTY_FORM = {
    name: '',
    deviceIds: [],
    msgType: 'template',
    templateIds: [],
    textMessage: '',
    pastedNumbers: '',
    sendMode: 'safe',
    variables: [],
};

export default function Campaigns() {
    const { showToast, showConfirm, campaignUpdates, setCampaignUpdates } = useApp();

    const [campaigns, setCampaigns] = useState([]);
    const [templates, setTemplates] = useState([]);
    const [devices, setDevices] = useState([]);

    const [modal, setModal] = useState(false);
    const [detailModal, setDetail] = useState(null);
    const [form, setForm] = useState(EMPTY_FORM);
    const [saving, setSaving] = useState(false);

    const [campaignSearch, setCampaignSearch] = useState('');
    const [campaignFilter, setCampaignFilter] = useState('all');
    const [showVarAdd, setShowVarAdd] = useState(false);
    const [varForm, setVarForm] = useState({ name: '', values: '' });
    const [mergedCampaigns, setMergedCampaigns] = useState([]);

    const msgRef = useRef(null);

    async function load() {
        try {
            const [c, t, d] = await Promise.all([api.getCampaigns(), api.getTemplates(), api.getDevices()]);
            setCampaigns(Array.isArray(c) ? c : []);
            setTemplates(Array.isArray(t) ? t : []);
            setDevices(Array.isArray(d) ? d.filter((x) => x.status === 'connected') : []);
        } catch {
            // no-op
        }
    }

    useEffect(() => { load(); }, []);

    useEffect(() => {
        const merged = campaigns.map((c) => {
            const upd = campaignUpdates[c.id];
            if (!upd) return c;
            return { ...c, messages: upd.messages, status: upd.status, safetyNote: upd.safetyNote };
        });
        setMergedCampaigns([...merged].reverse());
    }, [campaigns, campaignUpdates]);

    function insertAtCursor(ins) {
        const ta = msgRef.current;
        if (!ta) return;

        const s = ta.selectionStart;
        const e = ta.selectionEnd;
        const nv = form.textMessage.slice(0, s) + ins + form.textMessage.slice(e);
        setForm((p) => ({ ...p, textMessage: nv }));

        setTimeout(() => {
            ta.selectionStart = ta.selectionEnd = s + ins.length;
            ta.focus();
        }, 0);
    }

    function toggleTemplate(id) {
        setForm((p) => ({
            ...p,
            templateIds: p.templateIds.includes(id)
                ? p.templateIds.filter((x) => x !== id)
                : [...p.templateIds, id],
        }));
    }

    function resolvedCount() {
        return form.pastedNumbers.split(/[\n,]+/).map((s) => s.trim()).filter(Boolean).length;
    }

    function addVariable() {
        const name = varForm.name.trim().replace(/\s+/g, '_');
        const vals = varForm.values.split(',').map((v) => v.trim()).filter(Boolean);
        if (!name || !vals.length) return;
        setForm((p) => ({ ...p, variables: [...p.variables, { name, values: vals }] }));
        setVarForm({ name: '', values: '' });
        setShowVarAdd(false);
    }

    async function save() {
        if (!form.name.trim()) return showToast('Campaign name required', 'error');
        if (form.deviceIds.length === 0) return showToast('Select at least one WhatsApp session', 'error');
        if (form.msgType === 'template' && form.templateIds.length === 0) return showToast('Select at least one template', 'error');
        if (form.msgType === 'text' && !form.textMessage.trim()) return showToast('Message content is required', 'error');

        const numbers = form.pastedNumbers.split(/[\n,]+/).map((s) => s.trim()).filter(Boolean);
        if (!numbers.length) return showToast('Enter at least one recipient number', 'error');

        setSaving(true);
        try {
            const payload = {
                name: form.name.trim(),
                msgType: form.msgType,
                templateIds: form.msgType === 'template' ? form.templateIds : [],
                textMessage: form.msgType === 'text' ? form.textMessage : '',
                variables: form.variables || [],
                deviceIds: form.deviceIds,
                sendMode: form.sendMode || 'safe',
                numbers,
            };
            const c = await api.createCampaign(payload);
            setCampaigns((prev) => [...prev, c]);
            setModal(false);
            showToast('Campaign created');
        } catch (e) {
            showToast(e.message, 'error');
        } finally {
            setSaving(false);
        }
    }

    async function resendCampaign(id) {
        try {
            const clone = await api.resendCampaign(id);
            setCampaigns((prev) => [...prev, clone]);
            showToast('Campaign cloned - click Send to start', 'info');
        } catch (e) {
            showToast(e.message, 'error');
        }
    }

    async function retryFailed(id) {
        try {
            const clone = await api.retryFailedCampaign(id);
            setCampaigns((prev) => [...prev, clone]);
            showToast('Retry campaign created - click Send to start', 'info');
        } catch (e) {
            showToast(e.message, 'error');
        }
    }

    async function sendCampaign(id) {
        setCampaigns((prev) => prev.map((c) => (c.id === id ? { ...c, status: 'running' } : c)));
        try {
            await api.sendCampaign(id);
            showToast('Campaign started', 'info');
        } catch (e) {
            setCampaigns((prev) => prev.map((c) => (c.id === id ? { ...c, status: 'draft' } : c)));
            showToast(e.message, 'error');
        }
    }

    async function pauseCampaign(id) {
        setCampaigns((prev) => prev.map((c) => (c.id === id ? { ...c, status: 'paused' } : c)));
        try {
            await api.pauseCampaign(id);
            showToast('Campaign paused', 'info');
        } catch (e) {
            setCampaigns((prev) => prev.map((c) => (c.id === id ? { ...c, status: 'running' } : c)));
            showToast(e.message, 'error');
        }
    }

    async function del(id) {
        const ok = await showConfirm('Delete Campaign', 'Are you sure you want to delete this campaign?', { danger: true, confirmLabel: 'Delete' });
        if (!ok) return;

        try {
            await api.deleteCampaign(id);
            setCampaigns((prev) => prev.filter((c) => c.id !== id));
            setCampaignUpdates((prev) => {
                const updated = { ...prev };
                delete updated[id];
                return updated;
            });
            showToast('Campaign deleted');
        } catch (e) {
            showToast(e.message, 'error');
        }
    }

    const allCampaigns = mergedCampaigns;
    const runningCount = allCampaigns.filter((c) => c.status === 'running').length;
    const scheduledCount = allCampaigns.filter((c) => c.status === 'draft').length;
    const completedCount = allCampaigns.filter((c) => c.status === 'completed').length;
    const totalSent = allCampaigns.reduce((s, c) => s + (c.messages?.filter((m) => m.status === 'sent').length || 0), 0);
    const totalFailed = allCampaigns.reduce((s, c) => s + (c.messages?.filter((m) => m.status === 'failed').length || 0), 0);
    const totalMsgs = allCampaigns.reduce((s, c) => s + (c.messages?.length || 0), 0);
    const successRate = totalMsgs > 0 ? Math.round((totalSent / totalMsgs) * 100) : 0;

    const visibleCampaigns = mergedCampaigns.filter((c) => {
        const matchSearch = !campaignSearch || c.name.toLowerCase().includes(campaignSearch.toLowerCase());
        const matchFilter = campaignFilter === 'all' || c.status === campaignFilter;
        return matchSearch && matchFilter;
    });

    const STAT_CARDS = [
        { label: 'Running', value: runningCount },
        { label: 'Scheduled', value: scheduledCount },
        { label: 'Completed', value: completedCount },
        { label: 'Messages Sent', value: totalSent },
        { label: 'Success Rate', value: `${successRate}%` },
        { label: 'Failed', value: totalFailed },
    ];

    return (
        <div className="page-content">
            <div className="page-header">
                <div>
                    <h1>Campaigns</h1>
                    <p className="page-sub">Bulk WhatsApp campaigns with multi-device distribution and safety controls.</p>
                </div>
                <button className="btn btn-primary" onClick={() => { setForm(EMPTY_FORM); setModal(true); load(); }}>
                    + Create Campaign
                </button>
            </div>

            <div style={{ display: 'flex', gap: 10, marginBottom: 16 }}>
                <input
                    style={{ flex: 1 }}
                    placeholder="Search campaigns..."
                    value={campaignSearch}
                    onChange={(e) => setCampaignSearch(e.target.value)}
                />
                <select value={campaignFilter} onChange={(e) => setCampaignFilter(e.target.value)} style={{ minWidth: 150 }}>
                    <option value="all">All</option>
                    <option value="draft">Draft</option>
                    <option value="running">Running</option>
                    <option value="paused">Paused</option>
                    <option value="completed">Completed</option>
                    <option value="failed">Failed</option>
                </select>
            </div>

            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(140px, 1fr))', gap: 10, marginBottom: 18 }}>
                {STAT_CARDS.map((s) => (
                    <div key={s.label} className="card" style={{ padding: 12 }}>
                        <div style={{ fontSize: 11, color: 'var(--txt3)' }}>{s.label}</div>
                        <div style={{ fontSize: 20, fontWeight: 700 }}>{s.value}</div>
                    </div>
                ))}
            </div>

            {visibleCampaigns.length === 0 ? (
                <p className="empty-state">No campaigns found.</p>
            ) : (
                <div className="campaigns-list">
                    {visibleCampaigns.map((c) => {
                        const sent = c.messages?.filter((m) => m.status === 'sent').length || 0;
                        const failed = c.messages?.filter((m) => m.status === 'failed').length || 0;
                        const total = c.messages?.length || 0;
                        const pending = total - sent - failed;
                        const pct = total > 0 ? Math.round((sent / total) * 100) : 0;
                        const isRun = c.status === 'running';
                        const statusColor = STATUS_COLOR[c.status] || 'var(--txt3)';
                        const templateNames = (c.templateIds || []).map((tid) => templates.find((t) => t.id === tid)?.name).filter(Boolean).join(', ');

                        return (
                            <div key={c.id} className="campaign-card">
                                <div className="campaign-card-top">
                                    <div className="campaign-card-name">{c.name}</div>
                                    <span className="campaign-status-badge" style={{ color: statusColor, background: `${statusColor}18`, borderColor: `${statusColor}40` }}>
                                        {c.status}
                                    </span>
                                </div>
                                <div className="campaign-card-chips">
                                    {templateNames && <span className="campaign-chip">Template: {templateNames}</span>}
                                    <span className="campaign-chip">Recipients: {total}</span>
                                    <span className="campaign-chip">Sent: {sent}</span>
                                    {failed > 0 && <span className="campaign-chip campaign-chip-red">Failed: {failed}</span>}
                                </div>
                                <div className="campaign-progress-label">
                                    {sent}/{total} sent ({pct}%)
                                    {pending > 0 ? <span style={{ color: 'var(--txt3)', marginLeft: 8 }}>Pending: {pending}</span> : null}
                                </div>
                                {c.safetyNote && <div className="safety-note">{c.safetyNote}</div>}
                                <div className="campaign-card-actions">
                                    <button className="btn btn-ghost btn-sm" onClick={() => setDetail(c)}>View Details</button>
                                    {isRun ? (
                                        <button className="btn btn-ghost btn-sm" style={{ color: 'var(--orange)', borderColor: 'var(--orange)' }} onClick={() => pauseCampaign(c.id)}>Pause</button>
                                    ) : null}
                                    {(c.status === 'draft' || c.status === 'paused') ? (
                                        <button className="btn btn-success btn-sm" onClick={() => sendCampaign(c.id)}>{c.status === 'paused' ? 'Resume' : 'Send'}</button>
                                    ) : null}
                                    {(c.status === 'completed' || c.status === 'failed') ? (
                                        <button className="btn btn-ghost btn-sm" onClick={() => resendCampaign(c.id)}>Resend</button>
                                    ) : null}
                                    {(c.status === 'completed' || c.status === 'failed') && failed > 0 ? (
                                        <button className="btn btn-ghost btn-sm" style={{ color: 'var(--red)', borderColor: 'rgba(239,68,68,.4)' }} onClick={() => retryFailed(c.id)}>
                                            Retry Failed ({failed})
                                        </button>
                                    ) : null}
                                    {!isRun ? <button className="campaign-del-btn" title="Delete campaign" onClick={() => del(c.id)}>Delete</button> : null}
                                </div>
                            </div>
                        );
                    })}
                </div>
            )}

            {modal ? (
                <Modal title="Create Campaign" onClose={() => setModal(false)} size="xl">
                    <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 24 }}>
                        <div>
                            <div className="form-group">
                                <label>Campaign Name</label>
                                <input value={form.name} onChange={(e) => setForm((p) => ({ ...p, name: e.target.value }))} autoFocus />
                            </div>

                            <div className="form-group">
                                <label>WhatsApp Sessions</label>
                                {devices.length === 0 ? <p className="empty-state">No connected devices.</p> : (
                                    <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                                        {devices.map((d) => (
                                            <label key={d.id} style={{ display: 'flex', alignItems: 'center', gap: 8, cursor: 'pointer' }}>
                                                <input
                                                    type="checkbox"
                                                    checked={form.deviceIds.includes(d.id)}
                                                    onChange={() => setForm((p) => ({
                                                        ...p,
                                                        deviceIds: p.deviceIds.includes(d.id)
                                                            ? p.deviceIds.filter((x) => x !== d.id)
                                                            : [...p.deviceIds, d.id],
                                                    }))}
                                                />
                                                <span>{d.name}</span>
                                            </label>
                                        ))}
                                    </div>
                                )}
                            </div>

                            <div className="form-group">
                                <label>Message Type</label>
                                <select value={form.msgType} onChange={(e) => setForm((p) => ({ ...p, msgType: e.target.value }))}>
                                    <option value="template">Template</option>
                                    <option value="text">Text</option>
                                </select>
                            </div>

                            <div className="form-group">
                                <label>Send Mode</label>
                                <select value={form.sendMode} onChange={(e) => setForm((p) => ({ ...p, sendMode: e.target.value }))}>
                                    <option value="safest">Safest Send</option>
                                    <option value="safe">Safe Send</option>
                                    <option value="instant">Instant Send</option>
                                </select>
                            </div>

                            {form.msgType === 'text' ? (
                                <div className="form-group">
                                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                                        <label>Message Content</label>
                                        <div style={{ display: 'flex', gap: 4 }}>
                                            <button type="button" className="btn btn-ghost btn-xs" onClick={() => insertAtCursor('{{random}}')}>Random</button>
                                            <button type="button" className="btn btn-ghost btn-xs" onClick={() => insertAtCursor('{{name}}')}>Name</button>
                                        </div>
                                    </div>
                                    <textarea
                                        ref={msgRef}
                                        rows={5}
                                        value={form.textMessage}
                                        onChange={(e) => setForm((p) => ({ ...p, textMessage: e.target.value }))}
                                    />
                                    <div style={{ marginTop: 8 }}>
                                        <button type="button" className="btn btn-ghost btn-xs" onClick={() => setShowVarAdd((x) => !x)}>+ Add Variable</button>
                                        {showVarAdd ? (
                                            <div style={{ display: 'flex', gap: 6, marginTop: 6 }}>
                                                <input placeholder="var_name" value={varForm.name} onChange={(e) => setVarForm((p) => ({ ...p, name: e.target.value }))} />
                                                <input placeholder="one,two,three" value={varForm.values} onChange={(e) => setVarForm((p) => ({ ...p, values: e.target.value }))} />
                                                <button type="button" className="btn btn-primary btn-xs" onClick={addVariable}>Add</button>
                                            </div>
                                        ) : null}
                                    </div>
                                </div>
                            ) : (
                                <div className="form-group">
                                    <label>Templates ({form.templateIds.length} selected)</label>
                                    <div style={{ maxHeight: 220, overflowY: 'auto', border: '1px solid var(--border)', borderRadius: 'var(--radius)', padding: 6 }}>
                                        {templates.map((t) => (
                                            <label key={t.id} style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '5px 8px' }}>
                                                <input type="checkbox" checked={form.templateIds.includes(t.id)} onChange={() => toggleTemplate(t.id)} />
                                                <span style={{ flex: 1 }}>{t.name}</span>
                                                <span style={{ fontSize: 11, color: 'var(--txt3)' }}>{t.templateType || 'text'}</span>
                                            </label>
                                        ))}
                                    </div>
                                </div>
                            )}
                        </div>

                        <div>
                            <div className="form-group">
                                <label>Recipient Numbers</label>
                                <textarea
                                    rows={12}
                                    value={form.pastedNumbers}
                                    onChange={(e) => setForm((p) => ({ ...p, pastedNumbers: e.target.value }))}
                                    placeholder={'+1234567890\n+19876543210\nOne number per line or comma-separated'}
                                />
                                <p style={{ marginTop: 6, fontSize: 12, color: 'var(--txt3)' }}>
                                    {resolvedCount()} recipients resolved.
                                </p>
                            </div>
                        </div>
                    </div>

                    <div className="modal-footer" style={{ marginTop: 16 }}>
                        <button className="btn btn-ghost" onClick={() => setModal(false)}>Cancel</button>
                        <button className="btn btn-primary" onClick={save} disabled={saving}>{saving ? 'Creating...' : 'Create Campaign'}</button>
                    </div>
                </Modal>
            ) : null}

            {detailModal ? (
                <Modal title={`Campaign: ${detailModal.name}`} onClose={() => setDetail(null)} size="xl">
                    <table className="data-table">
                        <thead>
                            <tr><th>Name</th><th>Number</th><th>Status</th><th>Sent At</th><th>Error</th></tr>
                        </thead>
                        <tbody>
                            {(mergedCampaigns.find((c) => c.id === detailModal.id)?.messages || detailModal.messages || []).map((m, i) => (
                                <tr key={i}>
                                    <td>{m.contactName}</td>
                                    <td style={{ fontFamily: 'monospace', fontSize: 12 }}>{m.number}</td>
                                    <td><span className={`badge badge-${m.status}`}>{m.status}</span></td>
                                    <td style={{ fontSize: 12, color: 'var(--txt3)' }}>{m.sentAt ? new Date(m.sentAt).toLocaleTimeString() : '-'}</td>
                                    <td style={{ fontSize: 12, color: 'var(--red)' }}>{m.error || ''}</td>
                                </tr>
                            ))}
                        </tbody>
                    </table>
                    <div className="modal-footer">
                        <button className="btn btn-ghost" onClick={() => setDetail(null)}>Close</button>
                    </div>
                </Modal>
            ) : null}
        </div>
    );
}
