import { ext, storageGet, storageRemove } from '@/platform/browser';
const requestId = new URLSearchParams(location.search).get('id') ?? '';
const allow = document.getElementById('allow') as HTMLButtonElement;
const visible = document.getElementById('visible') as HTMLButtonElement;
const error = document.getElementById('error')!;
let origins: string[] = [];
let completed = false;
function failure(e: unknown): void {
  error.textContent = e instanceof Error ? e.message : 'Could not request access. Please try again.';
  error.hidden = false;
  allow.disabled = visible.disabled = false;
}
async function finish(captureFull: boolean): Promise<void> {
  completed = true;
  await ext.runtime.sendMessage({ type: 'FRAME_PERMISSION_RESULT', requestId, captureFull });
  window.close();
}
allow.onclick = () => {
  // Call synchronously in this click handler: Chrome requires a user gesture.
  const request = ext.permissions.request({ origins });
  allow.disabled = visible.disabled = true;
  void request.then(granted => finish(granted)).catch(failure);
};
visible.onclick = () => { void finish(false).catch(failure); };
window.addEventListener('pagehide', () => {
  if (!completed) void storageRemove(`iframeRequest:${requestId}`);
});
void storageGet<{ origins: string[] }>(`iframeRequest:${requestId}`).then(pending => {
  if (!pending) { error.textContent = 'This capture request has expired. Start a new capture from the extension.'; error.hidden = false; return; }
  origins = pending.origins;
  document.getElementById('sites')!.textContent = origins.some(o => o.includes('://*'))
    ? 'Chrome needs optional website access because this frame does not expose its site address.'
    : `Site access requested: ${origins.map(o => o.replace(/\/\*$/, '')).join(', ')}`;
  allow.disabled = visible.disabled = false;
}).catch(failure);
