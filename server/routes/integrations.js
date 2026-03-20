'use strict';
const router = require('express').Router();
const crypto = require('crypto');
const { v4: uuidv4 } = require('uuid');
const storage = require('../../src/storage');
const { normalizePhone } = require('../utils/phone');

const PORT = process.env.PORT || 3000;

let publicTunnel = {
    status: 'stopped',
    url: null,
    method: null,
    error: null,
    stop: null,
};

function sleep(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
}

async function startCloudflareTunnel() {
    const fs = require('fs');
    const cloudflaredBin = process.env.CLOUDFLARED_BIN;
    if (cloudflaredBin && !fs.existsSync(cloudflaredBin)) {
        throw new Error(`cloudflared binary not found at: ${cloudflaredBin}`);
    }

    const { Tunnel } = require('cloudflared');

    return new Promise((resolve, reject) => {
        const t = Tunnel.quick(`http://localhost:${PORT}`);
        let settled = false;

        const resolveOnce = (value) => {
            if (settled) return;
            settled = true;
            resolve(value);
        };

        const rejectOnce = (err) => {
            if (settled) return;
            settled = true;
            reject(err instanceof Error ? err : new Error(String(err || 'Cloudflare tunnel failed')));
        };

        const timeout = setTimeout(() => {
            rejectOnce(new Error('Timed out while starting Cloudflare tunnel'));
        }, 15000);

        t.on('url', (url) => {
            clearTimeout(timeout);
            resolveOnce({
                url,
                method: 'cloudflare',
                stop: () => {
                    try { t.stop(); } catch (_) {}
                },
            });
        });

        t.on('error', (err) => {
            clearTimeout(timeout);
            rejectOnce(new Error(err?.message || 'Cloudflare tunnel error'));
        });

        t.on('exit', (code) => {
            clearTimeout(timeout);
            rejectOnce(new Error(`Cloudflare tunnel exited (code ${code})`));
        });
    });
}

async function startNgrokTunnel() {
    const ngrok = await import('@ngrok/ngrok');
    const listener = await ngrok.default.connect({ addr: PORT });
    return {
        url: listener.url(),
        method: 'ngrok',
        stop: async () => {
            try { await listener.close(); } catch (_) {}
        },
    };
}

async function startPublicTunnel() {
    publicTunnel.status = 'starting';
    publicTunnel.error = null;

    try {
        const cf = await startCloudflareTunnel();
        publicTunnel = {
            status: 'running',
            url: cf.url,
            method: cf.method,
            error: null,
            stop: cf.stop,
        };
        return;
    } catch (cfErr) {
        try {
            const ng = await startNgrokTunnel();
            publicTunnel = {
                status: 'running',
                url: ng.url,
                method: ng.method,
                error: null,
                stop: ng.stop,
            };
            return;
        } catch (ngErr) {
            publicTunnel.status = 'error';
            publicTunnel.url = null;
            publicTunnel.method = null;
            publicTunnel.stop = null;
            publicTunnel.error = `${cfErr?.message || 'Cloudflare failed'} | ${ngErr?.message || 'ngrok failed'}`;
        }
    }
}

async function waitForTunnel(maxWaitMs = 20000) {
    const started = Date.now();
    while (Date.now() - started < maxWaitMs) {
        if (publicTunnel.status === 'running' && publicTunnel.url) return true;
        if (publicTunnel.status === 'error') return false;
        await sleep(300);
    }
    return publicTunnel.status === 'running' && !!publicTunnel.url;
}

function sanitizeUrl(v) {
    return String(v || '').trim().replace(/\/$/, '');
}

function getShopifyWebhookSecret() {
    return String(
        process.env.SHOPIFY_WEBHOOK_SECRET
        || process.env.SHOPIFY_API_SECRET
        || process.env.SHOPIFY_APP_SECRET
        || ''
    ).trim();
}

function verifyShopifyWebhookSignature(req) {
    const secret = getShopifyWebhookSecret();
    if (!secret) {
        // Allow ingestion when secret is not configured (local/dev convenience).
        // In production, set SHOPIFY_WEBHOOK_SECRET to enforce strict verification.
        return { ok: true, warning: 'SHOPIFY_WEBHOOK_SECRET is not configured; signature verification skipped' };
    }

    const incoming = String(req.headers['x-shopify-hmac-sha256'] || '').trim();
    if (!incoming) {
        return { ok: false, status: 401, error: 'Missing Shopify HMAC header' };
    }

    const rawBody = Buffer.isBuffer(req.rawBody)
        ? req.rawBody
        : Buffer.from(typeof req.body === 'string' ? req.body : JSON.stringify(req.body || {}));

    const digest = crypto.createHmac('sha256', secret).update(rawBody).digest('base64');

    try {
        const a = Buffer.from(digest);
        const b = Buffer.from(incoming);
        if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
            return { ok: false, status: 401, error: 'Invalid Shopify webhook signature' };
        }
    } catch (_) {
        return { ok: false, status: 401, error: 'Invalid Shopify webhook signature' };
    }

    return { ok: true };
}

