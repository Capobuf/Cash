import { expect, it, vi } from 'vitest';
import {
  exportQuote,
  getExportClient,
} from '../../src/native/integrations/fatture-in-cloud';

const input = {
  companyId: '1',
  clientId: '9',
  clientName: 'Nome locale',
  productId: '2',
  product: { id: '2', name: 'Consulenza', vat: { id: '3' } },
  lines: [
    {
      itemIds: ['item-1'],
      description: 'Analisi',
      amount: '125.50',
      quantity: 1 as const,
    },
  ],
  attemptId: 'attempt-1',
};
const response = (data: unknown, status = 200) =>
  new Response(JSON.stringify(data), { status });

it('retrieves the current client and sends the required name with billing details in one POST', async () => {
  const client = {
    id: '9',
    name: '  Studio Rossi  ',
    vat_number: '01234567890',
    tax_code: 'RSSMRA80A01H501U',
    address_street: 'Via Roma 1',
    address_city: 'Roma',
    address_postal_code: '00100',
    address_province: 'RM',
    country: 'Italia',
    email: 'studio@example.com',
    certified_email: '',
    phone: null,
    notes: 'Internal client note',
    default_payment_terms: 30,
    default_vat: { id: 99 },
  };
  const fetcher = vi.fn<typeof fetch>(async (url, init) => {
    if (init?.method !== 'POST') {
      expect(String(url)).toBe(
        'https://api-v2.fattureincloud.it/c/1/entities/clients/9?fieldset=detailed',
      );
      return response({ data: client });
    }
    expect(String(url)).toBe(
      'https://api-v2.fattureincloud.it/c/1/issued_documents',
    );
    const payload = JSON.parse(String(init.body));
    // Reproduce the provider's validation that the previous id-only payload failed.
    if (!payload.data.entity?.name?.trim())
      return response(
        {
          error: {
            message:
              'Invalid request. entity.name: The entity.name field must not be empty.',
          },
        },
        422,
      );
    expect(payload.data.entity).toEqual({
      id: 9,
      name: 'Studio Rossi',
      vat_number: client.vat_number,
      tax_code: client.tax_code,
      address_street: client.address_street,
      address_city: client.address_city,
      address_postal_code: client.address_postal_code,
      address_province: client.address_province,
      country: client.country,
      email: client.email,
    });
    expect(payload.data.items_list[0].vat).toEqual({ id: 3 });
    return response({ data: { id: 77 } });
  });
  const entity = await getExportClient('1', '9', 'token', fetcher);
  if (!entity.ok) throw new Error(entity.error.message);
  expect(
    await exportQuote({ ...input, entity: entity.value }, 'token', fetcher),
  ).toMatchObject({
    ok: true,
    value: { outcome: 'success', remoteDocumentId: '77' },
  });
  expect(fetcher).toHaveBeenCalledTimes(2);
  expect(
    fetcher.mock.calls.filter(([, init]) => init?.method === 'POST'),
  ).toHaveLength(1);
});

it.each([
  { id: 9 },
  { id: 9, name: '' },
  { id: 9, name: '   ' },
  { id: 10, name: 'Other client' },
  { id: 'invalid', name: 'Client' },
])(
  'rejects invalid remote client data before document creation: %j',
  async (client) => {
    const fetcher = vi.fn<typeof fetch>(async () => response({ data: client }));
    expect(await getExportClient('1', '9', 'token', fetcher)).toMatchObject({
      ok: false,
      error: { code: 'SOURCE_INVALID' },
    });
    expect(fetcher).toHaveBeenCalledOnce();
    expect(fetcher.mock.calls[0]?.[1]?.method ?? 'GET').toBe('GET');
  },
);

it.each([401, 403, 404, 422])(
  'propagates client lookup HTTP %s without creating a document',
  async (status) => {
    const fetcher = vi.fn<typeof fetch>(async () => response({}, status));
    expect(await getExportClient('1', '9', 'token', fetcher)).toMatchObject({
      ok: false,
      error: { httpStatus: status },
    });
    expect(fetcher).toHaveBeenCalledOnce();
  },
);

it('falls back to the local name when no remote details are given', async () => {
  const fetcher = vi.fn<typeof fetch>(async () =>
    response({ data: { id: 1 } }),
  );
  await exportQuote(input, 'token', fetcher);
  const payload = JSON.parse(String(fetcher.mock.calls[0]?.[1]?.body));
  expect(payload.data.entity).toEqual({ id: 9, name: 'Nome locale' });
});

it.each([{ id: 9 }, { id: 9, name: ' ' }, { id: 10, name: 'Other client' }])(
  'blocks an incomplete or mismatched entity without sending or retrying: %j',
  async (entity) => {
    const fetcher = vi.fn<typeof fetch>();
    expect(
      await exportQuote(
        {
          ...input,
          entity: entity as Parameters<typeof exportQuote>[0]['entity'],
        },
        'token',
        fetcher,
      ),
    ).toMatchObject({
      ok: true,
      value: {
        outcome: 'rejected',
        requestSent: false,
        error: { code: 'VALIDATION' },
      },
    });
    expect(fetcher).not.toHaveBeenCalled();
  },
);
