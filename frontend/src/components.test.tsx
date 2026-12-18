import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from './api/http';
import App from './App';
import { auth } from './auth';
import JsonViewer from './components/JsonViewer';
import EndorseView from './views/EndorseView';

vi.mock('./api/endorse', () => ({
  endorseApi: {
    token: vi.fn(),
    templates: vi.fn(),
    template: vi.fn(),
    translate: vi.fn(),
  },
}));
import { endorseApi } from './api/endorse';
const api = vi.mocked(endorseApi);

const ok = <T,>(data: T) => ({ data, status: 200, headers: new Headers({ 'X-Template-Version': '1' }), durationMs: 5 });

afterEach(() => {
  cleanup();
  auth.clear();
  vi.clearAllMocks();
});

describe('JsonViewer', () => {
  it('muestra el JSON formateado con claves resaltadas', () => {
    const { container } = render(<JsonViewer value={{ policyNumber: '08200000049', idEnvio: 5984 }} />);
    expect(container.querySelector('pre')?.textContent).toBe(JSON.stringify({ policyNumber: '08200000049', idEnvio: 5984 }, null, 2));
    expect(container.querySelectorAll('.k')).toHaveLength(2);
    expect(container.querySelector('.n')?.textContent).toBe('5984');
  });
});

describe('App', () => {
  it('redirige al login si no hay sesión', () => {
    render(
      <MemoryRouter initialEntries={['/rutas']}>
        <App />
      </MemoryRouter>,
    );
    expect(screen.getByText('Acceso de cliente')).toBeTruthy();
  });

  it('obtiene el token y navega a la vista protegida', async () => {
    api.token.mockResolvedValue(ok({ accessToken: 't', expiresIn: 3600, scope: 'endorse:translate templates:read' }));
    api.templates.mockResolvedValue(ok([]));
    render(
      <MemoryRouter initialEntries={['/login']}>
        <App />
      </MemoryRouter>,
    );
    await userEvent.click(screen.getByRole('button', { name: 'Obtener token' }));
    await screen.findByRole('heading', { name: 'Traductor de endosos' });
    expect(auth.token()).toBe('t');
  });
});

describe('EndorseView', () => {
  beforeEach(() => {
    auth.set({ token: 't', clientId: 'c', scopes: [], expiresAt: Date.now() + 60_000 });
    api.templates.mockResolvedValue(
      ok([{ id: 1, productCode: 'Rumbo', productDescription: 'Rumbo', endorsementTypeCode: 'CambioFrecuencia', endorsementTypeDescription: 'Cambio', version: 1, description: null }]),
    );
    api.template.mockResolvedValue(
      ok({
        id: 1, productCode: 'Rumbo', productDescription: 'Rumbo', endorsementTypeCode: 'CambioFrecuencia',
        endorsementTypeDescription: 'Cambio', version: 1, description: null,
        expectedInput: [
          { name: 'producto', dataType: 'STRING', isRequired: true, hasDefault: false },
          { name: 'tipoEndoso', dataType: 'STRING', isRequired: true, hasDefault: false },
          { name: 'policyNumber', dataType: 'STRING', isRequired: true, hasDefault: false },
          { name: 'idEnvio', dataType: 'NUMBER', isRequired: true, hasDefault: false },
          { name: 'moneda', dataType: 'STRING', isRequired: false, hasDefault: true },
        ],
      }),
    );
  });

  it('genera el formulario desde la plantilla y envía el JSON plano tipado', async () => {
    api.translate.mockResolvedValue(ok({ policyNumber: '0082', idEnvio: 7 }));
    render(<EndorseView />);

    const policy = (await screen.findByLabelText(/policyNumber/)) as HTMLInputElement;
    expect((screen.getByLabelText(/idEnvio/) as HTMLInputElement).type).toBe('number');
    expect(screen.getByLabelText(/moneda/).getAttribute('placeholder')).toMatch(/default/);

    const user = userEvent.setup();
    await user.type(policy, '0082');
    await user.type(screen.getByLabelText(/idEnvio/), '7');
    await user.click(screen.getByRole('button', { name: 'Traducir endoso' }));

    await waitFor(() =>
      expect(api.translate).toHaveBeenCalledWith({ producto: 'Rumbo', tipoEndoso: 'CambioFrecuencia', policyNumber: '0082', idEnvio: 7 }),
    );
    expect(await screen.findByText(/plantilla v1/)).toBeTruthy();
  });

  it('muestra el 422 y asocia el mensaje a cada campo faltante (no solo con color)', async () => {
    api.translate.mockRejectedValue(
      new ApiError(422, 'ENDORSEMENT_VALIDATION_FAILED', 'faltan campos', [
        { field: 'policyNumber', target: 'policyNumber', reason: 'REQUIRED', message: 'obligatorio' },
      ]),
    );
    render(<EndorseView />);
    await screen.findByLabelText(/policyNumber/);
    await userEvent.click(screen.getByRole('button', { name: 'Traducir endoso' }));

    expect(await screen.findByText(/ENDORSEMENT_VALIDATION_FAILED/)).toBeTruthy();
    const policy = screen.getByLabelText(/policyNumber/);
    expect(policy.getAttribute('aria-invalid')).toBe('true');
    const messageId = policy.getAttribute('aria-describedby') ?? '';
    expect(document.getElementById(messageId)?.textContent).toContain('obligatorio');
    expect(screen.getByLabelText(/idEnvio/).getAttribute('aria-invalid')).toBe('false');
  });

  it('al quitar un campo libre, los demás conservan su nombre', async () => {
    const user = userEvent.setup();
    render(<EndorseView />);
    await screen.findByLabelText(/policyNumber/);

    await user.click(screen.getByRole('button', { name: '+ Agregar campo libre' }));
    await user.click(screen.getByRole('button', { name: '+ Agregar campo libre' }));
    const [first, second] = screen.getAllByRole('textbox', { name: 'Nombre del campo libre' });
    await user.type(first, 'canal');
    await user.type(second, 'agencia');
    await user.tab();

    await user.click(screen.getByRole('button', { name: 'Quitar campo canal' }));

    const remaining = screen.getAllByRole('textbox', { name: 'Nombre del campo libre' });
    expect(remaining).toHaveLength(1);
    expect((remaining[0] as HTMLInputElement).value).toBe('agencia');
  });
});