function sanitizePhone(value) {
    return String(value || '').replace(/[^0-9]/g, '');
}

function normalizeCartItems(lineItems) {
    if (!Array.isArray(lineItems)) return [];
    return lineItems
        .map((item) => ({
            title: String(item.title || item.name || '').trim(),
            quantity: Number(item.quantity || 1) || 1,
            price: Number(item.price || item.line_total || 0) || 0,
        }))
        .filter((item) => item.title);
}

function toCartEntry({ source, externalId, customerName, phone, checkoutLink, cartItems, eventAt, topic }) {
    return {
        id: uuidv4(),
        source,
        externalId,
        customerName: String(customerName || '').trim(),
        phone: sanitizePhone(phone),
        checkoutLink: String(checkoutLink || '').trim(),
        cartItems: normalizeCartItems(cartItems),
        status: 'abandoned',
        retries: 0,
        createdAt: new Date(eventAt || Date.now()).toISOString(),
        lastEventAt: new Date().toISOString(),
        lastWebhookTopic: String(topic || '').trim() || null,
        nextSendAt: null,
        lastError: null,
        sentAt: null,
        recoveredAt: null,
        deviceId: null,
    };
}

async function upsertAbandonedCart(entryInput) {
    const [entries, cfg] = await Promise.all([
        storage.getCartRecoveryEntries(),
        storage.getIntegrationsConfig(),
    ]);

    const existing = entries.find((e) => e.externalId === entryInput.externalId && e.source === entryInput.source);
    const delayMinutes = Math.max(1, Number(cfg.cartRecovery?.delayMinutes || 30));
    const nextSendAt = new Date(Date.now() + delayMinutes * 60 * 1000).toISOString();

    if (existing) {
        existing.customerName = entryInput.customerName || existing.customerName;
        existing.phone = entryInput.phone || existing.phone;
        existing.checkoutLink = entryInput.checkoutLink || existing.checkoutLink;
        existing.cartItems = entryInput.cartItems.length ? entryInput.cartItems : existing.cartItems;
        existing.lastEventAt = new Date().toISOString();
        existing.lastWebhookTopic = String(entryInput.topic || existing.lastWebhookTopic || '').trim() || null;
        if (existing.status !== 'recovered') {
            existing.status = 'abandoned';
            existing.retries = 0;
            existing.lastError = null;
            existing.nextSendAt = nextSendAt;
        }
        await storage.saveCartRecoveryEntries(entries);
        return existing;
    }

    const entry = toCartEntry(entryInput);
    entry.nextSendAt = nextSendAt;
    entries.push(entry);
    await storage.saveCartRecoveryEntries(entries);
    return entry;
}

async function upsertSkippedCart(entryInput, reason) {
    const entries = await storage.getCartRecoveryEntries();
    const existing = entries.find((e) => e.externalId === entryInput.externalId && e.source === entryInput.source);

    if (existing) {
        existing.customerName = entryInput.customerName || existing.customerName;
        existing.phone = entryInput.phone || existing.phone;
        existing.checkoutLink = entryInput.checkoutLink || existing.checkoutLink;
        existing.cartItems = Array.isArray(entryInput.cartItems) && entryInput.cartItems.length ? entryInput.cartItems : existing.cartItems;
        existing.lastEventAt = new Date().toISOString();
        existing.lastWebhookTopic = String(entryInput.topic || existing.lastWebhookTopic || '').trim() || null;
        existing.status = 'skipped';
        existing.nextSendAt = null;
        existing.lastError = String(reason || 'Skipped by rules');
        await storage.saveCartRecoveryEntries(entries);
        return existing;
    }

    const entry = toCartEntry(entryInput);
    entry.status = 'skipped';
    entry.nextSendAt = null;
    entry.lastError = String(reason || 'Skipped by rules');
    entries.push(entry);
    await storage.saveCartRecoveryEntries(entries);
    return entry;
}

async function markRecoveredByExternalId(source, externalId, topic = null) {
    const entries = await storage.getCartRecoveryEntries();
    const existing = entries.find((e) => e.source === source && e.externalId === externalId);
    if (!existing) return null;
    existing.status = 'recovered';
    existing.recoveredAt = new Date().toISOString();
    existing.lastWebhookTopic = String(topic || existing.lastWebhookTopic || '').trim() || null;
    existing.nextSendAt = null;
    existing.lastError = null;
    await storage.saveCartRecoveryEntries(entries);
    return existing;
}

router.get('/config', async (_req, res) => {
    res.json(await storage.getIntegrationsConfig());
});

