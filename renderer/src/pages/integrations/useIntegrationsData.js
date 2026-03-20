import { useCallback, useEffect, useMemo, useState } from 'react';
import { api } from '../../api.js';

const EMPTY_CONFIG = {
    publicAppUrl: '',
    shopify: { enabled: false, storeUrl: '', accessToken: '' },
    woocommerce: { enabled: false, siteUrl: '', consumerKey: '', consumerSecret: '' },
    cartRecovery: {
        enabled: true,
        delayMinutes: 30,
        retryDelayMinutes: 15,
        maxRetries: 3,
        messageMode: 'text',
        templateId: '',
        plainMessage: 'Hi {{name}}, you left items in your cart. Complete your order here: {{checkout_link}}\n\nItems: {{cart_items}}',
    },
};

export function useIntegrationsData(showToast) {
    const [config, setConfig] = useState(EMPTY_CONFIG);
    const [templates, setTemplates] = useState([]);
    const [entries, setEntries] = useState([]);
    const [stats, setStats] = useState({ totalAbandoned: 0, messagesSent: 0, recoveredUsers: 0 });
    const [saving, setSaving] = useState(false);
    const [generatingPublicUrl, setGeneratingPublicUrl] = useState(false);
    const [integrationStatus, setIntegrationStatus] = useState({
        shopify: { state: 'checking', message: 'Checking connection...' },
        woocommerce: { state: 'checking', message: 'Checking connection...' },
    });

    const webhookBase = useMemo(() => {
        const raw = String(config.publicAppUrl || '').trim().replace(/\/$/, '');
        const base = raw || window.location.origin;
        return `${base}/api/integrations`;
    }, [config.publicAppUrl]);

    const load = useCallback(async () => {
        try {
            const [cfg, tpl, recStats, recEntries] = await Promise.all([
                api.getIntegrationsConfig(),
                api.getTemplates(),
                api.getCartRecoveryStats(),
                api.getCartRecoveryEntries({ limit: 15 }),
            ]);

            setConfig({
                ...EMPTY_CONFIG,
                ...cfg,
                cartRecovery: { ...EMPTY_CONFIG.cartRecovery, ...(cfg.cartRecovery || {}) },
            });
            setTemplates(Array.isArray(tpl) ? tpl : []);
            setStats(recStats || { totalAbandoned: 0, messagesSent: 0, recoveredUsers: 0 });
            setEntries(Array.isArray(recEntries) ? recEntries : []);
        } catch {
            showToast('Failed to load integration settings', 'error');
        }
    }, [showToast]);

    useEffect(() => {
        load();
    }, [load]);

    useEffect(() => {
        const t = setInterval(() => {
            load().catch(() => {});
        }, 15000);
        return () => clearInterval(t);
    }, [load]);

    function patchSection(section, patch) {
        setConfig((prev) => ({ ...prev, [section]: { ...prev[section], ...patch } }));
    }

    async function saveAll() {
        setSaving(true);
        try {
            const payload = {
                ...config,
                cartRecovery: {
                    ...config.cartRecovery,
                    delayMinutes: Math.max(1, Number(config.cartRecovery.delayMinutes || 30)),
                    retryDelayMinutes: Math.max(1, Number(config.cartRecovery.retryDelayMinutes || 15)),
                    maxRetries: Math.max(0, Number(config.cartRecovery.maxRetries || 3)),
                },
            };

            const saved = await api.saveIntegrationsConfig(payload);
            setConfig({
                ...EMPTY_CONFIG,
                ...saved,
                cartRecovery: { ...EMPTY_CONFIG.cartRecovery, ...(saved.cartRecovery || {}) },
            });
            showToast('Integration settings saved', 'success');
            await refreshStatus('all');
            return true;
        } catch (e) {
            showToast(e.message || 'Failed to save settings', 'error');
            return false;
        } finally {
            setSaving(false);
        }
    }

    async function markRecovered(id) {
        try {
            await api.markCartRecovered(id);
            await load();
            showToast('Marked as recovered', 'success');
        } catch (e) {
            showToast(e.message || 'Failed to update', 'error');
        }
    }

    async function generatePublicAppUrl() {
        setGeneratingPublicUrl(true);
        try {
            const result = await api.generateIntegrationPublicUrl();
            const generatedUrl = String(result?.url || '').trim();
            if (!generatedUrl) throw new Error('Generated URL is empty');

            setConfig((prev) => ({ ...prev, publicAppUrl: generatedUrl }));
            showToast(`Public URL generated via ${result?.method || 'tunnel'}`, 'success');
            return generatedUrl;
        } catch (e) {
            showToast(e.message || 'Failed to generate public URL', 'error');
            return null;
        } finally {
            setGeneratingPublicUrl(false);
        }
    }

    async function refreshStatus(provider = 'all') {
        const tasks = [];

        if (provider === 'all' || provider === 'shopify') {
            tasks.push(
                api.getShopifyIntegrationStatus()
                    .then((status) => {
                        setIntegrationStatus((prev) => ({
                            ...prev,
                            shopify: {
                                state: status.connected ? 'connected' : status.status || 'not_configured',
                                message: status.message || (status.connected ? 'Connected' : 'Not connected'),
                                detail: status.storeName || status.storeDomain || '',
                            },
                        }));
                    })
                    .catch((err) => {
                        setIntegrationStatus((prev) => ({
                            ...prev,
                            shopify: { state: 'connection_failed', message: err.message || 'Connection check failed' },
                        }));
                    })
            );
        }

        if (provider === 'all' || provider === 'woocommerce') {
            tasks.push(
                api.getWooIntegrationStatus()
                    .then((status) => {
                        setIntegrationStatus((prev) => ({
                            ...prev,
                            woocommerce: {
                                state: status.connected ? 'connected' : status.status || 'not_configured',
                                message: status.message || (status.connected ? 'Connected' : 'Not connected'),
                                detail: status.environment || '',
                            },
                        }));
                    })
                    .catch((err) => {
                        setIntegrationStatus((prev) => ({
                            ...prev,
                            woocommerce: { state: 'connection_failed', message: err.message || 'Connection check failed' },
                        }));
                    })
            );
        }

        await Promise.all(tasks);
    }

    useEffect(() => {
        refreshStatus('all').catch(() => {});
    }, []);

    return {
        config,
        templates,
        entries,
        stats,
        integrationStatus,
        saving,
        generatingPublicUrl,
        webhookBase,
        patchSection,
        saveAll,
        generatePublicAppUrl,
        markRecovered,
        refreshStatus,
        reload: load,
    };
}
