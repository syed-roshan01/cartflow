'use strict';
const router = require('express').Router();
const storage = require('../../src/storage');

router.get('/entries', async (req, res) => {
    const { status, source, limit } = req.query;
    let entries = await storage.getCartRecoveryEntries();

    if (status && status !== 'all') entries = entries.filter((e) => e.status === status);
    if (source && source !== 'all') entries = entries.filter((e) => e.source === source);

    entries.sort((a, b) => new Date(b.lastEventAt || b.createdAt || 0) - new Date(a.lastEventAt || a.createdAt || 0));

    const n = Number(limit || 0);
    if (Number.isFinite(n) && n > 0) entries = entries.slice(0, n);

    res.json(entries);
});

router.get('/stats', async (_req, res) => {
    const entries = await storage.getCartRecoveryEntries();
    const totalAbandoned = entries.filter((e) => e.status === 'abandoned' || e.status === 'failed').length;
    const messagesSent = entries.filter((e) => e.status === 'sent').length;
    const recoveredUsers = entries.filter((e) => e.status === 'recovered').length;

    res.json({
        totalAbandoned,
        messagesSent,
        recoveredUsers,
        totalEntries: entries.length,
    });
});

router.post('/:id/mark-recovered', async (req, res) => {
    const entries = await storage.getCartRecoveryEntries();
    const entry = entries.find((e) => e.id === req.params.id);
    if (!entry) return res.status(404).json({ error: 'Entry not found' });

    entry.status = 'recovered';
    entry.recoveredAt = new Date().toISOString();
    entry.nextSendAt = null;
    entry.lastError = null;

    await storage.saveCartRecoveryEntries(entries);
    res.json(entry);
});

module.exports = router;