router.post('/public-url/generate', async (_req, res) => {
    try {
        if (publicTunnel.status === 'running' && publicTunnel.url) {
            return res.json({
                ok: true,
                status: publicTunnel.status,
                url: publicTunnel.url,
                method: publicTunnel.method,
            });
        }

        if (publicTunnel.status !== 'starting') {
            startPublicTunnel().catch(() => {});
        }

        const ready = await waitForTunnel(22000);
        if (!ready || !publicTunnel.url) {
            return res.status(500).json({
                error: publicTunnel.error || 'Failed to generate public app URL',
                status: publicTunnel.status,
            });
        }

        return res.json({
            ok: true,
            status: publicTunnel.status,
            url: publicTunnel.url,
            method: publicTunnel.method,
        });
    } catch (err) {
        return res.status(500).json({ error: err.message || 'Failed to generate public URL' });
    }
});

router.put('/config', async (req, res) => {
    const incoming = req.body || {};
    const current = await storage.getIntegrationsConfig();
    const merged = {
        ...current,
        ...incoming,
        publicAppUrl: sanitizeUrl(incoming.publicAppUrl ?? current.publicAppUrl ?? ''),
        shopify: {
            ...current.shopify,
            ...(incoming.shopify || {}),
            storeUrl: sanitizeUrl(incoming.shopify?.storeUrl ?? current.shopify?.storeUrl),
            accessToken: String(incoming.shopify?.accessToken ?? current.shopify?.accessToken ?? '').trim(),
            enabled: incoming.shopify?.enabled ?? current.shopify?.enabled,
        },
        woocommerce: {
            ...current.woocommerce,
            ...(incoming.woocommerce || {}),
            siteUrl: sanitizeUrl(incoming.woocommerce?.siteUrl ?? current.woocommerce?.siteUrl),
            consumerKey: String(incoming.woocommerce?.consumerKey ?? current.woocommerce?.consumerKey ?? '').trim(),
            consumerSecret: String(incoming.woocommerce?.consumerSecret ?? current.woocommerce?.consumerSecret ?? '').trim(),
            enabled: incoming.woocommerce?.enabled ?? current.woocommerce?.enabled,
        },
        cartRecovery: {
            ...current.cartRecovery,
            ...(incoming.cartRecovery || {}),
            enabled: incoming.cartRecovery?.enabled ?? current.cartRecovery?.enabled,
            delayMinutes: Math.max(1, Number(incoming.cartRecovery?.delayMinutes ?? current.cartRecovery?.delayMinutes ?? 30)),
            retryDelayMinutes: Math.max(1, Number(incoming.cartRecovery?.retryDelayMinutes ?? current.cartRecovery?.retryDelayMinutes ?? 15)),
            maxRetries: Math.max(0, Number(incoming.cartRecovery?.maxRetries ?? current.cartRecovery?.maxRetries ?? 3)),
            messageMode: incoming.cartRecovery?.messageMode === 'template' ? 'template' : 'text',
            templateId: String(incoming.cartRecovery?.templateId ?? current.cartRecovery?.templateId ?? '').trim(),
            plainMessage: String(incoming.cartRecovery?.plainMessage ?? current.cartRecovery?.plainMessage ?? '').trim(),
        },
    };

    await storage.saveIntegrationsConfig(merged);
    res.json(merged);
});

router.get('/shopify/status', async (_req, res) => {
    try {
        const cfg = await storage.getIntegrationsConfig();
        const storeUrl = sanitizeUrl(cfg.shopify?.storeUrl);
        const accessToken = String(cfg.shopify?.accessToken || '').trim();

        if (!storeUrl || !accessToken) {
            return res.json({
                connected: false,
                status: 'not_configured',
                message: 'Store URL or access token is missing',
            });
        }

        const url = `${storeUrl}/admin/api/2024-01/shop.json`;
        const response = await fetch(url, {
            method: 'GET',
            headers: {
                'X-Shopify-Access-Token': accessToken,
                'Content-Type': 'application/json',
            },
        });

        if (!response.ok) {
            return res.json({
                connected: false,
                status: 'connection_failed',
                message: `Shopify API responded with ${response.status}`,
            });
        }

        const data = await response.json().catch(() => ({}));
        return res.json({
            connected: true,
            status: 'connected',
            message: 'Store connected successfully',
            storeName: data?.shop?.name || '',
            storeDomain: data?.shop?.domain || '',
        });
    } catch (err) {
        return res.json({
            connected: false,
            status: 'connection_failed',
            message: err.message,
        });
    }
});

