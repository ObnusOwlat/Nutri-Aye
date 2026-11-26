// Invoices (/billing-api/invoices) and quotes (/billing-api/quotes)
const express = require('express');
const { invoices, quotes } = require('../../repos/billing/documents');
const clients = require('../../repos/billing/clients');
const { tracked } = require('../../audit/log');
const { validate } = require('../../validation');
const schemas = require('../../validation/billing');
const { HttpError, notFound, badRequest, conflict, pageParams, sendPage } = require('../../lib/http');

const router = express.Router();

// payable: a receipt that takes payments (S-09). Its front desk role cannot change it once it has payments.
function mount(path, repo, schema, label, entity, { payable = false } = {}) {
    const checkClient = (req, res, next) => next(clients.exists(req.ctx, req.body.clientId) ? undefined : badRequest('El cliente no existe'));

    router.get(path, (req, res) => {
        const paging = pageParams(req.query);
        const { rows, total } = repo.list(req.ctx, { clientId: req.query.clientId, status: req.query.status, ...paging });
        sendPage(res, rows, paging, total);
    });

    router.get(`${path}/:id`, (req, res) => {
        const doc = repo.getById(req.ctx, req.params.id, { withCompany: true });
        if (!doc) throw notFound(label);
        res.json({ success: true, data: doc });
    });

    router.post(path, validate(schema), checkClient, (req, res) => {
        res.status(201).json({ success: true, data: tracked(req.ctx, entity, null, () => repo.create(req.ctx, req.body)) });
    });

    router.put(`${path}/:id`, validate(schema), checkClient, (req, res) => {
        const current = repo.getById(req.ctx, req.params.id);
        if (current?.status === 'CANCELLED') throw conflict(`${label} anulado: no se puede editar`);
        if (payable && req.ctx.role === 'recepcion' && current?.paidAmount > 0) {
            throw new HttpError(403, `Recepción no edita un ${label.toLowerCase()} con pagos: lo cambia admin o nutricionista`, 'FORBIDDEN');
        }
        const updated = tracked(req.ctx, entity, req.params.id, () => repo.update(req.ctx, req.params.id, req.body));
        if (!updated) throw notFound(label);
        res.json({ success: true, data: updated });
    });

    router.delete(`${path}/:id`, (req, res) => {
        if (!tracked(req.ctx, entity, req.params.id, () => repo.deactivate(req.ctx, req.params.id))) throw notFound(label);
        res.json({ success: true });
    });
}

mount('/billing-api/invoices', invoices, schemas.invoice, 'Recibo', 'invoice', { payable: true });
mount('/billing-api/quotes', quotes, schemas.quote, 'Presupuesto', 'quote');

module.exports = router;
