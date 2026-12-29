// Android Web Share Target. Keep the original payload only in worker memory,
// never in the redirect URL, the HTTP cache or the user's transaction history.
const pendingShares = new Map();
self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'POST' || request.url !== self.location.origin + '/receive-payment')
    return;
  event.respondWith(
    (async () => {
      const redirect = (id) =>
        Response.redirect(self.location.origin + '/transactions?share=' + id, 303);
      try {
        const status = await fetch('/api/v1/auth/status', {
          credentials: 'include',
          cache: 'no-store',
        });
        const user = (await status.json()).user;
        if (!user) return redirect('login');
        const form = await request.formData();
        const file = form.get('receipt');
        const text = String(form.get('text') || form.get('title') || '');
        if (
          form.getAll('receipt').length > 1 ||
          file?.size > 10 * 1024 * 1024 ||
          text.length > 12000 ||
          (!file && !text)
        )
          return redirect('invalid');
        const id = crypto.randomUUID();
        const now = Date.now();
        for (const [key, item] of pendingShares) if (item.until < now) pendingShares.delete(key);
        if (pendingShares.size >= 3) pendingShares.delete(pendingShares.keys().next().value);
        pendingShares.set(id, { file, text, userId: user.id, until: now + 120000 });
        setTimeout(() => pendingShares.delete(id), 120000);
        return redirect(id);
      } catch {
        return redirect('invalid');
      }
    })(),
  );
});
self.addEventListener('message', (event) => {
  if (
    event.data?.type !== 'folio-share' ||
    !event.ports[0] ||
    event.origin !== self.location.origin
  )
    return;
  const { id, userId } = event.data;
  const item = pendingShares.get(id);
  pendingShares.delete(id);
  event.ports[0].postMessage(item?.userId === userId && item?.until > Date.now() ? item : null);
});
