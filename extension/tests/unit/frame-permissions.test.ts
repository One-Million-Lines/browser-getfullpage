import { describe, it, expect, vi, beforeEach } from 'vitest';
import { permissionOrigin } from '@/background/frames';
import { buildManifest } from '@/config/manifest';
const mocks = vi.hoisted(() => ({
  request: vi.fn(), sendMessage: vi.fn().mockResolvedValue(undefined),
  storageGet: vi.fn(), storageRemove: vi.fn(),
}));
vi.mock('@/platform/browser', () => ({
  ext: { permissions: { request: mocks.request }, runtime: { sendMessage: mocks.sendMessage } },
  storageGet: mocks.storageGet, storageRemove: mocks.storageRemove,
}));
describe('optional iframe access', () => {
  it('adds no required or debugger permission', () => {
    const m = buildManifest('chrome');
    expect(m.permissions).toEqual(['activeTab', 'scripting', 'storage', 'offscreen']);
    expect(m.host_permissions).toBeUndefined();
    expect(m.optional_permissions).toEqual(['downloads']);
    expect(m.optional_host_permissions).toEqual(['http://*/*', 'https://*/*']);
  });
  it('requests the precise HTTP(S) host, without paths, credentials, ports, or query data', () => {
    expect(permissionOrigin('https://user:secret@mail.example:8443/private?q=secret')).toEqual(['https://mail.example/*']);
    expect(permissionOrigin('blob:https://mail.example/uuid')).toEqual(['https://mail.example/*']);
    expect(permissionOrigin('about:blank')).toEqual(['http://*/*','https://*/*']);
  });
});
describe('permission explanation', () => {
  beforeEach(async () => {
    vi.resetModules(); vi.clearAllMocks();
    document.body.innerHTML = '<button id="allow" disabled></button><button id="visible" disabled></button><p id="error" hidden></p><p id="sites"></p>';
    mocks.storageGet.mockResolvedValue({ origins: ['https://mail.example/*'] });
    vi.spyOn(window, 'close').mockImplementation(() => {});
  });
  it('never prompts on load; requests directly on Allow and resumes full capture after grant', async () => {
    await import('@/permissions/permissions-entry');
    await vi.waitFor(()=>expect((document.getElementById('allow') as HTMLButtonElement).disabled).toBe(false));
    expect(mocks.request).not.toHaveBeenCalled();
    mocks.request.mockResolvedValue(true);
    document.getElementById('allow')!.click();
    expect(mocks.request).toHaveBeenCalledWith({ origins: ['https://mail.example/*'] });
    await vi.waitFor(()=>expect(mocks.sendMessage).toHaveBeenCalledWith(expect.objectContaining({captureFull:true})));
  });
  it('falls back to visible capture when Chrome permission is denied', async () => {
    await import('@/permissions/permissions-entry');
    await vi.waitFor(()=>expect((document.getElementById('allow') as HTMLButtonElement).disabled).toBe(false));
    mocks.request.mockResolvedValue(false);
    document.getElementById('allow')!.click();
    await vi.waitFor(()=>expect(mocks.sendMessage).toHaveBeenCalledWith(expect.objectContaining({captureFull:false})));
  });
  it('offers visible capture without asking Chrome for permissions', async () => {
    await import('@/permissions/permissions-entry');
    await vi.waitFor(()=>expect((document.getElementById('visible') as HTMLButtonElement).disabled).toBe(false));
    document.getElementById('visible')!.click();
    expect(mocks.request).not.toHaveBeenCalled();
    expect(mocks.sendMessage).toHaveBeenCalledWith(expect.objectContaining({captureFull:false}));
  });
});
