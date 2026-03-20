export default function CartRecoveryPanel({ cartRecovery, templates, onChange }) {
    const panelStyle = {
        background: 'var(--bg2)',
        border: '1.5px solid var(--border)',
        borderRadius: 14,
        padding: 16,
        overflow: 'visible',
    };

    const fieldStyle = {
        width: '100%',
        background: 'var(--bg)',
        border: '1.5px solid var(--border2)',
        borderRadius: 10,
        padding: '10px 12px',
        color: 'var(--txt)',
        fontSize: 13,
    };

    return (
        <div style={panelStyle}>
            <h2 style={{ marginBottom: 10 }}>Cart Recovery Engine</h2>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: 12 }}>
                <div className="form-group">
                    <label>Delay (minutes)</label>
                    <input
                        type="number"
                        min="1"
                        value={cartRecovery.delayMinutes}
                        onChange={(e) => onChange({ delayMinutes: e.target.value })}
                        style={fieldStyle}
                    />
                </div>
                <div className="form-group">
                    <label>Retry Delay (minutes)</label>
                    <input
                        type="number"
                        min="1"
                        value={cartRecovery.retryDelayMinutes}
                        onChange={(e) => onChange({ retryDelayMinutes: e.target.value })}
                        style={fieldStyle}
                    />
                </div>
                <div className="form-group">
                    <label>Max Retries</label>
                    <input
                        type="number"
                        min="0"
                        value={cartRecovery.maxRetries}
                        onChange={(e) => onChange({ maxRetries: e.target.value })}
                        style={fieldStyle}
                    />
                </div>
                <div className="form-group">
                    <label>Message Mode</label>
                    <select
                        value={cartRecovery.messageMode}
                        onChange={(e) => onChange({ messageMode: e.target.value })}
                        style={fieldStyle}
                    >
                        <option value="text">Plain Message</option>
                        <option value="template">Template</option>
                    </select>
                </div>
            </div>

            {cartRecovery.messageMode === 'template' ? (
                <div className="form-group">
                    <label>Template</label>
                    <select
                        value={cartRecovery.templateId || ''}
                        onChange={(e) => onChange({ templateId: e.target.value })}
                        style={fieldStyle}
                    >
                        <option value="">Select template</option>
                        {templates.map((t) => (
                            <option key={t.id} value={t.id}>{t.name}</option>
                        ))}
                    </select>
                </div>
            ) : (
                <div className="form-group">
                    <label>Plain Message</label>
                    <textarea
                        rows={4}
                        value={cartRecovery.plainMessage}
                        onChange={(e) => onChange({ plainMessage: e.target.value })}
                        style={fieldStyle}
                    />
                    <p style={{ marginTop: 6 }}>Available variables: {'{{checkout_link}}'}, {'{{cart_items}}'}, {'{{name}}'}</p>
                </div>
            )}

            <label style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
                <input
                    type="checkbox"
                    checked={!!cartRecovery.enabled}
                    onChange={(e) => onChange({ enabled: e.target.checked })}
                />
                Enable cart recovery engine
            </label>
        </div>
    );
}
