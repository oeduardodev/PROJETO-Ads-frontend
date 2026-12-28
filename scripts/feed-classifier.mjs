// GitHub only receives a short-lived identity token. The provider key stays in Vercel.
let token;
let expires = 0;
async function workflowToken() {
  if (token && Date.now() < expires) return token;
  const url = new URL(process.env.ACTIONS_ID_TOKEN_REQUEST_URL);
  url.searchParams.set('audience', 'alem-do-sisu-feed');
  const response = await fetch(url, {
    redirect: 'error',
    signal: AbortSignal.timeout(10000),
    headers: { authorization: 'Bearer ' + process.env.ACTIONS_ID_TOKEN_REQUEST_TOKEN },
  });
  if (!response.ok) throw new Error('OIDC_UNAVAILABLE');
  const data = await response.json();
  if (typeof data.value !== 'string') throw new Error('OIDC_INVALID');
  token = data.value;
  expires = Date.now() + 180000;
  return token;
}
export async function classifyBatch(sourceKey, items) {
  const response = await fetch(
    'https://alem-do-sisu-api.vercel.app/api/v1/official-feed/classify',
    {
      method: 'POST',
      redirect: 'error',
      signal: AbortSignal.timeout(40000),
      headers: {
        authorization: 'Bearer ' + (await workflowToken()),
        'content-type': 'application/json',
      },
      body: JSON.stringify({
        sourceKey,
        candidates: items.map(({ title, url }) => ({ title: title.slice(0, 400), url })),
      }),
    },
  );
  if (!response.ok) throw new Error('CLASSIFIER_HTTP_' + response.status);
  const { ids } = await response.json();
  if (
    !Array.isArray(ids) ||
    ids.some((id) => !Number.isSafeInteger(id) || id < 0 || id >= items.length)
  )
    throw new Error('CLASSIFIER_INVALID');
  return items.filter((_, id) => ids.includes(id));
}
