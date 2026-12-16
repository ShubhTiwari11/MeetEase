import { afterEach, describe, expect, it, vi } from 'vitest';

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.resetModules();
});

async function loadEmail(apiKey: string) {
  vi.stubEnv('EMAIL_PROVIDER', 'brevo');
  vi.stubEnv('BREVO_API_KEY', apiKey);
  vi.stubEnv('BREVO_SENDER_EMAIL', 'sender@example.com');
  return import('../services/email.service');
}

describe('Brevo email delivery', () => {
  it('reports missing configuration without making a request', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    const { sendMail } = await loadEmail('');
    await expect(sendMail({ to: 'recipient@example.com', subject: 'Test', html: '<p>Test</p>' }))
      .resolves.toEqual({ sent: false, status: 'not_configured' });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('uses HTTPS and distinguishes provider acceptance from a delivery request failure', async () => {
    const fetchMock = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(new Response(null, { status: 201 }))
      .mockResolvedValueOnce(new Response(null, { status: 429 }));
    vi.stubGlobal('fetch', fetchMock);
    const { sendPasswordResetEmail } = await loadEmail('test-key');
    const send = () => sendPasswordResetEmail(
      'recipient@example.com', '<a>', 'https://example.com/reset-password?token=fake-token',
    );
    await expect(send()).resolves.toEqual({ sent: true, status: 'sent' });
    await expect(send()).resolves.toEqual({ sent: false, status: 'failed' });
    const [url, opts] = fetchMock.mock.calls[0];
    expect(url).toBe('https://api.brevo.com/v3/smtp/email');
    expect(opts?.headers).toMatchObject({ 'api-key': 'test-key' });
    expect(JSON.parse(String(opts?.body))).toMatchObject({
      sender: { email: 'sender@example.com' },
      to: [{ email: 'recipient@example.com' }],
      htmlContent: expect.stringContaining('https://example.com/reset-password?token=fake-token'),
    });
    expect(String(opts?.body)).toContain('&lt;a&gt;');
  });
});
