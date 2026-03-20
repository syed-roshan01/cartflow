export default function RecentCartEvents({ entries, onMarkRecovered }) {
    const panelStyle = {
        background: 'var(--bg2)',
        border: '1.5px solid var(--border)',
        borderRadius: 14,
        padding: 16,
        overflow: 'visible',
    };

    function statusBadgeClass(status) {
        if (status === 'sent') return 'badge-sent';
        if (status === 'recovered') return 'badge-done';
        if (status === 'abandoned') return 'badge-pending';
        if (status === 'failed') return 'badge-failed';
        if (status === 'skipped') return 'badge-gray';
        return 'badge-gray';
    }

    function eventLabel(entry) {
        const topic = String(entry.lastWebhookTopic || '').trim();
        if (!topic) return '-';
        return topic.replace(/^checkouts?\//i, 'checkout ');
    }

    return (
        <div style={panelStyle}>
            <h2 style={{ marginBottom: 10 }}>Recent Cart Events</h2>
            <div style={{ overflowX: 'auto' }}>
                <table className="data-table">
                    <thead>
                        <tr>
                            <th>Source</th>
                            <th>Event</th>
                            <th>Customer</th>
                            <th>Phone</th>
                            <th>Status</th>
                            <th>Updated</th>
                            <th>Action</th>
                        </tr>
                    </thead>
                    <tbody>
                        {entries.length === 0 ? (
                            <tr>
                                <td colSpan="7" className="empty-state">No cart events yet.</td>
                            </tr>
                        ) : entries.map((entry) => (
                            <tr key={entry.id}>
                                <td>{entry.source}</td>
                                <td>{eventLabel(entry)}</td>
                                <td>{entry.customerName || '-'}</td>
                                <td>{entry.phone || '-'}</td>
                                <td><span className={`badge ${statusBadgeClass(entry.status)}`}>{entry.status}</span></td>
                                <td>{new Date(entry.lastEventAt || entry.createdAt || Date.now()).toLocaleString()}</td>
                                <td>
                                    {entry.status !== 'recovered' && entry.status !== 'skipped' ? (
                                        <button className="btn btn-ghost btn-xs" onClick={() => onMarkRecovered(entry.id)}>Mark Recovered</button>
                                    ) : entry.status === 'skipped' ? (entry.lastError || 'Skipped') : '—'}
                                </td>
                            </tr>
                        ))}
                    </tbody>
                </table>
            </div>
        </div>
    );
}