router.get('/woocommerce/status', async (_req, res) => {
    try {
        const cfg = await storage.getIntegrationsConfig();
        const siteUrl = sanitizeUrl(cfg.woocommerce?.siteUrl);
        const consumerKey = String(cfg.woocommerce?.consumerKey || '').trim();
        const consumerSecret = String(cfg.woocommerce?.consumerSecret || '').trim();

        if (!siteUrl || !consumerKey || !consumerSecret) {
            return res.json({
                connected: false,
                status: 'not_configured',
                message: 'Site URL or WooCommerce keys are missing',
            });
        }

        const statusUrl = `${siteUrl}/wp-json/wc/v3/system_status?consumer_key=${encodeURIComponent(consumerKey)}&consumer_secret=${encodeURIComponent(consumerSecret)}`;
        const response = await fetch(statusUrl, { method: 'GET' });

        if (!response.ok) {
            return res.json({
                connected: false,
                status: 'connection_failed',
                message: `WooCommerce API responded with ${response.status}`,
            });
        }

        const data = await response.json().catch(() => ({}));
        return res.json({
            connected: true,
            status: 'connected',
            message: 'Store connected successfully',
            environment: data?.environment?.wp_version ? `WP ${data.environment.wp_version}` : '',
        });
    } catch (err) {
        return res.json({
            connected: false,
            status: 'connection_failed',
            message: err.message,
        });
    }
});

router.post('/shopify/webhook', async (req, res) => {
    try {
        const signature = verifyShopifyWebhookSignature(req);
        if (!signature.ok) {
            return res.status(signature.status).json({ error: signature.error });
        }
        if (signature.warning) {
            console.warn('[Integrations] Shopify webhook verification warning:', signature.warning);
        }

        const payload = req.body || {};
        const topic = String(req.headers['x-shopify-topic'] || '').toLowerCase();
        const externalId = String(payload.id || payload.token || payload.checkout_id || '').trim();
        const name = payload.customer?.first_name || payload.billing_address?.name || '';
        const checkoutLink = payload.abandoned_checkout_url || payload.web_url || payload.checkout_url || '';
        const cartItems = payload.line_items || [];

        if (!externalId) return res.status(400).json({ error: 'Missing checkout identifier' });

        if (topic === 'checkout/update' && payload.completed_at) {
            await markRecoveredByExternalId('shopify', externalId, topic);
            return res.json({ ok: true, action: 'marked_recovered' });
        }

        const marketingFlag = payload.buyer_accepts_marketing ?? payload.customer?.accepts_marketing;
        // Respect explicit opt-out, but do not block when Shopify omits this field.
        if (marketingFlag === false) {
            await upsertSkippedCart({
                source: 'shopify',
                externalId,
                customerName: name,
                phone: payload.phone || payload.customer?.phone || payload.billing_address?.phone,
                checkoutLink,
                cartItems,
                topic,
                eventAt: payload.updated_at || payload.created_at || Date.now(),
            }, 'Skipped: no marketing opt-in');
            return res.json({ ok: true, action: 'logged_skipped_no_marketing_optin' });
        }

        const phoneRaw = payload.phone || payload.customer?.phone || payload.billing_address?.phone;
        const phone = normalizePhone(phoneRaw);
        if (!phone || phone.length < 10) {
            await upsertSkippedCart({
                source: 'shopify',
                externalId,
                customerName: name,
                phone: phoneRaw,
                checkoutLink,
                cartItems,
                topic,
                eventAt: payload.updated_at || payload.created_at || Date.now(),
            }, 'Skipped: missing or invalid phone');
            return res.json({ ok: true, action: 'logged_skipped_invalid_phone' });
        }

        const entry = await upsertAbandonedCart({
            source: 'shopify',
            externalId,
            customerName: name,
            phone,
            checkoutLink,
            cartItems,
            topic,
            eventAt: payload.updated_at || payload.created_at || Date.now(),
        });

        res.json({ ok: true, action: 'upserted', id: entry.id });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

router.post('/woocommerce/webhook', async (req, res) => {
    try {
        const payload = req.body || {};
        const externalId = String(payload.id || payload.cart_hash || payload.checkout_id || '').trim();
        if (!externalId) return res.status(400).json({ error: 'Missing cart identifier' });

        if (payload.recovered === true || payload.order_created === true || payload.status === 'recovered') {
            await markRecoveredByExternalId('woocommerce', externalId);
            return res.json({ ok: true, action: 'marked_recovered' });
        }

        const billing = payload.billing || payload.customer || {};
        const phone = billing.phone || payload.phone;
        const name = [billing.first_name, billing.last_name].filter(Boolean).join(' ') || billing.name || '';
        const checkoutLink = payload.checkout_url || payload.checkout_link || payload.cart_url || '';

        const entry = await upsertAbandonedCart({
            source: 'woocommerce',
            externalId,
            customerName: name,
            phone,
            checkoutLink,
            cartItems: payload.items || payload.line_items || [],
            eventAt: payload.updated_at || payload.created_at || Date.now(),
        });

        res.json({ ok: true, action: 'upserted', id: entry.id });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

module.exports = router;
