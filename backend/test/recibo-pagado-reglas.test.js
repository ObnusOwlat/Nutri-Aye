// S-09: a receipt with payments. Lowering its total below what was paid is refused (409), raising it leaves
// the difference owed, and the front desk does not edit a paid receipt or remove its payments (it still
// registers payments). Quotes and voiding are unchanged.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { api, admin, sessionFor } = require('./helpers');

const reception = sessionFor('recepcion', admin.orgId);
const nutricionista = sessionFor('nutricionista', admin.orgId);

async function receiptWithItems(total = 200000) {
    const client = (await api().post('/billing-api/clients').send({ name: 'S09' })).body.data;
    const invoice = (await api().post('/billing-api/invoices').send({ clientId: client.id, items: [{ description: 'Consulta', unitPrice: total }] })).body.data;
    return { client, invoice };
}

const readReceipt = async (id) => (await api().get(`/billing-api/invoices/${id}`)).body.data;

test('recepción quita un pago: se rechaza en el primer paso y el pago sigue activo', async () => {
    const { invoice } = await receiptWithItems();
    const pay = (await api().post(`/billing-api/invoices/${invoice.id}/payments`).send({ amount: 50000 })).body.data;
    const paymentId = pay.payments[0].id;

    const res = await api(reception).delete(`/billing-api/payments/${paymentId}`);
    assert.equal(res.status, 403);
    assert.equal((await readReceipt(invoice.id)).paidAmount, 50000);
});

test('recepción no edita un recibo con pagos, aunque la edición no cambie el total', async () => {
    const { client, invoice } = await receiptWithItems();
    await api().post(`/billing-api/invoices/${invoice.id}/payments`).send({ amount: 50000 });

    const res = await api(reception).put(`/billing-api/invoices/${invoice.id}`).send({ clientId: client.id, items: [{ description: 'Consulta', unitPrice: 200000 }] });
    assert.equal(res.status, 403);
});

test('recepción registra pagos y edita recibos sin pagos', async () => {
    const { client, invoice } = await receiptWithItems();
    const pay = await api(reception).post(`/billing-api/invoices/${invoice.id}/payments`).send({ amount: 10000 });
    assert.equal(pay.status, 201);

    const { invoice: sinPagos } = await receiptWithItems(100000);
    const edit = await api(reception).put(`/billing-api/invoices/${sinPagos.id}`).send({ clientId: sinPagos.clientId, items: [{ description: 'Consulta', unitPrice: 120000 }] });
    assert.equal(edit.status, 200);
});

test('bajar el total por debajo de lo cobrado se rechaza con 409 y el recibo no cambia', async () => {
    const { client, invoice } = await receiptWithItems(200000);
    await api().post(`/billing-api/invoices/${invoice.id}/payments`).send({ amount: 150000 });

    const res = await api(nutricionista).put(`/billing-api/invoices/${invoice.id}`).send({ clientId: client.id, items: [{ description: 'Consulta', unitPrice: 100000 }] });
    assert.equal(res.status, 409);
    assert.match(res.body.error, /El total no puede ser menor a lo cobrado \(150\.000 Gs\)\. Quitá pagos antes\./);
    assert.equal((await readReceipt(invoice.id)).total, 200000);
});

test('un total de 0 (sin ítems) también se rechaza si hay pagos', async () => {
    const { client, invoice } = await receiptWithItems(200000);
    await api().post(`/billing-api/invoices/${invoice.id}/payments`).send({ amount: 50000 });

    const res = await api().put(`/billing-api/invoices/${invoice.id}`).send({ clientId: client.id, items: [] });
    assert.equal(res.status, 409);
});

test('subir el total de un recibo con pagos se permite y queda la deuda por la diferencia', async () => {
    const { client, invoice } = await receiptWithItems(200000);
    await api().post(`/billing-api/invoices/${invoice.id}/payments`).send({ amount: 150000 });

    const res = await api().put(`/billing-api/invoices/${invoice.id}`).send({ clientId: client.id, items: [{ description: 'Consulta', unitPrice: 300000 }] });
    assert.equal(res.status, 200);
    // La respuesta trae el saldo para que el editor avise la deuda que quedó
    assert.equal(res.body.data.balance, 150000);
    assert.equal(res.body.data.paidAmount, 150000);
    const after = await readReceipt(invoice.id);
    assert.equal(after.status, 'UNPAID');
    assert.equal(after.paidAmount, 150000);
    assert.equal(after.balance, 150000);
});

test('presupuestos: recepción los sigue editando', async () => {
    const client = (await api().post('/billing-api/clients').send({ name: 'Presupuesto' })).body.data;
    const quote = (await api().post('/billing-api/quotes').send({ clientId: client.id, items: [{ description: 'Plan', unitPrice: 1000 }] })).body.data;
    const res = await api(reception).put(`/billing-api/quotes/${quote.id}`).send({ clientId: client.id, items: [{ description: 'Plan', unitPrice: 2000 }] });
    assert.equal(res.status, 200);
});

test('anular sigue exigiendo recibo sin pagos, y nutricionista quita pagos como antes', async () => {
    const { invoice } = await receiptWithItems(200000);
    const pay = (await api().post(`/billing-api/invoices/${invoice.id}/payments`).send({ amount: 50000 })).body.data;
    assert.equal((await api().post(`/billing-api/invoices/${invoice.id}/void`)).status, 409);
    const res = await api(nutricionista).delete(`/billing-api/payments/${pay.payments[0].id}`);
    assert.equal(res.status, 200);
});
